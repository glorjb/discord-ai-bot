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
  type Guild,
} from "discord.js";
import ytSearch from "yt-search";
import { exec as ytdlpExec } from "yt-dlp-exec";
import { recordSongPlayed } from "../storage/stats";
import {
  ensureVoiceConnection,
  getGuildVolume,
  getVoiceSessionInfo,
  onVoiceSessionCleanup,
  pausePlayback,
  playAudioUrl,
  resumePlayback,
  setGuildVolume,
  stopMusicPlayback,
  stopPlayback,
} from "../voice";
import {
  fetchSongLyrics,
  parseSpotifyUrl,
  resolveSpotifyQueries,
} from "./spotify";

export type LoopMode = "off" | "track" | "queue";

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
  loop: LoopMode;
  skipVotes: Set<string>;
}

const MAX_PLAYLIST_TRACKS = 50;
const musicStates = new Map<string, GuildMusicState>();
const musicListeners: Array<(guildId: string) => void> = [];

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
      .setDescription(
        "Song name, YouTube URL, YouTube playlist URL, or direct audio URL"
      )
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
  .setDescription("Set or check the live music volume (1-100%)")
  .addIntegerOption((opt) =>
    opt
      .setName("percent")
      .setDescription("Volume percentage (1-100, default 35)")
      .setMinValue(1)
      .setMaxValue(100)
      .setRequired(false)
  );

export const shuffleCommand = new SlashCommandBuilder()
  .setName("shuffle")
  .setDescription("Shuffle the upcoming tracks in the music queue");

export const removeCommand = new SlashCommandBuilder()
  .setName("remove")
  .setDescription("Remove a track from the upcoming queue by its position")
  .addIntegerOption((opt) =>
    opt
      .setName("position")
      .setDescription("Position number from /queue (1, 2, 3...)")
      .setMinValue(1)
      .setRequired(true)
  );

export const lyricsCommand = new SlashCommandBuilder()
  .setName("lyrics")
  .setDescription("Show lyrics for the currently playing song or a search query")
  .addStringOption((opt) =>
    opt
      .setName("query")
      .setDescription("Optional song name (defaults to currently playing track)")
      .setRequired(false)
  );

const RADIO_STATIONS = [
  { name: "Lo-Fi Hip Hop Radio", value: "lofi", query: "lofi hip hop radio beats to relax study to" },
  { name: "Synthwave / Chill Radio", value: "synthwave", query: "synthwave radio beats to chill game to" },
  { name: "Jazz & Coffee Radio", value: "jazz", query: "relaxing jazz coffee shop radio live" },
  { name: "Turkish Rock & Indie Mix", value: "turkish", query: "turkce rock en iyi sarkilar mix" },
] as const;

export const radioCommand = new SlashCommandBuilder()
  .setName("radio")
  .setDescription("Start a 24/7 radio or continuous music mix in your VC")
  .addStringOption((opt) =>
    opt
      .setName("station")
      .setDescription("Choose a radio station")
      .setRequired(true)
      .addChoices(
        ...RADIO_STATIONS.map((s) => ({ name: s.name, value: s.value }))
      )
  );

export const musicSlashCommands = [
  playCommand,
  skipCommand,
  queueCommand,
  pauseCommand,
  resumeCommand,
  volumeCommand,
  shuffleCommand,
  removeCommand,
  lyricsCommand,
  radioCommand,
];

export function onMusicStateChange(listener: (guildId: string) => void): void {
  musicListeners.push(listener);
}

function notifyMusicChange(guildId: string): void {
  for (const listener of musicListeners) {
    try {
      listener(guildId);
    } catch {
      // ignore
    }
  }
}

function getMusicState(guildId: string): GuildMusicState {
  let state = musicStates.get(guildId);
  if (!state) {
    state = {
      current: null,
      queue: [],
      paused: false,
      loop: "off",
      skipVotes: new Set(),
    };
    musicStates.set(guildId, state);
  }
  return state;
}

export function getMusicSnapshot(guildId: string): {
  current: Track | null;
  queue: Track[];
  paused: boolean;
  loop: LoopMode;
} {
  const state = musicStates.get(guildId);
  if (!state) {
    return { current: null, queue: [], paused: false, loop: "off" };
  }
  return {
    current: state.current,
    queue: [...state.queue],
    paused: state.paused,
    loop: state.loop,
  };
}

