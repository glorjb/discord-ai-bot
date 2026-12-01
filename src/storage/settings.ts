import fs from "node:fs";
import path from "node:path";

export interface GuildSettings {
  wakeWord?: string | null;
  ttsVoice?: string;
  sttLanguage?: string | null;
  volume?: number;
  greetings?: boolean;
}

interface SettingsStore {
  guilds: Record<string, GuildSettings>;
  channelPersonas: Record<string, string>;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

let store: SettingsStore | null = null;

function loadStore(): SettingsStore {
  if (store) return store;
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = fs.readFileSync(SETTINGS_FILE, "utf-8");
      const parsed = JSON.parse(raw) as Partial<SettingsStore>;
      store = {
        guilds: parsed.guilds && typeof parsed.guilds === "object" ? parsed.guilds : {},
        channelPersonas:
          parsed.channelPersonas && typeof parsed.channelPersonas === "object"
            ? parsed.channelPersonas
            : {},
      };
      return store;
    }
  } catch (err) {
    console.error("[Settings] Failed to load data/settings.json:", err);
  }
  store = { guilds: {}, channelPersonas: {} };
  return store;
}

function saveStore(): void {
  if (!store) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.error("[Settings] Failed to save data/settings.json:", err);
  }
}

export function getSavedGuildSettings(guildId: string): GuildSettings {
  return loadStore().guilds[guildId] ?? {};
}

export function updateSavedGuildSettings(
  guildId: string,
  patch: Partial<GuildSettings>
): void {
  const s = loadStore();
  s.guilds[guildId] = { ...(s.guilds[guildId] ?? {}), ...patch };
  saveStore();
}

export function getSavedChannelPersona(channelId: string): string | null {
  return loadStore().channelPersonas[channelId] ?? null;
}

export function setSavedChannelPersona(
  channelId: string,
  persona: string | null
): void {
  const s = loadStore();
  if (!persona || !persona.trim()) {
    delete s.channelPersonas[channelId];
  } else {
    s.channelPersonas[channelId] = persona.trim();
  }
  saveStore();
}
