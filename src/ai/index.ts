import type { SpeechHandler, VoiceUtterance } from "../types";
import { generateReply } from "./llm";
import { transcribeAudio } from "./stt";
import { synthesizeSpeech } from "./tts";

export { transcribeAudio } from "./stt";
export { generateReply, clearChannelMemory } from "./llm";
export { synthesizeSpeech } from "./tts";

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

    const llmStart = performance.now();
    const reply = await generateReply(
      utterance.channelId,
      utterance.username,
      transcript
    );
    const llmMs = Math.round(performance.now() - llmStart);

    if (!reply) {
      console.log(`[AI] LLM returned empty reply (${llmMs}ms)`);
      return null;
    }

    console.log(`[AI] LLM (${llmMs}ms): "${reply}"`);

    const ttsStart = performance.now();
    const audioBuffer = await synthesizeSpeech(reply);
    const ttsMs = Math.round(performance.now() - ttsStart);
    const totalMs = Math.round(performance.now() - totalStart);

    console.log(
      `[AI] TTS (${ttsMs}ms, ${audioBuffer.length} bytes) | Total: ${totalMs}ms`
    );

    return audioBuffer.length > 0 ? audioBuffer : null;
  } catch (err) {
    const totalMs = Math.round(performance.now() - totalStart);
    console.error(`[AI] Voice pipeline failed after ${totalMs}ms:`, err);
    return null;
  }
};
