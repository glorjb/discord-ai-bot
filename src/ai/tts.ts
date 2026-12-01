import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const DEFAULT_VOICE_MODE = "auto";

export const AVAILABLE_TTS_VOICES = [
  { name: "Auto (Match Reply Language)", value: "auto" },
  { name: "Ryan (UK Male - J.A.R.V.I.S.)", value: "en-GB-RyanNeural" },
  { name: "Andrew (US Male)", value: "en-US-AndrewNeural" },
  { name: "Aria (US Female)", value: "en-US-AriaNeural" },
  { name: "Sonia (UK Female)", value: "en-GB-SoniaNeural" },
  { name: "Ahmet (TR Male)", value: "tr-TR-AhmetNeural" },
  { name: "Emel (TR Female)", value: "tr-TR-EmelNeural" },
  { name: "Alvaro (ES Male)", value: "es-ES-AlvaroNeural" },
  { name: "Diego (IT Male)", value: "it-IT-DiegoNeural" },
] as const;

const guildVoices = new Map<string, string>();

export function getGuildVoice(guildId?: string): string {
  if (guildId && guildVoices.has(guildId)) {
    return guildVoices.get(guildId)!;
  }
  return process.env.TTS_VOICE?.trim() || DEFAULT_VOICE_MODE;
}

export function setGuildVoice(guildId: string, voice: string): void {
  guildVoices.set(guildId, voice);
}

function detectVoiceForText(text: string): string {
  // Turkish-specific letters or common Turkish words
  if (
    /[çğıöşüİÇĞÖŞÜ]/.test(text) ||
    /\b(?:merhaba|selam|nasilsin|tesekkur|elbette|anlasildi|hos\s*geldin|tamam|efendim|buyurun|sarki|muzik|baskenti|bir|ben|sen|siz|evet|hayir|lutfen|guzel|oldu|degil|yok|var|kanka|nasil)\b/i.test(
      text
    )
  ) {
    return "tr-TR-AhmetNeural";
  }

  // Spanish cues
  if (
    /[ñ¿¡]/.test(text) ||
    /\b(?:hola|gracias|buenos|buenas|claro|entendido|canción|música|cómo|qué)\b/i.test(
      text
    )
  ) {
    return "es-ES-AlvaroNeural";
  }

  // Italian cues
  if (
    /\b(?:ciao|grazie|prego|benvenuto|certamente|canzone|musica|buongiorno|buonasera|capito)\b/i.test(
      text
    )
  ) {
    return "it-IT-DiegoNeural";
  }

  // Default to British male J.A.R.V.I.S. voice for English
  return "en-GB-RyanNeural";
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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
  const voice =
    configured.toLowerCase() === "auto"
      ? detectVoiceForText(cleaned)
      : configured;

  const tts = new MsEdgeTTS();

  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(escapeXml(cleaned));

    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    return Buffer.concat(chunks);
  } finally {
    tts.close();
  }
}
