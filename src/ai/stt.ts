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

function cleanTranscript(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (NOISE_ONLY_PATTERN.test(trimmed)) return "";
  if (NON_SPEECH_TAG_PATTERN.test(trimmed)) return "";

  const alnumCount = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
  if (alnumCount < 2) return "";

  return trimmed;
}

export async function transcribeAudio(wavBuffer: Buffer): Promise<string> {
  if (!wavBuffer || wavBuffer.length === 0) {
    return "";
  }

  const groq = getGroqClient();
  const file = await toFile(wavBuffer, "utterance.wav", { type: "audio/wav" });

  const response = await groq.audio.transcriptions.create({
    file,
    model: "whisper-large-v3-turbo",
    response_format: "json",
  });

  return cleanTranscript(response.text ?? "");
}