export function clearMusicQueue(guildId: string): void {
  const state = musicStates.get(guildId);
  if (!state) return;
  state.current = null;
  state.queue = [];
  state.paused = false;
  state.skipVotes.clear();
  notifyMusicChange(guildId);
}

export function getNowPlaying(guildId: string): Track | null {
  return musicStates.get(guildId)?.current ?? null;
}

export function removeQueuedTrack(guildId: string, index: number): Track | null {
  const state = musicStates.get(guildId);
  if (!state || index < 0 || index >= state.queue.length) return null;
  const [removed] = state.queue.splice(index, 1);
  notifyMusicChange(guildId);
  return removed ?? null;
}

export function setMusicPausedState(guildId: string, paused: boolean): boolean {
  const ok = paused ? pausePlayback(guildId) : resumePlayback(guildId);
  if (ok) {
    const state = musicStates.get(guildId);
    if (state) state.paused = paused;
    notifyMusicChange(guildId);
  }
  return ok;
}

export function cycleLoopMode(guildId: string): LoopMode {
  const state = getMusicState(guildId);
  const order: LoopMode[] = ["off", "track", "queue"];
  const next = order[(order.indexOf(state.loop) + 1) % order.length];
  state.loop = next;
  notifyMusicChange(guildId);
  return next;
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
    if (!listId || listId.startsWith("RD")) return null;
    return listId;
  } catch {
    return null;
  }
}

async function resolvePlaylist(
  listId: string,
  requestedBy: string
): Promise<{
  title: string;
  url: string;
  thumbnail?: string;
  tracks: Track[];
} | null> {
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

const AVOID_TITLE_PATTERNS: Array<{ keyword: string; regex: RegExp }> = [
  { keyword: "video version", regex: /\bvideo\s+version\b/i },
  { keyword: "short film", regex: /\bshort\s+film\b/i },
  { keyword: "music video", regex: /\b(?:official\s+)?music\s+video\b/i },
  { keyword: "official video", regex: /\bofficial\s+video\b/i },
  { keyword: "live", regex: /\blive\b/i },
  { keyword: "reaction", regex: /\breaction\b/i },
  { keyword: "karaoke", regex: /\bkaraoke\b/i },
  { keyword: "cover", regex: /\bcover\b/i },
  { keyword: "slowed", regex: /\b(?:slowed|reverb|sped\s*up|nightcore)\b/i },
  { keyword: "1 hour", regex: /\b(?:1\s*hour|10\s*hours|loop)\b/i },
];

function scoreAudioResult(
  title: string,
  channelName: string,
  queryLower: string
): number {
  let score = 0;

  // Strongly prefer official YouTube Music auto-generated "- Topic" studio tracks and "Official Audio"
  if (channelName.endsWith(" - Topic")) score += 40;
  if (/\bofficial\s+audio\b/i.test(title)) score += 30;
  else if (/\baudio\b/i.test(title)) score += 15;
  if (/\blyrics?\b/i.test(title)) score += 8;

  // Penalize video versions, music videos, live recordings, covers, etc. unless explicitly requested
  for (const { keyword, regex } of AVOID_TITLE_PATTERNS) {
    if (regex.test(title) && !queryLower.includes(keyword)) {
      score -= 35;
    }
  }

  return score;
}

async function searchTopTracks(
  query: string,
  requestedBy: string,
  limit = 3
): Promise<Track[]> {
  const cleanedQuery = query.trim();
  const queryLower = cleanedQuery.toLowerCase();
  const searchTerm = /\b(video|live|remix|cover|karaoke|radio|mix)\b/i.test(
    cleanedQuery
  )
    ? cleanedQuery
    : `${cleanedQuery} official audio`;

  const results = await ytSearch(searchTerm);
  const ranked = results.videos
    .slice(0, 8)
    .map((v, idx) => ({
      video: v,
      score:
        scoreAudioResult(v.title, v.author?.name ?? "", queryLower) - idx * 2,
    }))
    .sort((a, b) => b.score - a.score);

  return ranked.slice(0, limit).map(({ video: v }) => ({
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

async function playNext(
  guildId: string,
  options?: { skipped?: boolean }
): Promise<void> {
  const state = getMusicState(guildId);
  const previous = state.current;

  if (!options?.skipped && previous) {
    if (state.loop === "track") {
      state.queue.unshift(previous);
    } else if (state.loop === "queue") {
      state.queue.push(previous);
    }
  }

  const next = state.queue.shift() ?? null;
  state.current = next;
  state.paused = false;
  state.skipVotes.clear();
  notifyMusicChange(guildId);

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
        void playNext(guildId, { skipped: true });
      },
    });
  } catch (err) {
    console.error(`[Music] Failed to start "${next.title}":`, err);
    void playNext(guildId, { skipped: true });
  }
}

/**
 * Programmatic helper for voice-controlled music ("OK JARVIS, play ...") and Dashboard API.
 */
export async function playTrackByQuery(
  guildId: string,
  query: string,
  requestedBy: string
): Promise<{ track: Track; startedNow: boolean } | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  let track = await resolveDirectOrSingleUrl(trimmed, requestedBy);
  if (!track) {
    const results = await searchTopTracks(trimmed, requestedBy, 1);
    track = results[0] ?? null;
  }
  if (!track) return null;

  const state = getMusicState(guildId);
  const startedNow = !state.current;
  state.queue.push(track);
  notifyMusicChange(guildId);

  if (startedNow) {
    await playNext(guildId);
  }
  return { track, startedNow };
}

