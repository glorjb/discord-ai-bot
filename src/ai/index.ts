import type { SpeechHandler, VoiceUtterance } from "../types";
import { generateReply } from "./llm";
import { transcribeAudio } from "./stt";
import { synthesizeSpeech } from "./tts";

export { transcribeAudio } from "./stt";
export {
  generateReply,
  clearChannelMemory,
  setChannelPersona,
  getChannelPersona,
  summarizeConversation,
} from "./llm";
export {
  synthesizeSpeech,
  AVAILABLE_TTS_VOICES,
  getGuildVoice,
  setGuildVoice,
} from "./tts";
export { generateImage, type ImageAspectRatio } from "./image";
export {
  addMemory,
  clearMemories,
  listMemories,
  removeMemory,
  type MemoryEntry,
} from "./memory";

export const DEFAULT_WAKE_WORD = "OK JARVIS";

const guildWakeWords = new Map<string, string | null>();

function getDefaultWakeWord(): string | null {
  const envWord = process.env.WAKE_WORD?.trim();
  if (!envWord) {
    return DEFAULT_WAKE_WORD;
  }
  if (["off", "none", "disable"].includes(envWord.toLowerCase())) {
    return null;
  }
  return envWord;
}

export function getWakeWord(guildId: string): string | null {
  if (guildWakeWords.has(guildId)) {
    return guildWakeWords.get(guildId) ?? null;
  }
  return getDefaultWakeWord();
}

export function setWakeWord(guildId: string, word: string | null): void {
  const cleaned = word?.trim() ?? "";
  guildWakeWords.set(guildId, cleaned.length > 0 ? cleaned : null);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWakeWordPattern(wakeWord: string): string {
  return wakeWord
    .trim()
    .split(/\s+/)
    .map((token) => {
      const lower = token.toLowerCase();
      if (lower === "ok" || lower === "okay") {
        return "(?:o\\.?k\\.?|okay)";
      }
      return escapeRegExp(token);
    })
    .join("[\\s,.:;!?-]+");
}

function matchWakeWord(transcript: string, wakeWord: string): string | null {
  const core = buildWakeWordPattern(wakeWord);
  const pattern = new RegExp(`\\b${core}\\b`, "i");
  if (!pattern.test(transcript)) {
    return null;
  }

  const leadingPattern = new RegExp(
    `^(?:hey[\\s,]+)?${core}[,:!?.\\s]*`,
    "i"
  );
  const stripped = transcript.replace(leadingPattern, "").trim();
  return stripped.length > 0 ? stripped : transcript;
}

export const handleVoiceUtterance: SpeechHandler = async (
  utterance: VoiceUtterance
): Promise<Buffer | null> => {
  const totalStart = performance.now();

  try {
    const sttStart = performance.now();
    const transcript = await transcribeAudio(utterance.wavBuffer);
    const sttMs = Math.round(performance.now() - sttStart);

    if (!transcript) {
      console.log(
        `[AI] Ignored empty/noise utterance from ${utterance.username} (${utterance.durationMs}ms audio, STT ${sttMs}ms)`
      );
      return null;
    }

    console.log(
      `[AI] STT (${sttMs}ms) ${utterance.username}: "${transcript}"`
    );

    const activeWakeWord = getWakeWord(utterance.guildId);
    let prompt = transcript;
    if (activeWakeWord) {
      const matched = matchWakeWord(transcript, activeWakeWord);
      if (!matched) {
        console.log(
          `[AI] Wake word "${activeWakeWord}" not detected — ignoring utterance`
        );
        return null;
      }
      prompt = matched;
    }

    const llmStart = performance.now();
    const reply = await generateReply(
      utterance.channelId,
      utterance.username,
      prompt
    );
    const llmMs = Math.round(performance.now() - llmStart);

    if (!reply) {
      console.log(`[AI] LLM returned empty reply (${llmMs}ms)`);
      return null;
    }

    console.log(`[AI] LLM (${llmMs}ms): "${reply}"`);

    const ttsStart = performance.now();
    const audioBuffer = await synthesizeSpeech(reply, utterance.guildId);
    const ttsMs = Math.round(performance.now() - ttsStart);
    const totalMs = Math.round(performance.now() - totalStart);

    console.log(
      `[AI] TTS (${ttsMs}ms, ${audioBuffer.length} bytes) | Total: ${totalMs}ms`
    );

    return audioBuffer.length > 0 ? audioBuffer : null;
  } catch (err) {
    const totalMs = Math.round(performance.now() - totalStart);
    const status = (err as { status?: number })?.status;
    if (status === 429) {
      console.warn(
        `[AI] Groq STT rate limit hit (20 RPM free tier) — skipping utterance (${totalMs}ms)`
      );
    } else {
      console.error(`[AI] Voice pipeline failed after ${totalMs}ms:`, err);
    }
    return null;
  }
};
