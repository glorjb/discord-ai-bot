import { spawn, type ChildProcess } from "node:child_process";
import {
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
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
import { OpusEncoder } from "@discordjs/opus";
import ffmpegStatic from "ffmpeg-static";
import { interruptLiveTurn, warmLiveSession } from "../ai/live";
import { synthesizeSpeech } from "../ai/tts";
import { resolveMemberName } from "../config";
import {
  getSavedGuildSettings,
  updateSavedGuildSettings,
} from "../storage/settings";
import type { SpeechHandler, VoiceUtterance } from "../types";
import { AudioMixer } from "./mixer";
import { pcm48kStereoTo16kMonoPcm, pcmToWav } from "./wav";

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE) / 1000;
const MIN_UTTERANCE_MS = 320;
const SILENCE_DURATION_MS = 380;
const MAX_CAPTURE_MS = 12_000;
const MIN_SPEECH_RMS = 280;
const BARGE_IN_ACTIVE_MS = 240;
const BARGE_IN_ACTIVE_RMS = 520;
const BARGE_IN_LOUD_MS = 380;
const BARGE_IN_LOUD_RMS = 850;
const DEFAULT_MUSIC_VOLUME = 35;
const EMPTY_VC_LEAVE_MS = 120_000; // 2 minutes
const MAX_MUSIC_BUFFER_BYTES = SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE * 3; // ~3s PCM buffer cap

const guildVolumes = new Map<string, number>();
const guildGreetingsEnabled = new Map<string, boolean>();

export function getGuildVolume(guildId: string): number {
  if (guildVolumes.has(guildId)) {
    return guildVolumes.get(guildId)!;
  }
  const saved = getSavedGuildSettings(guildId).volume;
  if (typeof saved === "number") {
    guildVolumes.set(guildId, saved);
    return saved;
  }
  return DEFAULT_MUSIC_VOLUME;
}

export function setGuildVolume(guildId: string, percent: number): number {
  const clamped = Math.max(1, Math.min(100, Math.round(percent)));
  guildVolumes.set(guildId, clamped);
  updateSavedGuildSettings(guildId, { volume: clamped });
  const session = sessions.get(guildId);
  if (session) {
    session.mixer.setMusicVolume(clamped);
  }
  return clamped;
}

export function isGreetingsEnabled(guildId: string): boolean {
  if (guildGreetingsEnabled.has(guildId)) {
    return guildGreetingsEnabled.get(guildId)!;
  }
  const saved = getSavedGuildSettings(guildId).greetings;
  if (typeof saved === "boolean") {
    guildGreetingsEnabled.set(guildId, saved);
    return saved;
  }
  return true;
}

export function setGreetingsEnabled(guildId: string, enabled: boolean): void {
  guildGreetingsEnabled.set(guildId, enabled);
  updateSavedGuildSettings(guildId, { greetings: enabled });
}

function computePcmRms(pcmBuffer: Buffer): number {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount === 0) return 0;
  let sumSquares = 0;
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
  mixer: AudioMixer;
  activeCaptures: Set<string>;
  isVoiceSpeaking: boolean;
  voiceFfmpeg: ChildProcess | null;
  musicFfmpeg: ChildProcess | null;
  musicSourceProc: ChildProcess | null;
  musicToken: number;
  voiceToken: number;
  emptyTimer: NodeJS.Timeout | null;
  backpressureTimer: NodeJS.Timeout | null;
}

const sessions = new Map<string, GuildVoiceSession>();
const cleanupListeners: Array<(guildId: string) => void> = [];
let registeredSpeechHandler: SpeechHandler | null = null;
let bargeInChecker: ((guildId: string, userId: string) => boolean) | null = null;
let voiceReadyHandler: ((guildId: string) => Promise<void>) | null = null;

export function setBargeInChecker(
  checker: (guildId: string, userId: string) => boolean
): void {
  bargeInChecker = checker;
}

export function setOnVoiceReady(
  handler: (guildId: string) => Promise<void>
): void {
  voiceReadyHandler = handler;
}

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

/**
 * Returns true only when J.A.R.V.I.S. himself is speaking (TTS / greetings).
 * Music playback does NOT block speech capture so users can still issue
 * voice commands ("OK JARVIS, skip") while music is playing.
 */
