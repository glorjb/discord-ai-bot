import Groq, { toFile } from "groq-sdk";

let groqClient: Groq | null = null;

function getGroqClient(): Groq {
  if (!groqClient) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("Missing GROQ_API_KEY environment variable.");
    }
    groqClient = new Groq({ apiKey });
  }
  return groqClient;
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

function cleanTranscript(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (NOISE_ONLY_PATTERN.test(trimmed)) return "";
  if (NON_SPEECH_TAG_PATTERN.test(trimmed)) return "";
  if (NON_LATIN_SCRIPT_PATTERN.test(trimmed)) return "";

  const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (HALLUCINATION_PHRASES.has(normalized)) return "";

  const alnumCount = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
  if (alnumCount < 2) return "";

  return trimmed;
}

interface VerboseSegment {
  no_speech_prob?: number;
}

interface VerboseTranscription {
  text?: string;
  language?: string;
  segments?: VerboseSegment[];
}

export async function transcribeAudio(wavBuffer: Buffer): Promise<string> {
  if (!wavBuffer || wavBuffer.length === 0) {
    return "";
  }

  const groq = getGroqClient();
  const file = await toFile(wavBuffer, "utterance.wav", { type: "audio/wav" });

  const language = process.env.STT_LANGUAGE?.trim() || undefined;
  const sttModel = process.env.STT_MODEL?.trim() || "whisper-large-v3";
  const wakeHint = process.env.WAKE_WORD?.trim()
    ? `${process.env.WAKE_WORD.trim()}, Hey Jarvis, voice chat, VC, sesten çık, şarkı çal`
    : "OK JARVIS, Hey Jarvis, voice chat, VC, sesten çık, şarkı çal";

  const response = (await groq.audio.transcriptions.create({
    file,
    model: sttModel,
    response_format: "verbose_json",
    temperature: 0,
    ...(language ? { language } : {}),
    prompt: wakeHint,
  })) as unknown as VerboseTranscription;

  // Drop languages outside English, Turkish, Spanish, and Italian
  if (response.language) {
    const detected = response.language.toLowerCase().trim();
    if (!ALLOWED_STT_LANGUAGES.has(detected)) {
      return "";
    }
  }

  // Drop segments where Whisper itself says it's almost certainly silence/noise
  if (response.segments && response.segments.length > 0) {
    const avgNoSpeech =
      response.segments.reduce(
        (sum, seg) => sum + (seg.no_speech_prob ?? 0),
        0
      ) / response.segments.length;
    if (avgNoSpeech > 0.88) {
      return "";
    }
  }

  return cleanTranscript(response.text ?? "");
}
