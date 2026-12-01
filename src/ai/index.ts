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
const CONVERSATION_WINDOW_MS = 20_000;

const guildWakeWords = new Map<string, string | null>();
// Tracks active follow-up window per (guildId:userId) so users don't have to repeat "OK JARVIS" every turn
const activeConversations = new Map<string, number>();

const END_CONVERSATION_PATTERN =
  /^(?:thanks?|thank you|goodbye|bye|see you|teşekkür(?:ler| ederim)?|sağ\s*ol|eyvallah|görüşürüz|tamam\s+sağ\s*ol|gracias|adiós|grazie|ciao)[.!?\s]*$/i;

function getConversationKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

function hasActiveConversation(guildId: string, userId: string): boolean {
  const expiresAt = activeConversations.get(getConversationKey(guildId, userId));
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    activeConversations.delete(getConversationKey(guildId, userId));
    return false;
  }
  return true;
}

function refreshConversation(guildId: string, userId: string): void {
  activeConversations.set(
    getConversationKey(guildId, userId),
    Date.now() + CONVERSATION_WINDOW_MS
  );
}

function endConversation(guildId: string, userId: string): void {
  activeConversations.delete(getConversationKey(guildId, userId));
}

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
      const inWindow = hasActiveConversation(
        utterance.guildId,
        utterance.userId
      );

      if (matched) {
        prompt = matched;
        refreshConversation(utterance.guildId, utterance.userId);
      } else if (inWindow) {
        prompt = transcript;
        if (END_CONVERSATION_PATTERN.test(transcript)) {
          endConversation(utterance.guildId, utterance.userId);
        } else {
          refreshConversation(utterance.guildId, utterance.userId);
        }
      } else {
        console.log(
          `[AI] Wake word "${activeWakeWord}" not detected — ignoring utterance`
        );
        return null;
      }
    }

    const llmStart = performance.now();
    const reply = await generateReply(
      utterance.channelId,
      utterance.username,
      prompt,
      { fastVoice: true }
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

    // Refresh window after reply is ready so the 20s timer starts when J.A.R.V.I.S. finishes answering
    if (activeWakeWord && hasActiveConversation(utterance.guildId, utterance.userId)) {
      refreshConversation(utterance.guildId, utterance.userId);
    }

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
