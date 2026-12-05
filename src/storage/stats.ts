import fs from "node:fs";
import path from "node:path";
import { Events, type Client } from "discord.js";
import { resolveMemberName } from "../config";

export interface UserStatEntry {
  userId: string;
  voiceSeconds: number;
  songsPlayed: number;
  messagesSent: number;
}

interface StatsStore {
  guilds: Record<string, Record<string, UserStatEntry>>;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const STATS_FILE = path.join(DATA_DIR, "stats.json");

let store: StatsStore | null = null;
// Tracks active VC join timestamps: `${guildId}:${userId}` -> ms
const activeVoiceJoins = new Map<string, number>();

function loadStore(): StatsStore {
  if (store) return store;
  try {
    if (fs.existsSync(STATS_FILE)) {
      const raw = fs.readFileSync(STATS_FILE, "utf-8");
      const parsed = JSON.parse(raw) as Partial<StatsStore>;
      store = {
        guilds: parsed.guilds && typeof parsed.guilds === "object" ? parsed.guilds : {},
      };
      return store;
    }
  } catch (err) {
    console.error("[Stats] Failed to load data/stats.json:", err);
  }
  store = { guilds: {} };
  return store;
}

function saveStore(): void {
  if (!store) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATS_FILE, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.error("[Stats] Failed to save data/stats.json:", err);
  }
}

function getOrCreateUser(guildId: string, userId: string): UserStatEntry {
  const s = loadStore();
  if (!s.guilds[guildId]) s.guilds[guildId] = {};
  if (!s.guilds[guildId][userId]) {
    s.guilds[guildId][userId] = {
      userId,
      voiceSeconds: 0,
      songsPlayed: 0,
      messagesSent: 0,
    };
  }
  return s.guilds[guildId][userId];
}

export function recordSongPlayed(
  guildId: string,
  userId: string,
  count = 1
): void {
  const entry = getOrCreateUser(guildId, userId);
  entry.songsPlayed += count;
  saveStore();
}

export function recordMessageSent(guildId: string, userId: string): void {
  const entry = getOrCreateUser(guildId, userId);
  entry.messagesSent += 1;
  saveStore();
}

function flushVoiceSession(guildId: string, userId: string): void {
  const key = `${guildId}:${userId}`;
  const joinedAt = activeVoiceJoins.get(key);
  if (!joinedAt) return;
  activeVoiceJoins.delete(key);

  const elapsedSec = Math.max(0, Math.floor((Date.now() - joinedAt) / 1000));
  if (elapsedSec > 0) {
    const entry = getOrCreateUser(guildId, userId);
    entry.voiceSeconds += elapsedSec;
    saveStore();
  }
}

export function getGuildLeaderboard(
  guildId: string
): Array<UserStatEntry & { displayName: string }> {
  const s = loadStore();
  const guildMap = s.guilds[guildId] ?? {};
  const now = Date.now();

  // Merge persisted stats with currently active VC sessions
  const combined = new Map<string, UserStatEntry>();
  for (const [uid, entry] of Object.entries(guildMap)) {
    combined.set(uid, { ...entry });
  }

  for (const [key, joinedAt] of activeVoiceJoins.entries()) {
    if (!key.startsWith(`${guildId}:`)) continue;
    const uid = key.slice(guildId.length + 1);
    const liveSec = Math.max(0, Math.floor((now - joinedAt) / 1000));
    const existing = combined.get(uid) ?? {
      userId: uid,
      voiceSeconds: 0,
      songsPlayed: 0,
      messagesSent: 0,
    };
    existing.voiceSeconds += liveSec;
    combined.set(uid, existing);
  }

  return [...combined.values()]
    .map((entry) => ({
      ...entry,
      displayName: resolveMemberName(entry.userId, entry.userId),
    }))
    .sort(
      (a, b) =>
        b.voiceSeconds - a.voiceSeconds || b.songsPlayed - a.songsPlayed
    );
}

export function formatDurationCompact(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatStatsForPrompt(guildId?: string): string {
  if (!guildId) return "";
  const board = getGuildLeaderboard(guildId);
  if (board.length === 0) return "";
  const lines = board
    .slice(0, 15)
    .map(
      (u, idx) =>
        `${idx + 1}. ${u.displayName}: VC=${formatDurationCompact(u.voiceSeconds)}, songs=${u.songsPlayed}, messages=${u.messagesSent}`
    )
    .join("\n");
  return `\n\n<live_server_stats>\n${lines}\n</live_server_stats>`;
}

export function flushAllActiveVoiceSessions(): void {
  for (const key of [...activeVoiceJoins.keys()]) {
    const sep = key.indexOf(":");
    if (sep === -1) continue;
    flushVoiceSession(key.slice(0, sep), key.slice(sep + 1));
  }
}

export function registerStatsTracker(client: Client): void {
  // Seed already-connected VC members via guild.voiceStates.cache (works without GuildMembers intent)
  client.once(Events.ClientReady, () => {
    const now = Date.now();
    for (const guild of client.guilds.cache.values()) {
      for (const vs of guild.voiceStates.cache.values()) {
        if (!vs.channelId) continue;
        if (vs.id === client.user?.id || vs.member?.user.bot) continue;
        activeVoiceJoins.set(`${guild.id}:${vs.id}`, now);
      }
    }
  });

  // Flush active VC time to disk on graceful shutdown / pm2 restart
  const onShutdown = () => {
    flushAllActiveVoiceSessions();
  };
  process.once("SIGINT", onShutdown);
  process.once("SIGTERM", onShutdown);

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const member = newState.member ?? oldState.member;
    if (!member || member.user.bot) return;

    const guildId = newState.guild.id;
    const key = `${guildId}:${member.id}`;

    if (!oldState.channelId && newState.channelId) {
      // Joined a VC
      activeVoiceJoins.set(key, Date.now());
    } else if (oldState.channelId && !newState.channelId) {
      // Left VC
      flushVoiceSession(guildId, member.id);
    } else if (oldState.channelId && newState.channelId && !activeVoiceJoins.has(key)) {
      activeVoiceJoins.set(key, Date.now());
    }
  });
}
