import { GoogleGenAI } from "@google/genai";
import Groq, { toFile } from "groq-sdk";
import {
  getSavedGuildSettings,
  updateSavedGuildSettings,
} from "../storage/settings";

export const AVAILABLE_STT_LANGUAGES = [
  { name: "Turkish + English Hybrid (Recommended)", value: "tr" },
  { name: "Auto (EN / TR / ES / IT)", value: "auto" },
  { name: "English Only (en)", value: "en" },
  { name: "Spanish (es)", value: "es" },
  { name: "Italian (it)", value: "it" },
] as const;

const guildSttLanguages = new Map<string, string | null>();

export function getGuildSttLanguage(guildId?: string): string | null {
  if (guildId) {
    if (guildSttLanguages.has(guildId)) {
      return guildSttLanguages.get(guildId) ?? null;
    }
    const saved = getSavedGuildSettings(guildId);
    if ("sttLanguage" in saved) {
      const val = saved.sttLanguage || null;
      guildSttLanguages.set(guildId, val);
      return val;
    }
  }
  const envLang = process.env.STT_LANGUAGE?.trim().toLowerCase();
  return envLang && envLang !== "auto" ? envLang : null;
}

export function setGuildSttLanguage(
  guildId: string,
  lang: string | null
): string | null {
  const cleaned = lang?.trim().toLowerCase() ?? "";
  const val = !cleaned || cleaned === "auto" ? null : cleaned;
  guildSttLanguages.set(guildId, val);
  updateSavedGuildSettings(guildId, { sttLanguage: val });
  return val;
}

let groqClient: Groq | null = null;
let geminiSttClient: GoogleGenAI | null = null;

function getGroqClient(): Groq {
  if (!groqClient) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("Missing GROQ_API_KEY environment variable.");
    }
    // maxRetries: 0 prevents groq-sdk from silently sleeping 10+ seconds on 429 Retry-After!
    groqClient = new Groq({ apiKey, maxRetries: 0, timeout: 3_500 });
  }
  return groqClient;
}

function getGeminiSttClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!geminiSttClient) {
    geminiSttClient = new GoogleGenAI({ apiKey });
  }
  return geminiSttClient;
}

async function transcribeWithGeminiFallback(wavBuffer: Buffer): Promise<string> {
  const ai = getGeminiSttClient();
  if (!ai) return "";
  try {
    const model = process.env.GEMINI_TEXT_MODEL?.trim() || "gemini-3.8-flash";
    const res = await ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: "audio/wav",
                data: wavBuffer.toString("base64"),
              },
            },
            {
              text: "Transcribe the spoken words accurately in the original language (English, Turkish, Spanish, or Italian). Return ONLY the exact transcript text, or an empty string if there is only noise/silence.",
            },
          ],
        },
      ],
    });
    return cleanTranscript(res.text ?? "");
  } catch (err) {
    console.warn(
      "[STT] Gemini audio fallback failed:",
      (err as Error).message
    );
    return "";
  }
}

