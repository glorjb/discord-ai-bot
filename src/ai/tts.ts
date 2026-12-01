import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const DEFAULT_VOICE = "en-US-AndrewNeural";

export const AVAILABLE_TTS_VOICES = [
  { name: "Andrew (US Male)", value: "en-US-AndrewNeural" },
  { name: "Aria (US Female)", value: "en-US-AriaNeural" },
  { name: "Guy (US Male)", value: "en-US-GuyNeural" },
  { name: "Sonia (UK Female)", value: "en-GB-SoniaNeural" },
  { name: "Ryan (UK Male)", value: "en-GB-RyanNeural" },
  { name: "Natasha (AU Female)", value: "en-AU-NatashaNeural" },
  { name: "Nanami (JP Female)", value: "ja-JP-NanamiNeural" },
  { name: "Ahmet (TR Male)", value: "tr-TR-AhmetNeural" },
] as const;

const guildVoices = new Map<string, string>();

export function getGuildVoice(guildId?: string): string {
  if (guildId && guildVoices.has(guildId)) {
    return guildVoices.get(guildId)!;
  }
  return process.env.TTS_VOICE || DEFAULT_VOICE;
}

export function setGuildVoice(guildId: string, voice: string): void {
  guildVoices.set(guildId, voice);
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

  const voice = getGuildVoice(guildId);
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
