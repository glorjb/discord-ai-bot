import type {
  AvailableAiModels,
  BotLogEvent,
  BotStatus,
  GuildDetail,
  GuildSummary,
  LeaderboardEntry,
  MemoryEntry,
  TtsVoiceOption,
  VoiceUtteranceEvent,
} from "./types";

export const INITIAL_DEMO_LEADERBOARD: LeaderboardEntry[] = [
  {
    userId: "675994735793537025",
    displayName: "Arda",
    voiceSeconds: 18420,
    songsPlayed: 34,
    messagesSent: 128,
  },
  {
    userId: "1495913226750132224",
    displayName: "Kaan",
    voiceSeconds: 11280,
    songsPlayed: 19,
    messagesSent: 84,
  },
  {
    userId: "998877665544332211",
    displayName: "Ece",
    voiceSeconds: 6540,
    songsPlayed: 12,
    messagesSent: 61,
  },
];

export const DEMO_AVAILABLE_MODELS: AvailableAiModels = {
  gemini: [
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.0-flash",
  ],
  groq: [
    "openai/gpt-oss-120b",
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "qwen/qwen3-32b",
  ],
  groqVoice: [
    "openai/gpt-oss-20b",
    "llama-3.1-8b-instant",
    "llama-3.3-70b-versatile",
  ],
};

export const INITIAL_DEMO_MEMORIES: MemoryEntry[] = [
  {
    id: 1,
    fact: "Sunucunun ana geliştiricisi Arda'dır; teknik sorulara kısa ve net yanıt ver.",
    addedBy: "arda",
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 18).toISOString(),
  },
  {
    id: 2,
    fact: "Haftalık oyun akşamları Cuma 22:00'de Voice Lab kanalında başlar.",
    addedBy: "arda",
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
  },
];

export const DEMO_VOICES: TtsVoiceOption[] = [
  { name: "Andrew (US Male)", value: "en-US-AndrewNeural" },
  { name: "Aria (US Female)", value: "en-US-AriaNeural" },
  { name: "Guy (US Male)", value: "en-US-GuyNeural" },
  { name: "Sonia (UK Female)", value: "en-GB-SoniaNeural" },
  { name: "Ryan (UK Male)", value: "en-GB-RyanNeural" },
  { name: "Natasha (AU Female)", value: "en-AU-NatashaNeural" },
  { name: "Nanami (JP Female)", value: "ja-JP-NanamiNeural" },
  { name: "Ahmet (TR Male)", value: "tr-TR-AhmetNeural" },
];

export const INITIAL_DEMO_STATUS: BotStatus = {
  online: true,
  tag: "Jarvis#4096",
  avatarUrl: null,
  uptimeMs: 1000 * 60 * 60 * 14 + 1000 * 60 * 37 + 1000 * 18,
  pingMs: 34,
  llmProvider: "gemini",
  imageProvider: "pollinations",
  defaultTtsVoice: "tr-TR-AhmetNeural",
  models: {
    geminiModel: "gemini-3.8-flash",
    groqModel: "openai/gpt-oss-120b",
    groqVoiceModel: "openai/gpt-oss-20b",
  },
  availableModels: DEMO_AVAILABLE_MODELS,
  guildCount: 2,
};

export const INITIAL_DEMO_GUILDS: GuildSummary[] = [
  {
    id: "110022003300440055",
    name: "Arda's Dev Lounge",
    iconUrl: null,
    memberCount: 42,
    voiceConnected: true,
    voiceChannelId: "220033004400550002",
    voiceChannelName: "Voice Lab",
    nowPlaying: {
      title: "Lofi Hip Hop Radio — Beats to Code & Relax To",
      url: "https://www.youtube.com/watch?v=jfKfPfyJRdk",
      duration: "03:42",
      thumbnail: "https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg",
      requestedBy: "arda",
    },
  },
  {
    id: "990088007700660055",
    name: "Jarvis Testing Lab",
    iconUrl: null,
    memberCount: 8,
    voiceConnected: false,
    voiceChannelId: null,
    voiceChannelName: null,
    nowPlaying: null,
  },
];

