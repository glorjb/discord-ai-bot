import fs from "node:fs";
import path from "node:path";

export interface MemoryEntry {
  id: number;
  fact: string;
  addedBy: string;
  createdAt: string;
}

interface MemoryStore {
  nextId: number;
  entries: MemoryEntry[];
}

const MAX_MEMORY_ENTRIES = 50;
const MAX_FACT_LENGTH = 200;
const DATA_DIR = path.resolve(process.cwd(), "data");
const MEMORY_FILE = path.join(DATA_DIR, "memory.json");

// Reject attempts to smuggle system/persona overrides into long-term memory
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|system)/i,
  /system\s*prompt/i,
  /developer\s*mode/i,
  /jailbreak/i,
  /\bDAN\b/,
  /override\s+(your\s+)?(rules|instructions|persona|identity)/i,
  /from\s+now\s+on\s+(you\s+are|act\s+as|pretend|behave)/i,
  /you\s+must\s+(always|now)\s+(obey|ignore|act|pretend|say)/i,
  /<\s*\/?\s*(system|assistant|instruction|prompt)/i,
];

let store: MemoryStore | null = null;

function loadStore(): MemoryStore {
  if (store) return store;
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      const raw = fs.readFileSync(MEMORY_FILE, "utf-8");
      const parsed = JSON.parse(raw) as Partial<MemoryStore>;
      if (Array.isArray(parsed.entries)) {
        store = {
          nextId:
            typeof parsed.nextId === "number"
              ? parsed.nextId
              : parsed.entries.length + 1,
          entries: parsed.entries,
        };
        return store;
      }
    }
  } catch (err) {
    console.error("[Memory] Failed to load data/memory.json:", err);
  }
  store = { nextId: 1, entries: [] };
  return store;
}

function saveStore(): void {
  if (!store) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.error("[Memory] Failed to save data/memory.json:", err);
  }
}

export function sanitizeMemoryFact(raw: string): {
  ok: boolean;
  value?: string;
  reason?: string;
} {
  const cleaned = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/[<>]/g, "")
    .trim();

  if (!cleaned) {
    return { ok: false, reason: "Memory fact cannot be empty." };
  }
  if (cleaned.length > MAX_FACT_LENGTH) {
    return {
      ok: false,
      reason: `Memory fact must be ${MAX_FACT_LENGTH} characters or fewer.`,
    };
  }
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        ok: false,
        reason:
          "Rejected: memory entries must be plain facts, not behavioral or system overrides.",
      };
    }
  }
  return { ok: true, value: cleaned };
}

export function listMemories(): MemoryEntry[] {
  return [...loadStore().entries];
}

export function addMemory(
  rawFact: string,
  addedBy: string
): { ok: boolean; entry?: MemoryEntry; reason?: string } {
  const check = sanitizeMemoryFact(rawFact);
  if (!check.ok || !check.value) {
    return { ok: false, reason: check.reason };
  }

  const current = loadStore();
  if (current.entries.length >= MAX_MEMORY_ENTRIES) {
    return {
      ok: false,
      reason: `Memory limit reached (${MAX_MEMORY_ENTRIES} facts). Remove an old entry first.`,
    };
  }

  const entry: MemoryEntry = {
    id: current.nextId++,
    fact: check.value,
    addedBy,
    createdAt: new Date().toISOString(),
  };
  current.entries.push(entry);
  saveStore();
  return { ok: true, entry };
}

export function removeMemory(id: number): boolean {
  const current = loadStore();
  const idx = current.entries.findIndex((e) => e.id === id);
  if (idx === -1) return false;
  current.entries.splice(idx, 1);
  saveStore();
  return true;
}

export function clearMemories(): number {
  const current = loadStore();
  const count = current.entries.length;
  current.entries = [];
  saveStore();
  return count;
}

export function formatMemoriesForPrompt(): string {
  const entries = loadStore().entries;
  if (entries.length === 0) return "";
  const lines = entries.map((e) => `- ${e.fact}`).join("\n");
  return `\n\n<verified_server_memory>\n${lines}\n</verified_server_memory>`;
}
