import { spawn, type ChildProcess } from "node:child_process";
import {
  AudioPlayerStatus,
  EndBehaviorType,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import {
  Events,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
  type Client,
  type VoiceBasedChannel,
} from "discord.js";
import ffmpegStatic from "ffmpeg-static";
import prism from "prism-media";
import { resolveMemberName } from "../config";
import type { SpeechHandler, VoiceUtterance } from "../types";
import { pcmToWav } from "./wav";

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE) / 1000;
const MIN_UTTERANCE_MS = 650;
const SILENCE_DURATION_MS = 1100;
const MIN_SPEECH_RMS = 450;
const DEFAULT_MUSIC_VOLUME = 35;

const guildVolumes = new Map<string, number>();

export function getGuildVolume(guildId: string): number {
  return guildVolumes.get(guildId) ?? DEFAULT_MUSIC_VOLUME;
}

export function setGuildVolume(guildId: string, percent: number): number {
  const clamped = Math.max(1, Math.min(100, Math.round(percent)));
  guildVolumes.set(guildId, clamped);
  return clamped;
}

function computePcmRms(pcmBuffer: Buffer): number {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount === 0) return 0;
  let sumSquares = 0;
  // Step by 4 samples (8 bytes) for fast RMS estimation
  let sampled = 0;
  for (let i = 0; i + 1 < pcmBuffer.length; i += 8) {
    const sample = pcmBuffer.readInt16LE(i);
    sumSquares += sample * sample;
    sampled += 1;
  }
  return sampled > 0 ? Math.sqrt(sumSquares / sampled) : 0;
}

interface GuildVoiceSession {
  guildId: string;
  channelId: string;
  connection: VoiceConnection;
  player: AudioPlayer;
  activeCaptures: Set<string>;
  isSpeaking: boolean;
  activeFfmpeg: ChildProcess | null;
  playbackToken: number;
}

const sessions = new Map<string, GuildVoiceSession>();
const cleanupListeners: Array<(guildId: string) => void> = [];
let registeredSpeechHandler: SpeechHandler | null = null;

export const joinCommand = new SlashCommandBuilder()
  .setName("join")
  .setDescription("Join your current voice channel (DAVE E2EE enabled)");

export const leaveCommand = new SlashCommandBuilder()
  .setName("leave")
  .setDescription("Leave the current voice channel");

export const stopCommand = new SlashCommandBuilder()
  .setName("stop")
  .setDescription("Interrupt voice playback and clear any music queue");

export const voiceSlashCommands = [joinCommand, leaveCommand, stopCommand];

export function onVoiceSessionCleanup(
  listener: (guildId: string) => void
): void {
  cleanupListeners.push(listener);
}

export function getVoiceSessionInfo(guildId: string): {
  connected: boolean;
  channelId: string | null;
  speaking: boolean;
} {
  const session = sessions.get(guildId);
  if (!session) {
    return { connected: false, channelId: null, speaking: false };
  }
  return {
    connected: true,
    channelId: session.channelId,
    speaking: isBotSpeaking(guildId),
  };
}

export function isBotSpeaking(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  return (
    session.isSpeaking ||
    session.player.state.status === AudioPlayerStatus.Playing ||
    session.player.state.status === AudioPlayerStatus.Buffering
  );
}

export function stopPlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;

  const wasSpeaking =
    isBotSpeaking(guildId) ||
    session.player.state.status === AudioPlayerStatus.Paused;
  session.playbackToken += 1;
  session.isSpeaking = false;

  if (session.activeFfmpeg && !session.activeFfmpeg.killed) {
    session.activeFfmpeg.kill("SIGKILL");
    session.activeFfmpeg = null;
  }

  session.player.stop(true);
  return wasSpeaking;
}

export function pausePlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  if (session.player.state.status !== AudioPlayerStatus.Playing) return false;
  return session.player.pause(true);
}

export function resumePlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  if (session.player.state.status !== AudioPlayerStatus.Paused) return false;
  return session.player.unpause();
}

