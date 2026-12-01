import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  Events,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
  type Client,
} from "discord.js";
import ytSearch from "yt-search";
import { exec as ytdlpExec } from "yt-dlp-exec";
import {
  ensureVoiceConnection,
  getGuildVolume,
  getVoiceSessionInfo,
  onVoiceSessionCleanup,
  pausePlayback,
  playAudioUrl,
  resumePlayback,
  setGuildVolume,
  stopPlayback,
} from "../voice";

export interface Track {
  title: string;
  url: string;
  duration: string;
  thumbnail?: string;
  requestedBy: string;
  isDirectAudio?: boolean;
}

interface GuildMusicState {
  current: Track | null;
  queue: Track[];
  paused: boolean;
  skipVotes: Set<string>;
}

const MAX_PLAYLIST_TRACKS = 50;
const musicStates = new Map<string, GuildMusicState>();

const DIRECT_AUDIO_REGEX =
  /^https?:\/\/.+\.(mp3|wav|ogg|flac|m4a|aac|opus)(\?.*)?$/i;
const YOUTUBE_URL_REGEX =
  /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i;

export const playCommand = new SlashCommandBuilder()
  .setName("play")
  .setDescription(
    "Play a song or YouTube playlist (URL or search with 3 choices)"
  )
  .addStringOption((opt) =>
    opt
      .setName("query")
      .setDescription("Song name, YouTube URL, YouTube playlist URL, or direct audio URL")
      .setRequired(true)
  );

export const skipCommand = new SlashCommandBuilder()
  .setName("skip")
  .setDescription(
    "Vote to skip the current track (requires majority of undeafened VC members)"
  );

export const queueCommand = new SlashCommandBuilder()
  .setName("queue")
  .setDescription("Show the current music queue");

export const pauseCommand = new SlashCommandBuilder()
  .setName("pause")
  .setDescription("Pause the currently playing music");

export const resumeCommand = new SlashCommandBuilder()
  .setName("resume")
  .setDescription("Resume paused music");

export const volumeCommand = new SlashCommandBuilder()
  .setName("volume")
  .setDescription(
    "Set or check the music volume (1-100%, applies to next track)"
  )
  .addIntegerOption((opt) =>
    opt
      .setName("percent")
      .setDescription("Volume percentage (1-100, default 35)")
      .setMinValue(1)
      .setMaxValue(100)
      .setRequired(false)
  );

export const musicSlashCommands = [
  playCommand,
  skipCommand,
  queueCommand,
  pauseCommand,
  resumeCommand,
  volumeCommand,
];

function getMusicState(guildId: string): GuildMusicState {
  let state = musicStates.get(guildId);
  if (!state) {
    state = { current: null, queue: [], paused: false, skipVotes: new Set() };
    musicStates.set(guildId, state);
  }
  return state;
}

export function clearMusicQueue(guildId: string): void {
  const state = musicStates.get(guildId);
  if (!state) return;
  state.current = null;
  state.queue = [];
  state.paused = false;
  state.skipVotes.clear();
}

export function getNowPlaying(guildId: string): Track | null {
  return musicStates.get(guildId)?.current ?? null;
}

function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("youtu.be")) {
      return parsed.pathname.slice(1) || null;
    }
    return parsed.searchParams.get("v");
  } catch {
    return null;
  }
}

function extractYouTubePlaylistId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const listId = parsed.searchParams.get("list");
    // Ignore YouTube auto-generated Mix/Radio lists (RD...) which aren't standard playlists
    if (!listId || listId.startsWith("RD")) return null;
    return listId;
  } catch {
    return null;
  }
}

async function resolvePlaylist(
  listId: string,
  requestedBy: string
): Promise<{ title: string; url: string; thumbnail?: string; tracks: Track[] } | null> {
  const playlist = await ytSearch({ listId });
  if (!playlist || !playlist.videos || playlist.videos.length === 0) {
    return null;
  }

  const tracks: Track[] = playlist.videos
    .slice(0, MAX_PLAYLIST_TRACKS)
    .filter((v) => v.videoId)
    .map((v) => ({
      title: v.title,
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      duration: v.duration?.timestamp || "Unknown",
      thumbnail: v.thumbnail,
      requestedBy,
    }));

  return {
    title: playlist.title || "YouTube Playlist",
    url: playlist.url || `https://www.youtube.com/playlist?list=${listId}`,
    thumbnail: playlist.thumbnail ?? tracks[0]?.thumbnail,
    tracks,
  };
}