const NOISE_ONLY_PATTERN = /^[\s.,!?;:'"()[\]{}\-–—…~`*]+$/;
const NON_SPEECH_TAG_PATTERN = /^(\s*(\[[^\]]*\]|\([^)]*\))\s*)+$/;
const ALLOWED_STT_LANGUAGES = new Set([
  "english",
  "en",
  "turkish",
  "tr",
  "spanish",
  "es",
  "italian",
  "it",
]);
// Reject CJK, Cyrillic, Arabic, etc. hallucinations when limited to EN/TR/ES/IT
const NON_LATIN_SCRIPT_PATTERN =
  /[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

// Common standalone Whisper hallucinations emitted on silence/background noise
const HALLUCINATION_PHRASES = new Set([
  "thank you",
  "thank you.",
  "thanks",
  "thanks.",
  "thanks for watching",
  "thanks for watching.",
  "thank you for watching",
  "thank you for watching.",
  "amen",
  "amen.",
  "gracias",
  "gracias.",
  "you",
  "you.",
  "too",
  "too.",
  "bye",
  "bye.",
  "bye-bye",
  "bye-bye.",
  "拜拜",
  "subtitles by",
  "izlediğiniz için teşekkürler",
  "izlediginiz icin tesekkurler",
]);

// Vocabulary-only prompt: improves Turkish/English code-switching & friend name accuracy
// WITHOUT containing any wake word ("OK Jarvis") or action verb that could trigger phantom commands.
const STT_VOCAB_PROMPT =
  "Discord, voice chat, Yiğit, Umut, Arda, Berke, Deniz, Alp, Uras, Ege, Utku, Kubi, Hakan, Kaan, Rüzgar, Doğu, Oğulcan, Ulaş, Batu, Öykü.";

function cleanTranscript(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (NOISE_ONLY_PATTERN.test(trimmed)) return "";
  if (NON_SPEECH_TAG_PATTERN.test(trimmed)) return "";
  if (NON_LATIN_SCRIPT_PATTERN.test(trimmed)) return "";

  const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (HALLUCINATION_PHRASES.has(normalized)) return "";
  // Drop any echo of our vocabulary-only Whisper prompt on silence/noise
  if (
    normalized.includes("discord, voice chat") ||
    normalized.includes("yiğit, umut, arda")
  ) {
    return "";
  }

  const alnumCount = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
  if (alnumCount < 2) return "";

  return trimmed;
}

interface VerboseSegment {
  no_speech_prob?: number;
  avg_logprob?: number;
  compression_ratio?: number;
}

interface VerboseTranscription {
  text?: string;
  language?: string;
  segments?: VerboseSegment[];
}

export async function transcribeAudio(
  wavBuffer: Buffer,
  guildId?: string
): Promise<string> {
  if (!wavBuffer || wavBuffer.length === 0) {
    return "";
  }

  const groq = getGroqClient();
  const file = await toFile(wavBuffer, "utterance.wav", { type: "audio/wav" });

  const language = getGuildSttLanguage(guildId) || undefined;
  // Use fast whisper-large-v3-turbo (~200ms) for wake-word detection because full
  // active-window conversations bypass Whisper and go directly to Gemini 3.8 Live native audio.
  const sttModel = process.env.STT_MODEL?.trim() || "whisper-large-v3-turbo";

  let response: VerboseTranscription;
  try {
    response = (await groq.audio.transcriptions.create({
      file,
      model: sttModel,
      response_format: "verbose_json",
      temperature: 0,
      ...(language ? { language } : {}),
      prompt: STT_VOCAB_PROMPT,
    })) as unknown as VerboseTranscription;
  } catch (err) {
    const msg = (err as Error).message || String(err);
    console.warn(
      `[STT] Groq Whisper failed (${msg}) — switching immediately to Gemini audio fallback`
    );
    return transcribeWithGeminiFallback(wavBuffer);
  }

  // Drop languages outside English, Turkish, Spanish, and Italian
  if (response.language) {
    const detected = response.language.toLowerCase().trim();
    if (!ALLOWED_STT_LANGUAGES.has(detected)) {
      return "";
    }
  }

  // Drop segments where Whisper itself indicates silence, noise, or hallucination,
  // while keeping short 2-word wake calls ("OK Jarvis") that naturally have slightly lower logprob.
  if (response.segments && response.segments.length > 0) {
    const segCount = response.segments.length;
    const avgNoSpeech =
      response.segments.reduce(
        (sum, seg) => sum + (seg.no_speech_prob ?? 0),
        0
      ) / segCount;
    const avgLogprob =
      response.segments.reduce(
        (sum, seg) => sum + (seg.avg_logprob ?? 0),
        0
      ) / segCount;
    const maxCompression = Math.max(
      ...response.segments.map((seg) => seg.compression_ratio ?? 0)
    );

    if (
      avgNoSpeech > 0.78 ||
      (avgNoSpeech > 0.45 && avgLogprob < -1.2) ||
      avgLogprob < -1.6 ||
      maxCompression > 2.4
    ) {
      return "";
    }
  }

  return cleanTranscript(response.text ?? "");
}