export async function playAudioBuffer(
  guildId: string,
  mp3Buffer: Buffer
): Promise<void> {
  const session = sessions.get(guildId);
  if (!session || mp3Buffer.length === 0) {
    return;
  }

  if (!ffmpegStatic) {
    throw new Error("ffmpeg-static binary path is unavailable.");
  }

  stopPlayback(guildId);
  const token = ++session.playbackToken;
  session.isSpeaking = true;

  return new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(
      ffmpegStatic as string,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        String(SAMPLE_RATE),
        "-ac",
        String(CHANNELS),
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    session.activeFfmpeg = ffmpeg;

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (session.playbackToken === token) {
        session.isSpeaking = false;
        if (session.activeFfmpeg === ffmpeg) {
          session.activeFfmpeg = null;
        }
      }
      session.player.off(AudioPlayerStatus.Idle, onIdle);
      session.player.off("error", onPlayerError);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    const onIdle = () => finish();
    const onPlayerError = (err: Error) => {
      console.error(`[Voice] AudioPlayer error in guild ${guildId}:`, err);
      finish(err);
    };

    ffmpeg.on("error", (err) => {
      console.error(`[Voice] FFmpeg spawn error:`, err);
      finish(err);
    });

    ffmpeg.stderr.on("data", (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg) {
        console.error(`[Voice] FFmpeg stderr: ${msg}`);
      }
    });

    ffmpeg.stdin.on("error", () => {
      // Ignore EPIPE when playback is interrupted early via /stop
    });

    const resource = createAudioResource(ffmpeg.stdout, {
      inputType: StreamType.Raw,
    });

    session.player.once(AudioPlayerStatus.Idle, onIdle);
    session.player.once("error", onPlayerError);
    session.player.play(resource);

    ffmpeg.stdin.end(mp3Buffer);
  });
}

export function playAudioUrl(
  guildId: string,
  streamUrl: string,
  callbacks?: {
    onFinish?: () => void;
    onError?: (err: Error) => void;
  }
): void {
  const session = sessions.get(guildId);
  if (!session) {
    callbacks?.onError?.(new Error("Not connected to a voice channel."));
    return;
  }

  if (!ffmpegStatic) {
    callbacks?.onError?.(new Error("ffmpeg-static binary path is unavailable."));
    return;
  }

  stopPlayback(guildId);
  const token = ++session.playbackToken;
  session.isSpeaking = true;

  const volumeScale = (getGuildVolume(guildId) / 100).toFixed(2);

  const ffmpeg = spawn(
    ffmpegStatic as string,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-reconnect",
      "1",
      "-reconnect_streamed",
      "1",
      "-reconnect_delay_max",
      "5",
      "-i",
      streamUrl,
      "-vn",
      "-filter:a",
      `volume=${volumeScale}`,
      "-f",
      "s16le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      String(CHANNELS),
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  session.activeFfmpeg = ffmpeg;

  let settled = false;
  const finish = (err?: Error) => {
    if (settled) return;
    settled = true;

    const wasInterrupted = session.playbackToken !== token;
    if (!wasInterrupted) {
      session.isSpeaking = false;
      if (session.activeFfmpeg === ffmpeg) {
        session.activeFfmpeg = null;
      }
    }

    session.player.off(AudioPlayerStatus.Idle, onIdle);
    session.player.off("error", onPlayerError);

    if (wasInterrupted) return;
    if (err) {
      callbacks?.onError?.(err);
    } else {
      callbacks?.onFinish?.();
    }
  };

  const onIdle = () => finish();
  const onPlayerError = (err: Error) => {
    console.error(`[Voice] Stream AudioPlayer error in guild ${guildId}:`, err);
    finish(err);
  };

  ffmpeg.on("error", (err) => {
    console.error("[Voice] Stream FFmpeg spawn error:", err);
    finish(err);
  });

  ffmpeg.stderr.on("data", (data: Buffer) => {
    const msg = data.toString().trim();
    if (msg) {
      console.error(`[Voice] Stream FFmpeg stderr: ${msg}`);
    }
  });

  const resource = createAudioResource(ffmpeg.stdout, {
    inputType: StreamType.Raw,
  });

  session.player.once(AudioPlayerStatus.Idle, onIdle);
  session.player.once("error", onPlayerError);
  session.player.play(resource);
}

export function leaveVoiceChannel(guildId: string): boolean {
  if (!sessions.has(guildId)) return false;
  cleanupSession(guildId);
  return true;
}

function cleanupSession(guildId: string): void {
  const session = sessions.get(guildId);
  if (!session) return;

  stopPlayback(guildId);
  sessions.delete(guildId);

  for (const listener of cleanupListeners) {
    try {
      listener(guildId);
    } catch (err) {
      console.error("[Voice] Cleanup listener error:", err);
    }
  }

  try {
    if (session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      session.connection.destroy();
    }
  } catch {
    // Already destroyed
  }
}

function attachReceiver(
  client: Client,
  session: GuildVoiceSession,
  onSpeech: SpeechHandler
): void {
  const { connection, guildId, channelId, activeCaptures } = session;

  connection.receiver.speaking.on("start", (userId) => {
    // Ignore audio while the bot itself is speaking or playing music
    if (isBotSpeaking(guildId)) return;
    if (activeCaptures.has(userId)) return;

    const guild = client.guilds.cache.get(guildId);
    const cachedMember = guild?.members.cache.get(userId);
    if (cachedMember?.user.bot) return;

    activeCaptures.add(userId);

    const opusStream = connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: SILENCE_DURATION_MS,
      },
    });

    const decoder = new prism.opus.Decoder({
      rate: SAMPLE_RATE,
      channels: CHANNELS,
      frameSize: 960,
    });

    const pcmChunks: Buffer[] = [];
    opusStream.pipe(decoder);

    decoder.on("data", (chunk: Buffer) => {
      pcmChunks.push(chunk);
    });

    const cleanupCapture = () => {
      activeCaptures.delete(userId);
    };

    opusStream.on("error", (err) => {
      console.error(`[Voice] Opus receive error for user ${userId}:`, err);
      cleanupCapture();
    });

    decoder.on("error", (err) => {
      if (err.message?.includes("corrupted")) {
        // Common single-packet artifact during DAVE key transitions
        console.warn(`[Voice] Dropped corrupted Opus packet for user ${userId}`);
      } else {
        console.error(`[Voice] Opus decode error for user ${userId}:`, err);
      }
      cleanupCapture();
    });

    decoder.on("end", async () => {
      cleanupCapture();

      if (isBotSpeaking(guildId)) return;

      const pcmBuffer = Buffer.concat(pcmChunks);
      const durationMs = Math.round(pcmBuffer.length / BYTES_PER_MS);
      if (durationMs < MIN_UTTERANCE_MS) {
        return;
      }

      // Skip silence / quiet mic clicks before calling Whisper (saves RPM & prevents hallucinations)
      const rms = computePcmRms(pcmBuffer);
      if (rms < MIN_SPEECH_RMS) {
        return;
      }

      let displayName = cachedMember?.displayName ?? userId;
      if (!cachedMember && guild) {
        try {
          const member = await guild.members.fetch(userId);
          if (member.user.bot) return;
          displayName = member.displayName;
        } catch {
          // Fall back to userId if member fetch fails
        }
      }
      const username = resolveMemberName(userId, displayName);

      const utterance: VoiceUtterance = {
        guildId,
        channelId,
        userId,
        username,
        wavBuffer: pcmToWav(pcmBuffer, SAMPLE_RATE, CHANNELS, 16),
        durationMs,
      };

      try {
        const audioBuffer = await onSpeech(utterance);
        if (audioBuffer && audioBuffer.length > 0) {
          await playAudioBuffer(guildId, audioBuffer);
        }
      } catch (err) {
        console.error(
          `[Voice] Error handling utterance from ${username}:`,
          err
        );
      }
    });
  });
}