async function resolveDirectOrSingleUrl(
  query: string,
  requestedBy: string
): Promise<Track | null> {
  const trimmed = query.trim();

  if (DIRECT_AUDIO_REGEX.test(trimmed)) {
    const filename =
      decodeURIComponent(trimmed.split("/").pop()?.split("?")[0] ?? "") ||
      "Audio Stream";
    return {
      title: filename,
      url: trimmed,
      duration: "Stream",
      requestedBy,
      isDirectAudio: true,
    };
  }

  if (YOUTUBE_URL_REGEX.test(trimmed)) {
    const videoId = extractYouTubeVideoId(trimmed);
    if (videoId) {
      try {
        const video = await ytSearch({ videoId });
        return {
          title: video.title,
          url: video.url,
          duration: video.timestamp || "Unknown",
          thumbnail: video.thumbnail,
          requestedBy,
        };
      } catch {
        // Fall through
      }
    }
    return {
      title: trimmed,
      url: trimmed,
      duration: "Unknown",
      requestedBy,
    };
  }

  return null;
}

async function searchTopTracks(
  query: string,
  requestedBy: string,
  limit = 3
): Promise<Track[]> {
  const results = await ytSearch(query.trim());
  return results.videos.slice(0, limit).map((v) => ({
    title: v.title,
    url: v.url,
    duration: v.timestamp || "Unknown",
    thumbnail: v.thumbnail,
    requestedBy,
  }));
}

async function extractStreamUrl(track: Track): Promise<string> {
  if (track.isDirectAudio) {
    return track.url;
  }

  const result = await ytdlpExec(track.url, {
    getUrl: true,
    format: "bestaudio/best",
    noPlaylist: true,
    noWarnings: true,
  });

  const streamUrl = String(result.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("http"));

  if (!streamUrl) {
    throw new Error(
      `Could not extract an audio stream URL for "${track.title}".`
    );
  }

  return streamUrl;
}

async function playNext(guildId: string): Promise<void> {
  const state = getMusicState(guildId);
  const next = state.queue.shift() ?? null;
  state.current = next;
  state.paused = false;
  state.skipVotes.clear();

  if (!next) {
    return;
  }

  try {
    const streamUrl = await extractStreamUrl(next);
    console.log(`[Music] Playing in ${guildId}: ${next.title}`);

    playAudioUrl(guildId, streamUrl, {
      onFinish: () => {
        void playNext(guildId);
      },
      onError: (err) => {
        console.error(`[Music] Playback error for "${next.title}":`, err);
        void playNext(guildId);
      },
    });
  } catch (err) {
    console.error(`[Music] Failed to start "${next.title}":`, err);
    void playNext(guildId);
  }
}

function buildTrackEmbed(
  track: Track,
  startedNow: boolean,
  queuePosition: number
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(startedNow ? "Now Playing" : "Added to Queue")
    .setDescription(`[${track.title}](${track.url})`)
    .addFields(
      { name: "Duration", value: track.duration, inline: true },
      { name: "Requested by", value: track.requestedBy, inline: true }
    );

  if (!startedNow) {
    embed.addFields({
      name: "Position",
      value: `#${queuePosition}`,
      inline: true,
    });
  }
  if (track.thumbnail) {
    embed.setThumbnail(track.thumbnail);
  }
  return embed;
}

