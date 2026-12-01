export type Locale = "tr" | "en";

export interface AdminUser {
  id: string;
  username: string;
  globalName?: string | null;
  avatarUrl: string | null;
  demo?: boolean;
}

export interface Track {
  title: string;
  url: string;
  duration: string;
  thumbnail?: string;
  requestedBy: string;
  isDirectAudio?: boolean;
}

export interface TtsVoiceOption {
  name: string;
  value: string;
}

export interface AiModelConfig {
  geminiModel: string;
  groqModel: string;
  groqVoiceModel: string;
}

export interface AvailableAiModels {
  gemini: readonly string[];
  groq: readonly string[];
  groqVoice: readonly string[];
}

export interface MemoryEntry {
  id: number;
  fact: string;
  addedBy: string;
  createdAt: string;
}

export interface BotStatus {
  online: boolean;
  tag: string;
  avatarUrl: string | null;
  uptimeMs: number;
  pingMs: number;
  llmProvider: "gemini" | "groq" | string;
  imageProvider: "pollinations" | "gemini" | string;
  defaultTtsVoice?: string;
  models?: AiModelConfig;
  availableModels?: AvailableAiModels;
  guildCount: number;
}

export interface GuildSummary {
  id: string;
  name: string;
  iconUrl: string | null;
  memberCount?: number;
  voiceConnected: boolean;
  voiceChannelId: string | null;
  voiceChannelName: string | null;
  nowPlaying: Track | null;
}

export interface GuildChannel {
  id: string;
  name: string;
  type: "text" | "voice";
  persona?: string | null;
}

export interface VoiceSessionInfo {
  connected: boolean;
  channelId: string | null;
  speaking: boolean;
}

export interface MusicQueueState {
  current: Track | null;
  queue: Track[];
  paused: boolean;
}

export interface MusicUpdateEvent extends MusicQueueState {
  guildId: string;
}

export interface VoiceMember {
  id: string;
  name: string;
  channelId: string;
  mute: boolean;
  deaf: boolean;
}

export interface LeaderboardEntry {
  userId: string;
  displayName: string;
  voiceSeconds: number;
  songsPlayed: number;
  messagesSent: number;
}

export interface GuildDetail {
  id: string;
  name: string;
  iconUrl: string | null;
  memberCount?: number;
  channels: GuildChannel[];
  voiceMembers?: VoiceMember[];
  voice: VoiceSessionInfo;
  ttsVoice: string;
  availableVoices: TtsVoiceOption[];
  wakeWord: string | null;
  volume?: number;
  greetings?: boolean;
  music: MusicQueueState;
}

export interface BotLogEvent {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
}

export interface VoiceUtteranceEvent {
  id: string;
  timestamp: string;
  username: string;
  transcript: string;
  reply: string;
  sttMs: number;
  llmMs: number;
  ttsMs: number;
  totalMs: number;
}

export type DashboardTab =
  | "overview"
  | "voice"
  | "music"
  | "personas"
  | "logs"
  | "settings";