export async function ensureVoiceConnection(
  client: Client,
  voiceChannel: VoiceBasedChannel
): Promise<void> {
  const guildId = voiceChannel.guild.id;
  const existing = sessions.get(guildId);

  if (existing && existing.channelId === voiceChannel.id) {
    return;
  }

  cleanupSession(guildId);

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });

  const player = createAudioPlayer();
  connection.subscribe(player);

  const session: GuildVoiceSession = {
    guildId,
    channelId: voiceChannel.id,
    connection,
    player,
    activeCaptures: new Set(),
    isSpeaking: false,
    activeFfmpeg: null,
    playbackToken: 0,
  };
  sessions.set(guildId, session);

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      cleanupSession(guildId);
    }
  });

  connection.on(VoiceConnectionStatus.Destroyed, () => {
    sessions.delete(guildId);
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    if (registeredSpeechHandler) {
      attachReceiver(client, session, registeredSpeechHandler);
    }
  } catch (err) {
    cleanupSession(guildId);
    throw err;
  }
}

export function registerVoiceHandlers(
  client: Client,
  onSpeech: SpeechHandler
): void {
  registeredSpeechHandler = onSpeech;

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "join") {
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
          content: "Join a voice channel first, then run `/join`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply();

      try {
        await ensureVoiceConnection(client, voiceChannel);
        await interaction.editReply(
          `Joined **${voiceChannel.name}** with DAVE E2EE enabled. Speak whenever you're ready!`
        );
      } catch (err) {
        console.error("[Voice] Failed to become ready:", err);
        await interaction.editReply(
          "Could not connect to the voice channel in time. Please try again."
        );
      }
      return;
    }

    if (interaction.commandName === "leave") {
      if (!interaction.guildId || !sessions.has(interaction.guildId)) {
        await interaction.reply({
          content: "I'm not currently in a voice channel.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      cleanupSession(interaction.guildId);
      await interaction.reply("Left the voice channel.");
      return;
    }

    if (interaction.commandName === "stop") {
      if (!interaction.guildId) {
        await interaction.reply({
          content: "This command can only be used in a server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const stopped = stopPlayback(interaction.guildId);
      for (const listener of cleanupListeners) {
        try {
          listener(interaction.guildId);
        } catch {
          // ignore
        }
      }
      await interaction.reply({
        content: stopped
          ? "Stopped playback and cleared the music queue."
          : "Nothing was playing right now.",
        flags: MessageFlags.Ephemeral,
      });
    }
  });
}