export function isBotSpeaking(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  return session.isVoiceSpeaking || session.mixer.isVoiceActive();
}

export function stopMusicPlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;

  const wasPlaying =
    Boolean(session.musicFfmpeg) ||
    session.mixer.isMusicActive() ||
    session.mixer.isMusicPaused();

  session.musicToken += 1;
  if (session.backpressureTimer) {
    clearInterval(session.backpressureTimer);
    session.backpressureTimer = null;
  }
  if (session.musicSourceProc && !session.musicSourceProc.killed) {
    session.musicSourceProc.kill("SIGKILL");
    session.musicSourceProc = null;
  }
  if (session.musicFfmpeg && !session.musicFfmpeg.killed) {
    session.musicFfmpeg.kill("SIGKILL");
    session.musicFfmpeg = null;
  }
  session.mixer.clearMusic();
  return wasPlaying;
}

export function stopVoicePlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;

  const wasSpeaking = isBotSpeaking(guildId);
  session.voiceToken += 1;
  session.isVoiceSpeaking = false;
  if (session.voiceFfmpeg && !session.voiceFfmpeg.killed) {
    session.voiceFfmpeg.kill("SIGKILL");
    session.voiceFfmpeg = null;
  }
  session.mixer.clearVoice();
  return wasSpeaking;
}

export function stopPlayback(guildId: string): boolean {
  const stoppedMusic = stopMusicPlayback(guildId);
  const stoppedVoice = stopVoicePlayback(guildId);
  return stoppedMusic || stoppedVoice;
}

export function pausePlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  if (!session.mixer.isMusicActive() && !session.musicFfmpeg) return false;
  if (session.mixer.isMusicPaused()) return false;
  session.mixer.setMusicPaused(true);
  return true;
}

export function resumePlayback(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  if (!session.mixer.isMusicPaused()) return false;
  session.mixer.setMusicPaused(false);
  return true;
}

function ensurePlayerActive(session: GuildVoiceSession): void {
  if (
    session.player.state.status === AudioPlayerStatus.Idle ||
    session.mixer.destroyed ||
    session.mixer.readableEnded
  ) {
    console.warn(
      `[Voice] AudioPlayer/Mixer was inactive in guild ${session.guildId} — creating fresh AudioMixer`
    );
    try {
      session.mixer.destroyMixer();
    } catch {
      // already destroyed
    }
    session.mixer = new AudioMixer(getGuildVolume(session.guildId));
    const resource = createAudioResource(session.mixer, {
      inputType: StreamType.Raw,
    });
    session.connection.subscribe(session.player);
    session.player.play(resource);
  }
}

/**
 * Streams raw 48kHz stereo PCM directly into the voice overlay channel
 * (used by Gemini Live native audio for instant zero-FFmpeg playback with music ducking).
 */
export function startLiveVoiceStream(guildId: string): {
  pushPcm: (pcm48kStereo: Buffer) => void;
  finish: () => Promise<void>;
} | null {
  const session = sessions.get(guildId);
  if (!session) return null;

  ensurePlayerActive(session);
  stopVoicePlayback(guildId);
  const token = ++session.voiceToken;
  session.isVoiceSpeaking = true;
  let speakingSignalled = false;

  return {
    pushPcm: (pcm48kStereo: Buffer) => {
      if (session.voiceToken !== token) return;
      if (!speakingSignalled) {
        speakingSignalled = true;
        session.connection.setSpeaking(true);
      }
      session.mixer.pushVoicePcm(pcm48kStereo);
    },
    finish: () =>
      new Promise<void>((resolve) => {
        if (session.voiceToken !== token) {
          resolve();
          return;
        }
        let done = false;
        const complete = () => {
          if (done) return;
          done = true;
          clearTimeout(safetyTimer);
          if (session.voiceToken === token) {
            session.isVoiceSpeaking = false;
          }
          resolve();
        };
        // Safety watchdog so isVoiceSpeaking can NEVER deadlock forever
        const safetyTimer = setTimeout(() => {
          if (!done) {
            console.warn(
              `[Voice] Live voice drain watchdog triggered in guild ${guildId}`
            );
            session.mixer.clearVoice();
            complete();
          }
        }, 15_000);

        session.mixer.setOnVoiceDrained(complete);
      }),
  };
}

