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
} from "discord.js";
import ffmpegStatic from "ffmpeg-static";
import prism from "prism-media";
import type { SpeechHandler, VoiceUtterance } from "../types";
import { pcmToWav } from "./wav";

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE) / 1000;
const MIN_UTTERANCE_MS = 300;
const SILENCE_DURATION_MS = 900;

interface GuildVoiceSession {
  guildId: string;
  channelId: string;
  connection: VoiceConnection;
  player: AudioPlayer;
  activeCaptures: Set<string>;
  isSpeaking: boolean;
  activeFfmpeg: ChildProcess | null;
}

const sessions = new Map<string, GuildVoiceSession>();

export const joinCommand = new SlashCommandBuilder()
  .setName("join")
  .setDescription("Join your current voice channel (DAVE E2EE enabled)");

export const leaveCommand = new SlashCommandBuilder()
  .setName("leave")
  .setDescription("Leave the current voice channel");

export const stopCommand = new SlashCommandBuilder()
  .setName("stop")
  .setDescription("Interrupt the bot's current voice playback");

export const voiceSlashCommands = [joinCommand, leaveCommand, stopCommand];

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

  const wasSpeaking = isBotSpeaking(guildId);
  session.isSpeaking = false;

  if (session.activeFfmpeg && !session.activeFfmpeg.killed) {
    session.activeFfmpeg.kill("SIGKILL");
    session.activeFfmpeg = null;
  }

  session.player.stop(true);
  return wasSpeaking;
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

  // Stop any previous playback before starting the new clip
  stopPlayback(guildId);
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
      session.isSpeaking = false;
      if (session.activeFfmpeg === ffmpeg) {
        session.activeFfmpeg = null;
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

function cleanupSession(guildId: string): void {
  const session = sessions.get(guildId);
  if (!session) return;

  stopPlayback(guildId);
  sessions.delete(guildId);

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
    // Ignore audio while the bot itself is speaking to prevent feedback loops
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
      console.error(`[Voice] Opus decode error for user ${userId}:`, err);
      cleanupCapture();
    });

    decoder.on("end", async () => {
      cleanupCapture();

      // Re-check in case the bot started speaking while we were capturing
      if (isBotSpeaking(guildId)) return;

      const pcmBuffer = Buffer.concat(pcmChunks);
      const durationMs = Math.round(pcmBuffer.length / BYTES_PER_MS);
      if (durationMs < MIN_UTTERANCE_MS) {
        return;
      }

      let username = cachedMember?.displayName ?? userId;
      if (!cachedMember && guild) {
        try {
          const member = await guild.members.fetch(userId);
          if (member.user.bot) return;
          username = member.displayName;
        } catch {
          // Fall back to userId if member fetch fails
        }
      }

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

export function registerVoiceHandlers(
  client: Client,
  onSpeech: SpeechHandler
): void {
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

      // Clean up any existing session in this guild
      cleanupSession(interaction.guild.id);

      const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: interaction.guild.id,
        adapterCreator: interaction.guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false,
      });

      const player = createAudioPlayer();
      connection.subscribe(player);

      const session: GuildVoiceSession = {
        guildId: interaction.guild.id,
        channelId: voiceChannel.id,
        connection,
        player,
        activeCaptures: new Set(),
        isSpeaking: false,
        activeFfmpeg: null,
      };
      sessions.set(interaction.guild.id, session);

      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
        } catch {
          cleanupSession(interaction.guild!.id);
        }
      });

      connection.on(VoiceConnectionStatus.Destroyed, () => {
        sessions.delete(interaction.guild!.id);
      });

      try {
        await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
        attachReceiver(client, session, onSpeech);
        await interaction.editReply(
          `Joined **${voiceChannel.name}** with DAVE E2EE enabled. Speak whenever you're ready!`
        );
      } catch (err) {
        console.error("[Voice] Failed to become ready:", err);
        cleanupSession(interaction.guild.id);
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
      await interaction.reply({
        content: stopped
          ? "Stopped speaking."
          : "I wasn't speaking right now.",
        flags: MessageFlags.Ephemeral,
      });
    }
  });
}