export function registerMusicHandlers(client: Client): void {
  onVoiceSessionCleanup((guildId) => {
    clearMusicQueue(guildId);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "play") {
      if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
          content: "This command can only be used in a server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const voiceChannel = interaction.member.voice.channel;
      if (!voiceChannel) {
        await interaction.reply({
          content: "Join a voice channel first, then run `/play`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const query = interaction.options.getString("query", true).trim();
      const requester = interaction.member.displayName;
      await interaction.deferReply();

      try {
        // 1. Check for YouTube Playlist URL
        if (YOUTUBE_URL_REGEX.test(query)) {
          const listId = extractYouTubePlaylistId(query);
          if (listId) {
            const playlist = await resolvePlaylist(listId, requester);
            if (!playlist || playlist.tracks.length === 0) {
              await interaction.editReply(
                "Could not load tracks from that playlist (make sure it is public or unlisted)."
              );
              return;
            }

            await ensureVoiceConnection(client, voiceChannel);
            const state = getMusicState(interaction.guild.id);
            const shouldStartNow = !state.current;
            state.queue.push(...playlist.tracks);

            if (shouldStartNow) {
              await playNext(interaction.guild.id);
            }

            const embed = new EmbedBuilder()
              .setColor(0x5865f2)
              .setTitle("Playlist Queued")
              .setDescription(`[${playlist.title}](${playlist.url})`)
              .addFields(
                {
                  name: "Tracks Added",
                  value: `${playlist.tracks.length}`,
                  inline: true,
                },
                { name: "Requested by", value: requester, inline: true }
              );
            if (playlist.thumbnail) {
              embed.setThumbnail(playlist.thumbnail);
            }

            await interaction.editReply({ embeds: [embed] });
            return;
          }
        }

        // 2. Check for single YouTube URL or direct audio URL
        const directTrack = await resolveDirectOrSingleUrl(query, requester);
        if (directTrack) {
          await ensureVoiceConnection(client, voiceChannel);
          const state = getMusicState(interaction.guild.id);
          const shouldStartNow = !state.current;
          state.queue.push(directTrack);

          if (shouldStartNow) {
            await playNext(interaction.guild.id);
          }

          await interaction.editReply({
            embeds: [
              buildTrackEmbed(directTrack, shouldStartNow, state.queue.length),
            ],
          });
          return;
        }

        // 3. Search query -> show top 3 results with clickable buttons
        const choices = await searchTopTracks(query, requester, 3);
        if (choices.length === 0) {
          await interaction.editReply(`No results found for **"${query}"**.`);
          return;
        }

        const pickerEmbed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`Pick a song for "${query}"`)
          .setDescription(
            choices
              .map(
                (t, i) =>
                  `**${i + 1}.** [${t.title}](${t.url}) \`[${t.duration}]\``
              )
              .join("\n")
          )
          .setFooter({ text: "Click a button below within 30 seconds." });

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
          ...choices.map((_, i) =>
            new ButtonBuilder()
              .setCustomId(`pick_${i}`)
              .setLabel(`${i + 1}`)
              .setStyle(ButtonStyle.Primary)
          ),
          new ButtonBuilder()
            .setCustomId("pick_cancel")
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        );

        const replyMsg = await interaction.editReply({
          embeds: [pickerEmbed],
          components: [row],
        });

        try {
          const selection = await replyMsg.awaitMessageComponent({
            componentType: ComponentType.Button,
            time: 30_000,
            filter: (btn) => btn.user.id === interaction.user.id,
          });

          if (selection.customId === "pick_cancel") {
            await selection.update({
              content: "Song selection cancelled.",
              embeds: [],
              components: [],
            });
            return;
          }

          const index = Number(selection.customId.replace("pick_", ""));
          const chosen = choices[index];
          if (!chosen) {
            await selection.update({
              content: "Invalid selection.",
              embeds: [],
              components: [],
            });
            return;
          }

          await selection.deferUpdate();
          await ensureVoiceConnection(client, voiceChannel);

          const state = getMusicState(interaction.guild.id);
          const shouldStartNow = !state.current;
          state.queue.push(chosen);

          if (shouldStartNow) {
            await playNext(interaction.guild.id);
          }

          await interaction.editReply({
            embeds: [
              buildTrackEmbed(chosen, shouldStartNow, state.queue.length),
            ],
            components: [],
          });
        } catch {
          await interaction.editReply({
            content: "Selection timed out.",
            embeds: [],
            components: [],
          });
        }
      } catch (err) {
        console.error("[Music] /play error:", err);
        await interaction.editReply(
          "Could not play that track. Please check the URL/query and try again."
        );
      }
      return;
    }

    if (interaction.commandName === "skip") {
      if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
          content: "This command can only be used in a server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const state = musicStates.get(interaction.guild.id);
      if (!state?.current) {
        await interaction.reply({
          content: "Nothing is currently playing.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const voiceInfo = getVoiceSessionInfo(interaction.guild.id);
      if (!voiceInfo.connected || !voiceInfo.channelId) {
        await interaction.reply({
          content: "I'm not currently in a voice channel.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const botVoiceChannel = interaction.guild.channels.cache.get(
        voiceInfo.channelId
      );
      if (!botVoiceChannel || !botVoiceChannel.isVoiceBased()) {
        await interaction.reply({
          content: "Could not find my current voice channel.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (interaction.member.voice.channelId !== botVoiceChannel.id) {
        await interaction.reply({
          content:
            "You need to be in the same voice channel as the bot to vote to skip.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (interaction.member.voice.deaf) {
        await interaction.reply({
          content: "You can't vote to skip while deafened.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const eligibleIds = new Set(
        botVoiceChannel.members
          .filter((m) => !m.user.bot && !m.voice.deaf)
          .map((m) => m.id)
      );

      for (const voterId of [...state.skipVotes]) {
        if (!eligibleIds.has(voterId)) {
          state.skipVotes.delete(voterId);
        }
      }

      const required = Math.floor(eligibleIds.size / 2) + 1;

      if (state.skipVotes.has(interaction.user.id)) {
        await interaction.reply({
          content: `You already voted to skip (**${state.skipVotes.size}/${required}** votes needed).`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      state.skipVotes.add(interaction.user.id);
      const votes = state.skipVotes.size;

      if (votes >= required) {
        const skippedTitle = state.current.title;
        stopPlayback(interaction.guild.id);
        await playNext(interaction.guild.id);
        await interaction.reply(
          `Skip vote passed (**${votes}/${required}**) — skipped **${skippedTitle}**.`
        );
      } else {
        await interaction.reply(
          `**${interaction.member.displayName}** voted to skip **${state.current.title}** (**${votes}/${required}** votes needed).`
        );
      }
      return;
    }

    if (interaction.commandName === "queue") {
      if (!interaction.guildId) {
        await interaction.reply({
          content: "This command can only be used in a server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const state = musicStates.get(interaction.guildId);
      if (!state?.current && (!state || state.queue.length === 0)) {
        await interaction.reply({
          content: "The music queue is empty.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const lines: string[] = [];
      if (state.current) {
        const statusTag = state.paused ? " (Paused)" : "";
        lines.push(
          `**Now Playing${statusTag}:** [${state.current.title}](${state.current.url}) \`[${state.current.duration}]\``
        );
      }

      if (state.queue.length > 0) {
        lines.push("");
        lines.push("**Up Next:**");
        state.queue.slice(0, 10).forEach((t, idx) => {
          lines.push(`${idx + 1}. [${t.title}](${t.url}) \`[${t.duration}]\``);
        });
        if (state.queue.length > 10) {
          lines.push(`...and ${state.queue.length - 10} more`);
        }
      }

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("Music Queue")
        .setDescription(lines.join("\n"));

      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === "pause") {
      if (!interaction.guildId) return;
      const paused = pausePlayback(interaction.guildId);
      if (paused) {
        const state = musicStates.get(interaction.guildId);
        if (state) state.paused = true;
      }
      await interaction.reply({
        content: paused ? "Paused playback." : "Nothing is playing right now.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.commandName === "resume") {
      if (!interaction.guildId) return;
      const resumed = resumePlayback(interaction.guildId);
      if (resumed) {
        const state = musicStates.get(interaction.guildId);
        if (state) state.paused = false;
      }
      await interaction.reply({
        content: resumed ? "Resumed playback." : "Playback is not paused.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.commandName === "volume") {
      if (!interaction.guildId) return;
      const percent = interaction.options.getInteger("percent");
      if (percent === null) {
        await interaction.reply({
          content: `Current music volume is **${getGuildVolume(interaction.guildId)}%**.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const updated = setGuildVolume(interaction.guildId, percent);
      await interaction.reply(
        `Music volume set to **${updated}%** (applies to the next track).`
      );
    }
  });
}