/**
 * Plays a TTS / announcement MP3 buffer on the voice overlay channel.
 * Automatically ducks any playing music to ~18% without stopping it!
 */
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

  ensurePlayerActive(session);
  stopVoicePlayback(guildId);
  const token = ++session.voiceToken;
  session.isVoiceSpeaking = true;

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

    session.voiceFfmpeg = ffmpeg;

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (session.voiceToken === token) {
        session.isVoiceSpeaking = false;
        if (session.voiceFfmpeg === ffmpeg) {
          session.voiceFfmpeg = null;
        }
      }
      if (err) reject(err);
      else resolve();
    };

    const decodedVoiceChunks: Buffer[] = [];

    ffmpeg.stdout.on("data", (chunk: Buffer) => {
      if (session.voiceToken !== token) return;
      decodedVoiceChunks.push(chunk);
    });

    ffmpeg.stdout.on("end", () => {
      if (session.voiceToken !== token) {
        finish();
        return;
      }
      // Signal Discord SSRC speaking & push full decoded TTS PCM at once
      if (decodedVoiceChunks.length > 0) {
        session.connection.setSpeaking(true);
        session.mixer.pushVoicePcm(Buffer.concat(decodedVoiceChunks));
      }
      const safetyTimer = setTimeout(() => {
        session.mixer.clearVoice();
        finish();
      }, 15_000);
      session.mixer.setOnVoiceDrained(() => {
        clearTimeout(safetyTimer);
        finish();
      });
    });

    ffmpeg.on("error", (err) => {
      console.error("[Voice] TTS FFmpeg spawn error:", err);
      finish(err);
    });

    ffmpeg.on("close", (code) => {
      if (code && code !== 0 && !settled) {
        finish();
      }
    });

    ffmpeg.stderr.on("data", (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg) console.error(`[Voice] TTS FFmpeg stderr: ${msg}`);
    });

    ffmpeg.stdin.on("error", () => {
      // Ignore EPIPE when interrupted
    });

    ffmpeg.stdin.end(mp3Buffer);
  });
}

/**
 * Streams a music URL into the mixer's music channel.
 * Music volume is controlled live by AudioMixer (ducking automatically during speech).
 */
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

  ensurePlayerActive(session);
  stopMusicPlayback(guildId);
  const token = ++session.musicToken;
  session.mixer.setMusicVolume(getGuildVolume(guildId));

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

  session.musicFfmpeg = ffmpeg;

  // Backpressure controller so long tracks don't buffer unbounded PCM in RAM
  session.backpressureTimer = setInterval(() => {
    if (session.musicToken !== token || !ffmpeg.stdout || ffmpeg.killed) return;
    const buffered = session.mixer.getMusicBufferBytes();
    if (buffered > MAX_MUSIC_BUFFER_BYTES && !ffmpeg.stdout.isPaused()) {
      ffmpeg.stdout.pause();
    } else if (
      buffered < MAX_MUSIC_BUFFER_BYTES / 2 &&
      ffmpeg.stdout.isPaused()
    ) {
      ffmpeg.stdout.resume();
    }
  }, 100);

  let settled = false;
  const finish = (err?: Error) => {
    if (settled) return;
    settled = true;

    const wasInterrupted = session.musicToken !== token;
    if (!wasInterrupted) {
      if (session.backpressureTimer) {
        clearInterval(session.backpressureTimer);
        session.backpressureTimer = null;
      }
      if (session.musicFfmpeg === ffmpeg) {
        session.musicFfmpeg = null;
      }
    }

    if (wasInterrupted) return;
    if (err) callbacks?.onError?.(err);
    else callbacks?.onFinish?.();
  };

  ffmpeg.stdout.on("data", (chunk: Buffer) => {
    if (session.musicToken !== token) return;
    session.mixer.pushMusicPcm(chunk);
  });

  ffmpeg.stdout.on("end", () => {
    if (session.musicToken !== token) return;
    session.mixer.markMusicStreamEnded(() => finish());
  });

  ffmpeg.on("error", (err) => {
    console.error("[Voice] Stream FFmpeg spawn error:", err);
    finish(err);
  });

  ffmpeg.stderr.on("data", (data: Buffer) => {
    const msg = data.toString().trim();
    if (msg) console.error(`[Voice] Stream FFmpeg stderr: ${msg}`);
  });
}

