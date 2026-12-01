export interface VoiceUtterance {
  guildId: string;
  channelId: string;
  userId: string;
  username: string;
  wavBuffer: Buffer;
  durationMs: number;
}

export type SpeechHandler = (utterance: VoiceUtterance) => Promise<Buffer | null>;
