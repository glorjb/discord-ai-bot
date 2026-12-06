export interface VoiceUtterance {
  guildId: string;
  channelId: string;
  userId: string;
  username: string;
  pcm16kMono: Buffer;
  wavBuffer: Buffer;
  durationMs: number;
  duringBotSpeech?: boolean;
}

export type SpeechHandler = (utterance: VoiceUtterance) => Promise<Buffer | null>;