/**
 * Streams a YouTube URL by piping `yt-dlp -o -` directly into `ffmpeg -i pipe:0`.
 * Avoids HTTP 403 / header / cipher errors when playing YouTube on cloud VMs.
 */
export function playYouTubeStream(
  guildId: string,
  youtubeUrl: string,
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

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { YOUTUBE_DL_PATH } = require("yt-dlp-exec/src/constants") as {
    YOUTUBE_DL_PATH: string;
  };

  ensurePlayerActive(session);
  stopMusicPlayback(guildId);
  const token = ++session.musicToken;
  session.mixer.setMusicVolume(getGuildVolume(guildId));

  const ytdlp = spawn(
    YOUTUBE_DL_PATH,
    [
      "-f",
      "bestaudio/best",
      "--no-playlist",
      "--no-warnings",
      "--quiet",
      "-o",
      "-",
      youtubeUrl,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const ffmpeg = spawn(
    ffmpegStatic as string,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      "pipe:0",
      "-vn",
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

  session.musicSourceProc = ytdlp;
  session.musicFfmpeg = ffmpeg;

  ytdlp.stdout.pipe(ffmpeg.stdin);

  ffmpeg.stdin.on("error", () => {
    // Ignore EPIPE on /skip or /stop
  });

  session.backpressureTimer = setInterval(() => {
    if (session.musicToken !== token || !ffmpeg.stdout || ffmpeg.killed) return;
    const buffered = session.mixer.getMusicBufferBytes();
    if (buffered > MAX_MUSIC_BUFFER_BYTES && !ffmpeg.stdout.isPaused()) {
      ffmpeg.stdout.pause();
    } else if (
      buffered < MAX_MUSIC_BUFFER_BYTES / 2 &&
      ffmpeg.stdout.isPaused()
    ) {
      ffmpeg.stdout.resume();
    }
  }, 100);

  let settled = false;
  let receivedAudio = false;
  const finish = (err?: Error) => {
    if (settled) return;
    settled = true;

    const wasInterrupted = session.musicToken !== token;
    if (!wasInterrupted) {
      if (session.backpressureTimer) {
        clearInterval(session.backpressureTimer);
        session.backpressureTimer = null;
      }
      if (session.musicSourceProc === ytdlp) session.musicSourceProc = null;
      if (session.musicFfmpeg === ffmpeg) session.musicFfmpeg = null;
    }

    if (wasInterrupted) return;
    if (err) callbacks?.onError?.(err);
    else callbacks?.onFinish?.();
  };

  ffmpeg.stdout.on("data", (chunk: Buffer) => {
    if (session.musicToken !== token) return;
    if (!receivedAudio) {
      receivedAudio = true;
      session.connection.setSpeaking(true);
      console.log(`[Voice] Music PCM stream started in guild ${guildId}`);
    }
    session.mixer.pushMusicPcm(chunk);
  });

  ffmpeg.stdout.on("end", () => {
    if (session.musicToken !== token) return;
    if (!receivedAudio) {
      finish(new Error("yt-dlp/ffmpeg produced no audio data"));
      return;
    }
    session.mixer.markMusicStreamEnded(() => finish());
  });

  ytdlp.on("error", (err) => {
    console.error("[Voice] yt-dlp spawn error:", err);
    finish(err);
  });

  ytdlp.stderr.on("data", (data: Buffer) => {
    const msg = data.toString().trim();
    if (msg) console.error(`[Voice] yt-dlp stderr: ${msg}`);
  });

  ffmpeg.on("error", (err) => {
    console.error("[Voice] Stream FFmpeg spawn error:", err);
    finish(err);
  });

  ffmpeg.stderr.on("data", (data: Buffer) => {
    const msg = data.toString().trim();
    if (msg) console.error(`[Voice] Stream FFmpeg stderr: ${msg}`);
  });
}

export function leaveVoiceChannel(guildId: string): boolean {
  if (!sessions.has(guildId)) return false;
  cleanupSession(guildId);
  return true;
}

function cleanupSession(guildId: string): void {
  const session = sessions.get(guildId);
  if (!session) return;

  if (session.emptyTimer) {
    clearTimeout(session.emptyTimer);
    session.emptyTimer = null;
  }

  stopPlayback(guildId);
  session.mixer.destroyMixer();
  session.player.stop(true);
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
    if (activeCaptures.has(userId)) return;

    const guild = client.guilds.cache.get(guildId);
    const botVoice = guild?.members.me?.voice;
    // Pause listening when server-muted or server-deafened so zero STT tokens are wasted
    if (botVoice?.mute || botVoice?.deaf) return;

    const cachedMember = guild?.members.cache.get(userId);
    if (cachedMember?.user.bot) return;

    activeCaptures.add(userId);

    const opusStream = connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: SILENCE_DURATION_MS,
      },
    });

    // Decode each Opus packet individually so 1 corrupted DAVE packet NEVER destroys the whole utterance
    const opusDecoder = new OpusEncoder(SAMPLE_RATE, CHANNELS);
    const pcmChunks: Buffer[] = [];
    let captureFinished = false;
    let totalCapturedBytes = 0;
    let didBargeIn = false;

    const finishCapture = async () => {
      if (captureFinished) return;
      captureFinished = true;
      clearTimeout(maxCaptureTimer);
      activeCaptures.delete(userId);
      try {
        opusStream.destroy();
      } catch {
        // ignore
      }

      // If J.A.R.V.I.S. is STILL speaking (meaning audio wasn't strong enough to barge in,
      // e.g. quiet headset echo), ignore it so he doesn't answer his own echo.
      if (isBotSpeaking(guildId) && !didBargeIn) return;

      const pcmBuffer = Buffer.concat(pcmChunks);
      const durationMs = Math.round(pcmBuffer.length / BYTES_PER_MS);
      if (durationMs < MIN_UTTERANCE_MS) {
        return;
      }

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
          // Fall back to userId
        }
      }
      const username = resolveMemberName(userId, displayName);

      const pcm16kMono = pcm48kStereoTo16kMonoPcm(pcmBuffer);
      const utterance: VoiceUtterance = {
        guildId,
        channelId,
        userId,
        username,
        pcm16kMono,
        wavBuffer: pcmToWav(pcm16kMono, 16000, 1, 16),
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
    };

    const maxCaptureTimer = setTimeout(() => {
      void finishCapture();
    }, MAX_CAPTURE_MS);

    opusStream.on("data", (packet: Buffer) => {
      if (captureFinished) return;
      try {
        const pcm = opusDecoder.decode(packet);
        if (pcm && pcm.length > 0) {
          pcmChunks.push(pcm);
          totalCapturedBytes += pcm.length;

          // Barge-in: allow users to cut J.A.R.V.I.S. off mid-sentence ONLY when he is actually
          // playing audible voice (session.mixer.isVoiceActive()), never while still thinking before first audio.
          if (!didBargeIn && session.mixer.isVoiceActive()) {
            const elapsedMs = totalCapturedBytes / BYTES_PER_MS;
            const isActiveSpeaker = bargeInChecker?.(guildId, userId) ?? true;
            const minMs = isActiveSpeaker
              ? BARGE_IN_ACTIVE_MS
              : BARGE_IN_LOUD_MS;
            const minRms = isActiveSpeaker
              ? BARGE_IN_ACTIVE_RMS
              : BARGE_IN_LOUD_RMS;

            if (elapsedMs >= minMs) {
              const rms = computePcmRms(Buffer.concat(pcmChunks));
              if (rms >= minRms) {
                didBargeIn = true;
                stopVoicePlayback(guildId);
                interruptLiveTurn(guildId);
                console.log(
                  `[Voice] Barge-in by ${cachedMember?.displayName ?? userId} (${Math.round(elapsedMs)}ms, RMS ${Math.round(rms)}) — interrupted J.A.R.V.I.S.`
                );
              }
            }
          }
        }
      } catch {
        // Silently skip single corrupted DAVE/Opus packet and keep capturing the rest of the sentence
      }
    });

    opusStream.on("error", (err) => {
      console.error(`[Voice] Opus receive error for user ${userId}:`, err);
      void finishCapture();
    });

    opusStream.on("end", () => {
      void finishCapture();
    });

    opusStream.on("close", () => {
      void finishCapture();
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

  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Play },
  });
  const mixer = new AudioMixer(getGuildVolume(guildId));

  player.on("error", (err) => {
    console.error(`[Voice] AudioPlayer error in guild ${guildId}:`, err.message);
  });

  connection.subscribe(player);

  const session: GuildVoiceSession = {
    guildId,
    channelId: voiceChannel.id,
    connection,
    player,
    mixer,
    activeCaptures: new Set(),
    isVoiceSpeaking: false,
    voiceFfmpeg: null,
    musicFfmpeg: null,
    musicSourceProc: null,
    musicToken: 0,
    voiceToken: 0,
    emptyTimer: null,
    backpressureTimer: null,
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
    const resource = createAudioResource(session.mixer, {
      inputType: StreamType.Raw,
    });
    session.player.play(resource);
    if (registeredSpeechHandler) {
      attachReceiver(client, session, registeredSpeechHandler);
    }
    // Pre-warm Gemini Live WebSocket & audibly announce "Warming up systems..." in Charon voice
    if (voiceReadyHandler) {
      void voiceReadyHandler(guildId);
    } else {
      void warmLiveSession(guildId);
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

  // Entrance greetings (ducks music, never stops it) + Auto-leave empty VC (2 min)
  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const guildId = newState.guild.id;
    const session = sessions.get(guildId);
    if (!session) return;

    // Keep session synced if an admin drags J.A.R.V.I.S. to another VC or disconnects him
    if (newState.id === client.user?.id) {
      if (!newState.channelId) {
        cleanupSession(guildId);
        return;
      }
      if (newState.channelId !== session.channelId) {
        session.channelId = newState.channelId;
      }
    }

    const botChannel = newState.guild.channels.cache.get(session.channelId);
    if (!botChannel || !botChannel.isVoiceBased()) return;

    const member = newState.member ?? oldState.member;
    if (member && !member.user.bot) {
      const joinedBotChannel =
        oldState.channelId !== session.channelId &&
        newState.channelId === session.channelId;

      if (joinedBotChannel && isGreetingsEnabled(guildId)) {
        const rawName = resolveMemberName(member.id, member.displayName);
        // Use first name (before parentheses like "Arda (Paşa)" -> "Arda")
        const shortName = rawName.split(" (")[0].trim();
        const greeting = `Hoş geldin, ${shortName}.`;
        try {
          const mp3 = await synthesizeSpeech(greeting, guildId);
          if (mp3.length > 0 && sessions.has(guildId)) {
            await playAudioBuffer(guildId, mp3);
          }
        } catch (err) {
          console.warn("[Voice] Entrance greeting failed:", err);
        }
      }
    }

    // Count humans via guild.voiceStates.cache (reliably populated by GuildVoiceStates intent)
    const humanCount = newState.guild.voiceStates.cache.filter(
      (vs) =>
        vs.channelId === session.channelId &&
        vs.id !== client.user?.id &&
        !vs.member?.user.bot
    ).size;

    if (humanCount === 0) {
      if (!session.emptyTimer) {
        console.log(
          `[Voice] Channel ${botChannel.name} is empty — leaving in 2 minutes if nobody joins.`
        );
        session.emptyTimer = setTimeout(() => {
          const currentSession = sessions.get(guildId);
          if (!currentSession) return;
          const stillEmpty =
            newState.guild.voiceStates.cache.filter(
              (vs) =>
                vs.channelId === currentSession.channelId &&
                vs.id !== client.user?.id &&
                !vs.member?.user.bot
            ).size === 0;
          if (stillEmpty) {
            console.log(
              `[Voice] Auto-leaving empty voice channel in guild ${guildId}.`
            );
            cleanupSession(guildId);
          }
        }, EMPTY_VC_LEAVE_MS);
      }
    } else if (session.emptyTimer) {
      clearTimeout(session.emptyTimer);
      session.emptyTimer = null;
    }
  });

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
