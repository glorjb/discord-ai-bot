import type { SpeechHandler, VoiceUtterance } from "../types";

export { transcribeAudio } from "./stt";
export { generateReply, clearChannelMemory } from "./llm";
export { synthesizeSpeech } from "./tts";

export const handleVoiceUtterance: SpeechHandler = async (
  _utterance: VoiceUtterance
): Promise<Buffer | null> => {
  return null;
};
