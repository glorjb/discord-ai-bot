import Groq from "groq-sdk";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import {
  getSavedGuildSettings,
  updateSavedGuildSettings,
} from "../storage/settings";

const DEFAULT_VOICE_MODE = "auto";

export const AVAILABLE_TTS_VOICES = [
  { name: "Auto (Multilingual J.A.R.V.I.S. - EN/TR/ES/IT)", value: "auto" },
  { name: "Brian Multilingual (Crisp Male)", value: "en-US-BrianMultilingualNeural" },
  { name: "Andrew Multilingual (Warm Male)", value: "en-US-AndrewMultilingualNeural" },
  { name: "William Multilingual (AU/UK Male)", value: "en-AU-WilliamMultilingualNeural" },
  { name: "Orpheus Daniel (Ultra-Realistic EN)", value: "orpheus:daniel" },
  { name: "Ryan (UK Male)", value: "en-GB-RyanNeural" },
  { name: "Ahmet (TR Male)", value: "tr-TR-AhmetNeural" },
  { name: "Emel (TR Female)", value: "tr-TR-EmelNeural" },
  { name: "Alvaro (ES Male)", value: "es-ES-AlvaroNeural" },
  { name: "Diego (IT Male)", value: "it-IT-DiegoNeural" },
] as const;

const guildVoices = new Map<string, string>();
let groqClient: Groq | null = null;
let orpheusDisabled = false;

function getGroqClient(): Groq | null {
  if (!process.env.GROQ_API_KEY) return null;
  if (!groqClient) {
    groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY });
  }
  return groqClient;
}

export function getGuildVoice(guildId?: string): string {
  if (guildId) {
    if (guildVoices.has(guildId)) {
      return guildVoices.get(guildId)!;
    }
    const saved = getSavedGuildSettings(guildId).ttsVoice;
    if (saved) {
      guildVoices.set(guildId, saved);
      return saved;
    }
  }
  return process.env.TTS_VOICE?.trim() || DEFAULT_VOICE_MODE;
}

export function setGuildVoice(guildId: string, voice: string): void {
  guildVoices.set(guildId, voice);
  updateSavedGuildSettings(guildId, { ttsVoice: voice });
}

type DetectedLang = "tr" | "es" | "it" | "en";

function detectLanguage(text: string): DetectedLang {
  if (
    /[çğıöşüİÇĞÖŞÜ]/.test(text) ||
    /\b(?:merhaba|selam|nasilsin|tesekkur|elbette|anlasildi|hos\s*geldin|tamam|efendim|buyurun|sarki|muzik|baskenti|bir|ben|sen|siz|evet|hayir|lutfen|guzel|oldu|degil|yok|var|kanka|nasil)\b/i.test(
      text
    )
  ) {
    return "tr";
  }

  if (
    /[ñ¿¡]/.test(text) ||
    /\b(?:hola|gracias|buenos|buenas|claro|entendido|canción|música|cómo|qué)\b/i.test(
      text
    )
  ) {
    return "es";
  }

  if (
    /\b(?:ciao|grazie|prego|benvenuto|certamente|canzone|musica|buongiorno|buonasera|capito)\b/i.test(
      text
    )
  ) {
    return "it";
  }

  return "en";
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function synthesizeWithOrpheus(
  text: string,
  voice = "daniel"
): Promise<Buffer | null> {
  if (orpheusDisabled) return null;
  const groq = getGroqClient();
  if (!groq) return null;

  try {
    const res = await groq.audio.speech.create({
      model: "canopylabs/orpheus-v1-english",
      voice,
      input: text,
      response_format: "wav",
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 ? buf : null;
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (msg.includes("model_terms_required")) {
      orpheusDisabled = true;
      console.warn(
        "[TTS] Groq Orpheus requires 1-click terms acceptance at https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english — using 96kbps Edge TTS for now."
      );
    } else {
      console.warn("[TTS] Groq Orpheus failed, falling back to Edge TTS:", msg);
    }
    return null;
  }
}

async function synthesizeWithEdge(
  text: string,
  voice: string,
  rate = "+10%"
): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3
    );
    const { audioStream } = tts.toStream(escapeXml(text), { rate });

    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    tts.close();
  }
}

export async function synthesizeSpeech(
  text: string,
  guildId?: string
): Promise<Buffer> {
  const cleaned = text.trim();
  if (!cleaned) {
    return Buffer.alloc(0);
  }

  const configured = getGuildVoice(guildId);

  // Explicit Orpheus voice selected
  if (configured.startsWith("orpheus:")) {
    const orpheusVoice = configured.slice("orpheus:".length) || "daniel";
    const orpheusBuf = await synthesizeWithOrpheus(cleaned, orpheusVoice);
    if (orpheusBuf) return orpheusBuf;
    return await synthesizeWithEdge(cleaned, "en-GB-RyanNeural", "+8%");
  }

  // Auto mode: native Turkish/Spanish/Italian voices at brisk natural tempo (zero English accent in Turkish!)
  if (configured.toLowerCase() === "auto") {
    const lang = detectLanguage(cleaned);
    if (lang === "tr") {
      return await synthesizeWithEdge(cleaned, "tr-TR-AhmetNeural", "+12%");
    }
    if (lang === "es") {
      return await synthesizeWithEdge(cleaned, "es-ES-AlvaroNeural", "+10%");
    }
    if (lang === "it") {
      return await synthesizeWithEdge(cleaned, "it-IT-DiegoNeural", "+10%");
    }

    const orpheusBuf = await synthesizeWithOrpheus(cleaned, "daniel");
    if (orpheusBuf) return orpheusBuf;
    return await synthesizeWithEdge(cleaned, "en-GB-RyanNeural", "+8%");
  }

  return await synthesizeWithEdge(cleaned, configured, "+8%");
}