export const INITIAL_DEMO_GUILD_DETAILS: Record<string, GuildDetail> = {
  "110022003300440055": {
    id: "110022003300440055",
    name: "Arda's Dev Lounge",
    iconUrl: null,
    memberCount: 42,
    channels: [
      {
        id: "220033004400550001",
        name: "bot-test",
        type: "text",
        persona:
          "Kısa, teknik ve net cevaplar ver. Gereksiz uzun açıklamalardan kaçın.",
      },
      {
        id: "220033004400550011",
        name: "general",
        type: "text",
        persona: null,
      },
      {
        id: "220033004400550012",
        name: "music-requests",
        type: "text",
        persona: "Speak like a chill late-night FM radio host.",
      },
      { id: "220033004400550002", name: "Voice Lab", type: "voice" },
      { id: "220033004400550003", name: "Gaming Room", type: "voice" },
      { id: "220033004400550004", name: "AFK Studio", type: "voice" },
    ],
    voiceMembers: [
      {
        id: "675994735793537025",
        name: "Arda",
        channelId: "220033004400550002",
        mute: false,
        deaf: false,
      },
      {
        id: "1495913226750132224",
        name: "Kaan",
        channelId: "220033004400550002",
        mute: true,
        deaf: false,
      },
    ],
    voice: {
      connected: true,
      channelId: "220033004400550002",
      speaking: false,
    },
    ttsVoice: "tr-TR-AhmetNeural",
    availableVoices: DEMO_VOICES,
    wakeWord: "OK JARVIS",
    volume: 35,
    greetings: true,
    music: {
      current: {
        title: "Lofi Hip Hop Radio — Beats to Code & Relax To",
        url: "https://www.youtube.com/watch?v=jfKfPfyJRdk",
        duration: "03:42",
        thumbnail: "https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg",
        requestedBy: "arda",
      },
      queue: [
        {
          title: "Daft Punk — Veridis Quo (Official Audio)",
          url: "https://www.youtube.com/watch?v=TCd6PfxOy0Y",
          duration: "05:45",
          thumbnail: "https://i.ytimg.com/vi/TCd6PfxOy0Y/hqdefault.jpg",
          requestedBy: "arda",
        },
        {
          title: "HOME — Resonance",
          url: "https://www.youtube.com/watch?v=8GW6sLrK40k",
          duration: "03:32",
          thumbnail: "https://i.ytimg.com/vi/8GW6sLrK40k/hqdefault.jpg",
          requestedBy: "Dashboard Admin",
        },
      ],
      paused: false,
    },
  },
  "990088007700660055": {
    id: "990088007700660055",
    name: "Jarvis Testing Lab",
    iconUrl: null,
    memberCount: 8,
    channels: [
      { id: "990088007700660001", name: "sandbox", type: "text", persona: null },
      { id: "990088007700660002", name: "Voice Test", type: "voice" },
    ],
    voice: {
      connected: false,
      channelId: null,
      speaking: false,
    },
    ttsVoice: "en-US-AndrewNeural",
    availableVoices: DEMO_VOICES,
    wakeWord: "OK JARVIS",
    volume: 35,
    greetings: false,
    music: {
      current: null,
      queue: [],
      paused: false,
    },
  },
};

export const INITIAL_DEMO_UTTERANCES: VoiceUtteranceEvent[] = [
  {
    id: "utt-demo-1",
    timestamp: new Date(Date.now() - 1000 * 60 * 4).toISOString(),
    username: "arda",
    transcript: "OK Jarvis, bugünkü hava durumunu kısaca özetler misin?",
    reply:
      "Tabii, şu an canlı hava servisine bağlı değilim ama istersen şehir adını söyleyip genel bilgi verebilirim.",
    sttMs: 178,
    llmMs: 412,
    ttsMs: 245,
    totalMs: 835,
  },
  {
    id: "utt-demo-2",
    timestamp: new Date(Date.now() - 1000 * 60 * 1).toISOString(),
    username: "arda",
    transcript: "OK Jarvis, DAVE E2EE ses bağlantısı aktif mi?",
    reply:
      "Evet, DAVE uçtan uca şifreleme şu an Voice Lab kanalında aktif ve ses akışı sorunsuz çalışıyor.",
    sttMs: 162,
    llmMs: 368,
    ttsMs: 219,
    totalMs: 749,
  },
];

export const INITIAL_DEMO_LOGS: BotLogEvent[] = [
  {
    id: "log-demo-1",
    timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    level: "info",
    source: "Bot",
    message:
      "[Bot] Registered slash commands: /join, /leave, /stop, /play, /skip, /queue, /pause, /resume, /reset, /imagine, /persona, /summarize, /wakeword, /voice, /status",
  },
  {
    id: "log-demo-2",
    timestamp: new Date(Date.now() - 1000 * 60 * 11).toISOString(),
    level: "info",
    source: "DashboardAPI",
    message: "[DashboardAPI] Listening on http://127.0.0.1:3001/api",
  },
  {
    id: "log-demo-3",
    timestamp: new Date(Date.now() - 1000 * 60 * 6).toISOString(),
    level: "info",
    source: "Music",
    message:
      "[Music] Playing in 110022003300440055: Lofi Hip Hop Radio — Beats to Code & Relax To",
  },
  {
    id: "log-demo-4",
    timestamp: new Date(Date.now() - 1000 * 60 * 1).toISOString(),
    level: "info",
    source: "AI",
    message:
      '[AI] STT (162ms) arda: "OK Jarvis, DAVE E2EE ses bağlantısı aktif mi?"',
  },
  {
    id: "log-demo-5",
    timestamp: new Date(Date.now() - 1000 * 59).toISOString(),
    level: "info",
    source: "AI",
    message: "[AI] TTS (219ms, 28416 bytes) | Total: 749ms",
  },
];