export async function skipTrackNow(guildId: string): Promise<string | null> {
  const state = musicStates.get(guildId);
  if (!state?.current) return null;
  const skippedTitle = state.current.title;
  stopMusicPlayback(guildId);
  await playNext(guildId, { skipped: true });
  return skippedTitle;
}

async function castSkipVote(
  guild: Guild,
  member: GuildMember
): Promise<{ ok: boolean; message: string; ephemeral: boolean }> {
  const state = musicStates.get(guild.id);
  if (!state?.current) {
    return {
      ok: false,
      message: "Nothing is currently playing.",
      ephemeral: true,
    };
  }

  const voiceInfo = getVoiceSessionInfo(guild.id);
  if (!voiceInfo.connected || !voiceInfo.channelId) {
    return {
      ok: false,
      message: "I'm not currently in a voice channel.",
      ephemeral: true,
    };
  }

  const botVoiceChannel = guild.channels.cache.get(voiceInfo.channelId);
  if (!botVoiceChannel || !botVoiceChannel.isVoiceBased()) {
    return {
      ok: false,
      message: "Could not find my current voice channel.",
      ephemeral: true,
    };
  }

  if (member.voice.channelId !== botVoiceChannel.id) {
    return {
      ok: false,
      message:
        "You need to be in the same voice channel as the bot to vote to skip.",
      ephemeral: true,
    };
  }

  if (member.voice.deaf) {
    return {
      ok: false,
      message: "You can't vote to skip while deafened.",
      ephemeral: true,
    };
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

  if (state.skipVotes.has(member.id)) {
    return {
      ok: false,
      message: `You already voted to skip (**${state.skipVotes.size}/${required}** votes needed).`,
      ephemeral: true,
    };
  }

  state.skipVotes.add(member.id);
  const votes = state.skipVotes.size;

  if (votes >= required) {
    const skippedTitle = state.current.title;
    stopMusicPlayback(guild.id);
    await playNext(guild.id, { skipped: true });
    return {
      ok: true,
      message: `Skip vote passed (**${votes}/${required}**) — skipped **${skippedTitle}**.`,
      ephemeral: false,
    };
  }

  return {
    ok: true,
    message: `**${member.displayName}** voted to skip **${state.current.title}** (**${votes}/${required}** votes needed).`,
    ephemeral: false,
  };
}

function buildMusicControlRow(guildId: string): ActionRowBuilder<ButtonBuilder> {
  const state = getMusicState(guildId);
  const loopLabel =
    state.loop === "off"
      ? "Loop: Off"
      : state.loop === "track"
        ? "Loop: Track"
        : "Loop: Queue";

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("music_toggle_pause")
      .setLabel(state.paused ? "Resume" : "Pause")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("music_vote_skip")
      .setLabel("Vote Skip")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("music_cycle_loop")
      .setLabel(loopLabel)
      .setStyle(
        state.loop === "off" ? ButtonStyle.Secondary : ButtonStyle.Success
      ),
    new ButtonBuilder()
      .setCustomId("music_stop")
      .setLabel("Stop")
      .setStyle(ButtonStyle.Danger)
  );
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

  // Handle persistent interactive music player buttons
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith("music_")) return;
    if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
      return;
    }

    const guildId = interaction.guild.id;

    if (interaction.customId === "music_toggle_pause") {
      const state = getMusicState(guildId);
      if (!state.current) {
        await interaction.reply({
          content: "Nothing is currently playing.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const nextPaused = !state.paused;
      setMusicPausedState(guildId, nextPaused);
      await interaction.update({
        components: [buildMusicControlRow(guildId)],
      });
      return;
    }

    if (interaction.customId === "music_vote_skip") {
      const result = await castSkipVote(interaction.guild, interaction.member);
      await interaction.reply({
        content: result.message,
        ...(result.ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
      });
      return;
    }

    if (interaction.customId === "music_cycle_loop") {
      cycleLoopMode(guildId);
      await interaction.update({
        components: [buildMusicControlRow(guildId)],
      });
      return;
    }

    if (interaction.customId === "music_stop") {
      stopPlayback(guildId);
      clearMusicQueue(guildId);
      await interaction.update({
        components: [],
      });
      await interaction.followUp({
        content: `**${interaction.member.displayName}** stopped playback and cleared the queue.`,
      });
    }
  });

  // Handle music slash commands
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
        // 0. Spotify track / playlist / album URL
        if (parseSpotifyUrl(query)) {
          const sp = await resolveSpotifyQueries(query, 25);
          if (!sp || sp.queries.length === 0) {
            await interaction.editReply(
              "Could not read that Spotify link (make sure it is public)."
            );
            return;
          }

          await ensureVoiceConnection(client, voiceChannel);
          const resolvedTracks: Track[] = [];
          for (const q of sp.queries) {
            const hits = await searchTopTracks(q, requester, 1);
            if (hits[0]) resolvedTracks.push(hits[0]);
          }

          if (resolvedTracks.length === 0) {
            await interaction.editReply(
              "Could not find matching audio on YouTube for that Spotify link."
            );
            return;
          }

          const state = getMusicState(interaction.guild.id);
          const shouldStartNow = !state.current;
          state.queue.push(...resolvedTracks);
          recordSongPlayed(
            interaction.guild.id,
            interaction.user.id,
            resolvedTracks.length
          );
          notifyMusicChange(interaction.guild.id);

          if (shouldStartNow) {
            await playNext(interaction.guild.id);
          }

          if (resolvedTracks.length === 1) {
            await interaction.editReply({
              embeds: [
                buildTrackEmbed(
                  resolvedTracks[0],
                  shouldStartNow,
                  state.queue.length
                ),
              ],
              components: [buildMusicControlRow(interaction.guild.id)],
            });
          } else {
            const embed = new EmbedBuilder()
              .setColor(0x1db954)
              .setTitle("Spotify Playlist Queued")
              .setDescription(`**${sp.title}**`)
              .addFields(
                {
                  name: "Tracks Added",
                  value: `${resolvedTracks.length}`,
                  inline: true,
                },
                { name: "Requested by", value: requester, inline: true }
              );
            await interaction.editReply({
              embeds: [embed],
              components: [buildMusicControlRow(interaction.guild.id)],
            });
          }
          return;
        }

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
            recordSongPlayed(
              interaction.guild.id,
              interaction.user.id,
              playlist.tracks.length
            );
            notifyMusicChange(interaction.guild.id);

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

            await interaction.editReply({
              embeds: [embed],
              components: [buildMusicControlRow(interaction.guild.id)],
            });
            return;
          }
        }

        const directTrack = await resolveDirectOrSingleUrl(query, requester);
        if (directTrack) {
          await ensureVoiceConnection(client, voiceChannel);
          const state = getMusicState(interaction.guild.id);
          const shouldStartNow = !state.current;
          state.queue.push(directTrack);
          recordSongPlayed(interaction.guild.id, interaction.user.id, 1);
          notifyMusicChange(interaction.guild.id);

          if (shouldStartNow) {
            await playNext(interaction.guild.id);
          }

          await interaction.editReply({
            embeds: [
              buildTrackEmbed(directTrack, shouldStartNow, state.queue.length),
            ],
            components: [buildMusicControlRow(interaction.guild.id)],
          });
          return;
        }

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
          recordSongPlayed(interaction.guild.id, interaction.user.id, 1);
          notifyMusicChange(interaction.guild.id);

          if (shouldStartNow) {
            await playNext(interaction.guild.id);
          }

          await interaction.editReply({
            embeds: [
              buildTrackEmbed(chosen, shouldStartNow, state.queue.length),
            ],
            components: [buildMusicControlRow(interaction.guild.id)],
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

      const result = await castSkipVote(interaction.guild, interaction.member);
      await interaction.reply({
        content: result.message,
        ...(result.ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
      });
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
        const loopTag = state.loop !== "off" ? ` [Loop: ${state.loop}]` : "";
        lines.push(
          `**Now Playing${statusTag}${loopTag}:** [${state.current.title}](${state.current.url}) \`[${state.current.duration}]\``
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

      await interaction.reply({
        embeds: [embed],
        components: [buildMusicControlRow(interaction.guildId)],
      });
      return;
    }

    if (interaction.commandName === "pause") {
      if (!interaction.guildId) return;
      const paused = setMusicPausedState(interaction.guildId, true);
      await interaction.reply({
        content: paused ? "Paused playback." : "Nothing is playing right now.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.commandName === "resume") {
      if (!interaction.guildId) return;
      const resumed = setMusicPausedState(interaction.guildId, false);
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
      await interaction.reply(`Music volume set to **${updated}%**.`);
      return;
    }

    if (interaction.commandName === "shuffle") {
      if (!interaction.guildId) return;
      const state = musicStates.get(interaction.guildId);
      if (!state || state.queue.length < 2) {
        await interaction.reply({
          content: "Need at least 2 upcoming tracks in the queue to shuffle.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      for (let i = state.queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.queue[i], state.queue[j]] = [state.queue[j], state.queue[i]];
      }
      notifyMusicChange(interaction.guildId);
      await interaction.reply(
        `Shuffled **${state.queue.length}** upcoming tracks in the queue.`
      );
      return;
    }

    if (interaction.commandName === "remove") {
      if (!interaction.guildId) return;
      const pos = interaction.options.getInteger("position", true);
      const removed = removeQueuedTrack(interaction.guildId, pos - 1);
      if (!removed) {
        await interaction.reply({
          content: `No track at queue position **#${pos}**.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.reply(
        `Removed **#${pos} ${removed.title}** from the queue.`
      );
      return;
    }

    if (interaction.commandName === "lyrics") {
      const explicitQuery = interaction.options.getString("query")?.trim();
      const currentTitle = interaction.guildId
        ? getNowPlaying(interaction.guildId)?.title
        : undefined;
      const query = explicitQuery || currentTitle;

      if (!query) {
        await interaction.reply({
          content:
            "Nothing is playing right now — provide a song name like `/lyrics query:Bohemian Rhapsody`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply();
      const result = await fetchSongLyrics(query);
      if (!result) {
        await interaction.editReply(
          `Could not find lyrics for **"${query}"**.`
        );
        return;
      }

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${result.title} — ${result.artist}`)
        .setDescription(result.lyrics.slice(0, 4096));

      await interaction.editReply({ embeds: [embed] });
      return;
    }

    if (interaction.commandName === "radio") {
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
          content: "Join a voice channel first, then run `/radio`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const stationKey = interaction.options.getString("station", true);
      const station = RADIO_STATIONS.find((s) => s.value === stationKey);
      if (!station) return;

      await interaction.deferReply();
      try {
        await ensureVoiceConnection(client, voiceChannel);
        const hits = await searchTopTracks(
          station.query,
          interaction.member.displayName,
          1
        );
        const streamTrack = hits[0];
        if (!streamTrack) {
          await interaction.editReply("Could not find a live stream for that station.");
          return;
        }

        stopMusicPlayback(interaction.guild.id);
        clearMusicQueue(interaction.guild.id);
        const state = getMusicState(interaction.guild.id);
        state.loop = "track";
        state.queue.push(streamTrack);
        recordSongPlayed(interaction.guild.id, interaction.user.id, 1);
        await playNext(interaction.guild.id);

        const embed = new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle(`24/7 Radio: ${station.name}`)
          .setDescription(`[${streamTrack.title}](${streamTrack.url})`)
          .setFooter({ text: "Continuous radio mode active (Loop: Track)" });
        if (streamTrack.thumbnail) {
          embed.setThumbnail(streamTrack.thumbnail);
        }

        await interaction.editReply({
          embeds: [embed],
          components: [buildMusicControlRow(interaction.guild.id)],
        });
      } catch (err) {
        console.error("[Music] /radio error:", err);
        await interaction.editReply("Failed to start radio station.");
      }
    }
  });
}
