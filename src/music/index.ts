import {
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

const musicStates = new Map<string, GuildMusicState>();

const DIRECT_AUDIO_REGEX =
  /^https?:\/\/.+\.(mp3|wav|ogg|flac|m4a|aac|opus)(\?.*)?$/i;
const YOUTUBE_URL_REGEX =
  /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i;

export const playCommand = new SlashCommandBuilder()
  .setName("play")
  .setDescription("Play a song from YouTube (URL or search) or a direct audio URL")
  .addStringOption((opt) =>
    opt
      .setName("query")
      .setDescription("Song name, YouTube URL, or direct audio URL")
      .setRequired(true)
  );

export const skipCommand = new SlashCommandBuilder()
  .setName("skip")
  .setDescription("Vote to skip the current track (requires majority of undeafened VC members)");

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
  .setDescription("Set or check the music volume (1-100%, applies to next track)")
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

async function resolveTrack(
  query: string,
  requestedBy: string
): Promise<Track | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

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
        // Fall through to generic URL handling
      }
    }
    return {
      title: trimmed,
      url: trimmed,
      duration: "Unknown",
      requestedBy,
    };
  }

  const results = await ytSearch(trimmed);
  const first = results.videos[0];
  if (!first) return null;

  return {
    title: first.title,
    url: first.url,
    duration: first.timestamp || "Unknown",
    thumbnail: first.thumbnail,
    requestedBy,
  };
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
    throw new Error(`Could not extract an audio stream URL for "${track.title}".`);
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

      const query = interaction.options.getString("query", true);
      await interaction.deferReply();

      try {
        await ensureVoiceConnection(client, voiceChannel);
        const track = await resolveTrack(query, interaction.member.displayName);

        if (!track) {
          await interaction.editReply(`No results found for **"${query}"**.`);
          return;
        }

        const state = getMusicState(interaction.guild.id);
        const shouldStartNow = !state.current;
        state.queue.push(track);

        if (shouldStartNow) {
          await playNext(interaction.guild.id);
        }

        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(shouldStartNow ? "Now Playing" : "Added to Queue")
          .setDescription(`[${track.title}](${track.url})`)
          .addFields(
            { name: "Duration", value: track.duration, inline: true },
            { name: "Requested by", value: track.requestedBy, inline: true }
          );

        if (!shouldStartNow) {
          embed.addFields({
            name: "Position",
            value: `#${state.queue.length}`,
            inline: true,
          });
        }
        if (track.thumbnail) {
          embed.setThumbnail(track.thumbnail);
        }

        await interaction.editReply({ embeds: [embed] });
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

      // Remove votes from members who left or became deafened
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
