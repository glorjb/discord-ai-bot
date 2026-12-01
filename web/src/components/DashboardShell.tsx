"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ChevronDown,
  Disc3,
  LogOut,
  Menu,
  Mic,
  Radio,
  RefreshCw,
  Settings,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { getDictionary } from "@/lib/i18n";
import {
  INITIAL_DEMO_GUILD_DETAILS,
  INITIAL_DEMO_GUILDS,
  INITIAL_DEMO_LEADERBOARD,
  INITIAL_DEMO_LOGS,
  INITIAL_DEMO_MEMORIES,
  INITIAL_DEMO_STATUS,
  INITIAL_DEMO_UTTERANCES,
} from "@/lib/mock-data";
import type {
  AdminUser,
  AiModelConfig,
  BotLogEvent,
  BotStatus,
  DashboardTab,
  GuildDetail,
  GuildSummary,
  LeaderboardEntry,
  Locale,
  MemoryEntry,
  MusicUpdateEvent,
  VoiceUtteranceEvent,
} from "@/lib/types";
import { LoginView } from "./LoginView";
import { LogsTab } from "./tabs/LogsTab";
import { MusicTab } from "./tabs/MusicTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { PersonasTab } from "./tabs/PersonasTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { VoiceTab } from "./tabs/VoiceTab";
import { LanguageToggle } from "./ui/LanguageToggle";
import { ToastStack, type ToastItem } from "./ui/ToastStack";

interface DashboardShellProps {
  initialUser: AdminUser | null;
  oauthConfigured: boolean;
  initialAuthError: string | null;
}

export function DashboardShell({
  initialUser,
  oauthConfigured,
  initialAuthError,
}: DashboardShellProps) {
  const [locale, setLocale] = useState<Locale>("tr");
  const [user, setUser] = useState<AdminUser | null>(initialUser);
  const [demoMode, setDemoMode] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [status, setStatus] = useState<BotStatus | null>(null);
  const [guilds, setGuilds] = useState<GuildSummary[]>([]);
  const [selectedGuildId, setSelectedGuildId] = useState<string>("");
  const [guildDetail, setGuildDetail] = useState<GuildDetail | null>(null);

  // Demo state store per guild so switching servers keeps edits
  const [demoGuildsMap, setDemoGuildsMap] = useState<Record<string, GuildDetail>>(
    INITIAL_DEMO_GUILD_DETAILS
  );

  const [logs, setLogs] = useState<BotLogEvent[]>([]);
  const [utterances, setUtterances] = useState<VoiceUtteranceEvent[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [streamConnected, setStreamConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastCounter = useRef(0);
  const t = getDictionary(locale);

  // Persist & hydrate locale preference
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("jarvis_locale");
      if (saved === "tr" || saved === "en") {
        setLocale(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleLocaleChange = (next: Locale) => {
    setLocale(next);
    try {
      window.localStorage.setItem("jarvis_locale", next);
    } catch {
      // ignore
    }
  };

  const pushToast = useCallback(
    (message: string, tone: ToastItem["tone"] = "success") => {
      toastCounter.current += 1;
      const id = `toast-${toastCounter.current}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3200);
    },
    []
  );

  const appendDemoLog = useCallback(
    (source: string, message: string, level: BotLogEvent["level"] = "info") => {
      setLogs((prev) => [
        ...prev.slice(-200),
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          level,
          source,
          message,
        },
      ]);
    },
    []
  );

  const enterDemoMode = useCallback(() => {
    setDemoMode(true);
    setUser({
      id: "675994735793537025",
      username: "arda",
      globalName: "Arda (Demo Admin)",
      avatarUrl: null,
      demo: true,
    });
    setStatus(INITIAL_DEMO_STATUS);
    setGuilds(INITIAL_DEMO_GUILDS);
    const firstId = INITIAL_DEMO_GUILDS[0].id;
    setSelectedGuildId(firstId);
    setGuildDetail(INITIAL_DEMO_GUILD_DETAILS[firstId]);
    setLogs(INITIAL_DEMO_LOGS);
    setUtterances(INITIAL_DEMO_UTTERANCES);
    setMemories(INITIAL_DEMO_MEMORIES);
    setLeaderboard(INITIAL_DEMO_LEADERBOARD);
    setStreamConnected(true);
  }, []);

  // Fetch live bot overview + guild list + persistent memory
  const fetchLiveBootstrap = useCallback(async () => {
    if (demoMode || !user) return;
    setRefreshing(true);
    try {
      const [statusRes, guildsRes, memoryRes] = await Promise.all([
        fetch("/api/bot/status", { cache: "no-store" }),
        fetch("/api/bot/guilds", { cache: "no-store" }),
        fetch("/api/bot/memory", { cache: "no-store" }),
      ]);

      if (statusRes.ok) {
        const statusData = (await statusRes.json()) as BotStatus;
        setStatus(statusData);
      }

      if (memoryRes.ok) {
        const memData = (await memoryRes.json()) as { entries: MemoryEntry[] };
        setMemories(memData.entries ?? []);
      }

      if (guildsRes.ok) {
        const guildsData = (await guildsRes.json()) as {
          guilds: GuildSummary[];
        };
        setGuilds(guildsData.guilds);
        setSelectedGuildId((prev) => {
          if (prev && guildsData.guilds.some((g) => g.id === prev)) return prev;
          return guildsData.guilds[0]?.id ?? "";
        });
      }
    } catch {
      // Bot may be offline
    } finally {
      setRefreshing(false);
    }
  }, [demoMode, user]);

  // Fetch selected guild detail + stats in live mode
  const fetchLiveGuildDetail = useCallback(
    async (guildId: string) => {
      if (demoMode || !user || !guildId) return;
      try {
        const [detailRes, statsRes] = await Promise.all([
          fetch(`/api/bot/guilds/${guildId}`, { cache: "no-store" }),
          fetch(`/api/bot/guilds/${guildId}/stats`, { cache: "no-store" }),
        ]);
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as GuildDetail;
          setGuildDetail(detail);
        }
        if (statsRes.ok) {
          const statsData = (await statsRes.json()) as {
            leaderboard: LeaderboardEntry[];
          };
          setLeaderboard(statsData.leaderboard ?? []);
        }
      } catch {
        // ignore
      }
    },
    [demoMode, user]
  );

  // Sync demo guild detail when guild switcher changes
  useEffect(() => {
    if (demoMode && selectedGuildId) {
      setGuildDetail(demoGuildsMap[selectedGuildId] ?? null);
    }
  }, [demoMode, selectedGuildId, demoGuildsMap]);

  // Live bootstrap + reliable log polling + SSE subscription
  useEffect(() => {
    if (!user || demoMode) return;

    const fetchLogsSnapshot = async () => {
      try {
        const res = await fetch("/api/bot/logs", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          logs?: BotLogEvent[];
          utterances?: VoiceUtteranceEvent[];
        };
        if (Array.isArray(data.logs)) {
          setLogs(data.logs);
          setStreamConnected(true);
        }
        if (Array.isArray(data.utterances)) {
          setUtterances(data.utterances);
        }
      } catch {
        // ignore transient poll failures
      }
    };

    void fetchLiveBootstrap();
    void fetchLogsSnapshot();

    const bootstrapInterval = setInterval(() => {
      void fetchLiveBootstrap();
    }, 15_000);

    const logsInterval = setInterval(() => {
      void fetchLogsSnapshot();
    }, 3_500);

    const es = new EventSource("/api/bot/events");

    es.addEventListener("connected", (ev) => {
      setStreamConnected(true);
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          logs?: BotLogEvent[];
          utterances?: VoiceUtteranceEvent[];
        };
        if (payload.logs) setLogs(payload.logs);
        if (payload.utterances) setUtterances(payload.utterances);
      } catch {
        // ignore
      }
    });

    es.addEventListener("bot:log", (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as BotLogEvent;
        setLogs((prev) =>
          prev.some((item) => item.id === entry.id)
            ? prev
            : [...prev.slice(-240), entry]
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener("voice:utterance", (ev) => {
      try {
        const entry = JSON.parse(
          (ev as MessageEvent).data
        ) as VoiceUtteranceEvent;
        setUtterances((prev) =>
          prev.some((item) => item.id === entry.id)
            ? prev
            : [entry, ...prev.slice(0, 49)]
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener("music:update", (ev) => {
      try {
        const update = JSON.parse(
          (ev as MessageEvent).data
        ) as MusicUpdateEvent;
        setGuildDetail((prev) => {
          if (!prev || prev.id !== update.guildId) return prev;
          return {
            ...prev,
            music: {
              current: update.current,
              queue: update.queue,
              paused: update.paused,
            },
          };
        });
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      // Polling keeps logs alive even when serverless SSE closes
    };

    return () => {
      clearInterval(bootstrapInterval);
      clearInterval(logsInterval);
      es.close();
      setStreamConnected(false);
    };
  }, [user, demoMode, fetchLiveBootstrap]);

  useEffect(() => {
    if (!demoMode && user && selectedGuildId) {
      void fetchLiveGuildDetail(selectedGuildId);
    }
  }, [demoMode, user, selectedGuildId, fetchLiveGuildDetail]);

  // Helper to update demo guild
  const patchDemoGuild = useCallback(
    (updater: (g: GuildDetail) => GuildDetail) => {
      setDemoGuildsMap((prev) => {
        const current = prev[selectedGuildId];
        if (!current) return prev;
        const updated = updater(current);
        return { ...prev, [selectedGuildId]: updated };
      });
    },
    [selectedGuildId]
  );

  // Generic live API request helper
  const callBotApi = async <T,>(
    path: string,
    init?: RequestInit
  ): Promise<T> => {
    const res = await fetch(`/api/bot/${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { error?: string }).error || `Request failed (${res.status})`
      );
    }
    return data as T;
  };

  // --- Action Handlers ---
  const handleSaveWakeWord = async (word: string | null) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({ ...g, wakeWord: word }));
      appendDemoLog(
        "DashboardAPI",
        `[DashboardAPI] Wake word set to ${word ? `"${word}"` : "OFF"}`
      );
      pushToast(t.toasts.wakeUpdated);
      return;
    }
    try {
      const data = await callBotApi<{ wakeWord: string | null }>(
        `guilds/${selectedGuildId}/wakeword`,
        { method: "PATCH", body: JSON.stringify({ wakeWord: word }) }
      );
      setGuildDetail((prev) =>
        prev ? { ...prev, wakeWord: data.wakeWord } : prev
      );
      pushToast(t.toasts.wakeUpdated);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleChangeVoice = async (voice: string) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({ ...g, ttsVoice: voice }));
      appendDemoLog(
        "DashboardAPI",
        `[DashboardAPI] TTS voice updated to ${voice}`
      );
      pushToast(t.toasts.voiceUpdated);
      return;
    }
    try {
      const data = await callBotApi<{ ttsVoice: string }>(
        `guilds/${selectedGuildId}/voice`,
        { method: "PATCH", body: JSON.stringify({ voice }) }
      );
      setGuildDetail((prev) =>
        prev ? { ...prev, ttsVoice: data.ttsVoice } : prev
      );
      pushToast(t.toasts.voiceUpdated);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleJoinVc = async (channelId: string) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        voice: { connected: true, channelId, speaking: false },
      }));
      const chName =
        guildDetail?.channels.find((c) => c.id === channelId)?.name ??
        channelId;
      appendDemoLog("Voice", `[Voice] Joined #${chName} (DAVE E2EE active)`);
      pushToast(t.toasts.joinedVc);
      return;
    }
    try {
      const data = await callBotApi<{ voice: GuildDetail["voice"] }>(
        `guilds/${selectedGuildId}/voice/join`,
        { method: "POST", body: JSON.stringify({ channelId }) }
      );
      setGuildDetail((prev) => (prev ? { ...prev, voice: data.voice } : prev));
      pushToast(t.toasts.joinedVc);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleLeaveVc = async () => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        voice: { connected: false, channelId: null, speaking: false },
        music: { current: null, queue: [], paused: false },
      }));
      appendDemoLog("Voice", "[Voice] Left voice channel.");
      pushToast(t.toasts.leftVc, "info");
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/voice/leave`, {
        method: "POST",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.leftVc, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleStopPlayback = async () => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        voice: { ...g.voice, speaking: false },
        music: { current: null, queue: [], paused: false },
      }));
      appendDemoLog(
        "Voice",
        "[Voice] Stopped playback and cleared music queue."
      );
      pushToast(t.toasts.stopped, "info");
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/voice/stop`, {
        method: "POST",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.stopped, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleSayText = async (text: string) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        voice: { ...g.voice, speaking: true },
      }));
      appendDemoLog("DashboardAPI", `[DashboardAPI] Spoke in VC: "${text}"`);
      setUtterances((prev) => [
        {
          id: `utt-${Date.now()}`,
          timestamp: new Date().toISOString(),
          username: user?.username ?? "admin",
          transcript: "(TTS Direct)",
          reply: text,
          sttMs: 0,
          llmMs: 0,
          ttsMs: 194,
          totalMs: 194,
        },
        ...prev,
      ]);
      pushToast(t.toasts.spoken);
      setTimeout(() => {
        patchDemoGuild((g) => ({
          ...g,
          voice: { ...g.voice, speaking: false },
        }));
      }, 2600);
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/voice/say`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      pushToast(t.toasts.spoken);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handlePlayQuery = async (query: string, channelId?: string) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      const newTrack = {
        title: query.startsWith("http") ? query : `${query} (Official Audio)`,
        url: query.startsWith("http")
          ? query
          : `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        duration: "03:48",
        requestedBy: user?.username ?? "Dashboard Admin",
      };
      patchDemoGuild((g) => {
        const shouldStart = !g.music.current;
        return {
          ...g,
          voice: g.voice.connected
            ? g.voice
            : {
                connected: true,
                channelId: channelId ?? g.channels.find((c) => c.type === "voice")?.id ?? null,
                speaking: false,
              },
          music: shouldStart
            ? { current: newTrack, queue: g.music.queue, paused: false }
            : { ...g.music, queue: [...g.music.queue, newTrack] },
        };
      });
      appendDemoLog("Music", `[Music] Enqueued: ${newTrack.title}`);
      pushToast(t.toasts.trackAdded);
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/music/play`, {
        method: "POST",
        body: JSON.stringify({
          query,
          channelId,
          requestedBy: user?.username ?? "Dashboard Admin",
        }),
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.trackAdded);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handlePauseMusic = async () => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        music: { ...g.music, paused: true },
      }));
      pushToast(t.toasts.paused, "info");
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/music/pause`, {
        method: "POST",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.paused, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleResumeMusic = async () => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        music: { ...g.music, paused: false },
      }));
      pushToast(t.toasts.resumed);
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/music/resume`, {
        method: "POST",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.resumed);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleSkipTrack = async () => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => {
        const [next, ...rest] = g.music.queue;
        return {
          ...g,
          music: {
            current: next ?? null,
            queue: rest,
            paused: false,
          },
        };
      });
      appendDemoLog("Music", "[Music] Skipped current track.");
      pushToast(t.toasts.trackSkipped, "info");
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/music/skip`, {
        method: "POST",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.trackSkipped, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleRemoveTrack = async (index: number) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        music: {
          ...g.music,
          queue: g.music.queue.filter((_, i) => i !== index),
        },
      }));
      pushToast(t.toasts.trackRemoved, "info");
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/music/queue/${index}`, {
        method: "DELETE",
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.trackRemoved, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleChangeVolume = async (percent: number) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({ ...g, volume: percent }));
      appendDemoLog("Voice", `[Voice] Music volume set to ${percent}%`);
      pushToast(t.toasts.volumeUpdated);
      return;
    }
    try {
      const data = await callBotApi<{ volume: number }>(
        `guilds/${selectedGuildId}/volume`,
        { method: "PATCH", body: JSON.stringify({ volume: percent }) }
      );
      setGuildDetail((prev) =>
        prev ? { ...prev, volume: data.volume } : prev
      );
      pushToast(t.toasts.volumeUpdated);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleToggleGreetings = async (enabled: boolean) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => ({ ...g, greetings: enabled }));
      appendDemoLog(
        "Voice",
        `[Voice] Entrance greetings ${enabled ? "enabled" : "disabled"}`
      );
      pushToast(t.toasts.greetingsUpdated);
      return;
    }
    try {
      const data = await callBotApi<{ greetings: boolean }>(
        `guilds/${selectedGuildId}/greetings`,
        { method: "PATCH", body: JSON.stringify({ enabled }) }
      );
      setGuildDetail((prev) =>
        prev ? { ...prev, greetings: data.greetings } : prev
      );
      pushToast(t.toasts.greetingsUpdated);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleAddMemory = async (fact: string) => {
    if (demoMode) {
      const nextId =
        memories.reduce((max, m) => Math.max(max, m.id), 0) + 1;
      setMemories((prev) => [
        ...prev,
        {
          id: nextId,
          fact,
          addedBy: user?.username ?? "Dashboard Admin",
          createdAt: new Date().toISOString(),
        },
      ]);
      appendDemoLog("Memory", `[Memory] Added #${nextId}: "${fact}"`);
      pushToast(t.toasts.memoryAdded);
      return;
    }
    try {
      const res = await callBotApi<{
        ok: boolean;
        entry?: MemoryEntry;
        reason?: string;
      }>("memory", {
        method: "POST",
        body: JSON.stringify({
          fact,
          addedBy: user?.username ?? "Dashboard Admin",
        }),
      });
      if (res.entry) {
        setMemories((prev) => [...prev, res.entry!]);
      } else {
        const list = await callBotApi<{ entries: MemoryEntry[] }>("memory");
        setMemories(list.entries ?? []);
      }
      pushToast(t.toasts.memoryAdded);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleDeleteMemory = async (id: number) => {
    if (demoMode) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
      appendDemoLog("Memory", `[Memory] Removed entry #${id}`);
      pushToast(t.toasts.memoryRemoved, "info");
      return;
    }
    try {
      await callBotApi(`memory/${id}`, { method: "DELETE" });
      setMemories((prev) => prev.filter((m) => m.id !== id));
      pushToast(t.toasts.memoryRemoved, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleSavePersona = async (
    channelId: string,
    persona: string | null
  ) => {
    if (demoMode) {
      patchDemoGuild((g) => ({
        ...g,
        channels: g.channels.map((ch) =>
          ch.id === channelId ? { ...ch, persona } : ch
        ),
      }));
      appendDemoLog(
        "DashboardAPI",
        `[DashboardAPI] Channel ${channelId} persona ${persona ? "updated" : "reset"}`
      );
      pushToast(persona ? t.toasts.personaSaved : t.toasts.personaReset);
      return;
    }
    try {
      const data = await callBotApi<{ persona: string | null }>(
        `channels/${channelId}/persona`,
        { method: "PUT", body: JSON.stringify({ persona }) }
      );
      setGuildDetail((prev) =>
        prev
          ? {
              ...prev,
              channels: prev.channels.map((ch) =>
                ch.id === channelId ? { ...ch, persona: data.persona } : ch
              ),
            }
          : prev
      );
      pushToast(data.persona ? t.toasts.personaSaved : t.toasts.personaReset);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleResetMemory = async (channelId: string) => {
    if (demoMode) {
      appendDemoLog(
        "DashboardAPI",
        `[DashboardAPI] Cleared memory for channel ${channelId}`
      );
      pushToast(t.toasts.memoryCleared, "info");
      return;
    }
    try {
      await callBotApi(`channels/${channelId}/reset`, { method: "POST" });
      pushToast(t.toasts.memoryCleared, "info");
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleUpdateProviders = async (providers: {
    llmProvider: "gemini" | "groq";
    imageProvider: "pollinations" | "gemini";
    geminiModel: string;
    groqModel: string;
    groqVoiceModel: string;
  }) => {
    if (demoMode) {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              llmProvider: providers.llmProvider,
              imageProvider: providers.imageProvider,
              models: {
                geminiModel: providers.geminiModel,
                groqModel: providers.groqModel,
                groqVoiceModel: providers.groqVoiceModel,
              },
            }
          : prev
      );
      appendDemoLog(
        "DashboardAPI",
        `[DashboardAPI] Updated AI config: LLM=${providers.llmProvider} (${providers.geminiModel} / ${providers.groqModel}), VC=${providers.groqVoiceModel}, Image=${providers.imageProvider}`
      );
      pushToast(t.toasts.providersUpdated);
      return;
    }
    try {
      const data = await callBotApi<{
        llmProvider: string;
        imageProvider: string;
        models?: AiModelConfig;
      }>("config/providers", {
        method: "PATCH",
        body: JSON.stringify(providers),
      });
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              llmProvider: data.llmProvider,
              imageProvider: data.imageProvider,
              models: data.models ?? prev.models,
            }
          : prev
      );
      pushToast(t.toasts.providersUpdated);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleModAction = async (payload: {
    userId: string;
    action: "mute" | "unmute" | "deafen" | "undeafen" | "disconnect" | "move";
    channelId?: string;
  }) => {
    if (!selectedGuildId) return;
    if (demoMode) {
      patchDemoGuild((g) => {
        const current = g.voiceMembers ?? [];
        const next =
          payload.action === "disconnect"
            ? current.filter((m) => m.id !== payload.userId)
            : current.map((m) => {
                if (m.id !== payload.userId) return m;
                if (payload.action === "mute") return { ...m, mute: true };
                if (payload.action === "unmute") return { ...m, mute: false };
                if (payload.action === "deafen") return { ...m, deaf: true };
                if (payload.action === "undeafen") return { ...m, deaf: false };
                if (payload.action === "move" && payload.channelId) {
                  return { ...m, channelId: payload.channelId };
                }
                return m;
              });
        return { ...g, voiceMembers: next };
      });
      appendDemoLog(
        "Mod",
        `[Mod] Applied "${payload.action}" on user ${payload.userId}`
      );
      pushToast(t.toasts.modApplied);
      return;
    }
    try {
      await callBotApi(`guilds/${selectedGuildId}/mod`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      await fetchLiveGuildDetail(selectedGuildId);
      pushToast(t.toasts.modApplied);
    } catch (err) {
      pushToast(
        `${t.toasts.errorPrefix} ${(err as Error).message}`,
        "error"
      );
    }
  };

  const handleSignOut = async () => {
    if (demoMode) {
      setDemoMode(false);
      setUser(null);
      return;
    }
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
  };

  if (!user) {
    return (
      <LoginView
        t={t}
        locale={locale}
        onLocaleChange={handleLocaleChange}
        oauthConfigured={oauthConfigured}
        authError={initialAuthError}
        onEnterDemo={enterDemoMode}
      />
    );
  }

  const navItems: Array<{
    id: DashboardTab;
    label: string;
    icon: typeof Activity;
  }> = [
    { id: "overview", label: t.nav.overview, icon: Activity },
    { id: "voice", label: t.nav.voice, icon: Mic },
    { id: "music", label: t.nav.music, icon: Disc3 },
    { id: "personas", label: t.nav.personas, icon: Sparkles },
    { id: "logs", label: t.nav.logs, icon: Terminal },
    { id: "settings", label: t.nav.settings, icon: Settings },
  ];

  return (
    <div className="flex min-h-screen bg-canvas text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-white/[0.07] bg-[#0C0C0F] lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-white/[0.06] px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-400">
            <Radio className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold tracking-[0.16em] text-zinc-100">
                {t.brand.name}
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status?.online ? "bg-emerald-400" : "bg-red-400"
                }`}
              />
            </div>
            <p className="truncate font-mono text-[10px] tracking-wider text-zinc-500">
              {t.brand.subtitle}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "text-amber-300"
                    : "text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={{ type: "spring", stiffness: 500, damping: 36 }}
                    className="absolute inset-0 rounded-lg border border-amber-400/25 bg-amber-400/[0.09]"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4 shrink-0" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Admin User Footer */}
        <div className="border-t border-white/[0.06] p-3">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-surface px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {user.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatarUrl}
                  alt={user.username}
                  className="h-7 w-7 rounded-full border border-white/10"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-400/15 font-mono text-xs font-bold text-amber-300">
                  {user.username.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-zinc-100">
                  {user.globalName || user.username}
                </p>
                <p className="truncate font-mono text-[10px] text-zinc-500">
                  {user.id}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              title={t.topbar.signOut}
              className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.aside
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-64 flex-col border-r border-white/[0.08] bg-[#0C0C0F] p-4"
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="font-mono text-sm font-bold tracking-[0.16em]">
                  {t.brand.name}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:text-zinc-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                        active
                          ? "bg-amber-400/[0.12] text-amber-300"
                          : "text-zinc-400 hover:bg-white/[0.04]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-white/[0.07] bg-canvas/85 px-4 backdrop-blur-md lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-white/[0.08] p-2 text-zinc-400 hover:text-zinc-100 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Server Selector */}
            <div className="relative flex items-center">
              <select
                value={selectedGuildId}
                onChange={(e) => setSelectedGuildId(e.target.value)}
                aria-label={t.topbar.serverLabel}
                className="appearance-none rounded-lg border border-white/[0.09] bg-surface py-1.5 pl-3 pr-8 text-xs font-medium text-zinc-100 focus:border-amber-400/60 focus:outline-none"
              >
                {guilds.length === 0 && (
                  <option value="">{t.topbar.noServers}</option>
                )}
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-zinc-500" />
            </div>

            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider sm:inline-flex ${
                demoMode
                  ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                  : "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  demoMode ? "bg-amber-400" : "animate-pulse bg-emerald-400"
                }`}
              />
              {demoMode ? t.topbar.demoBadge : t.topbar.liveBadge}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {!demoMode && (
              <button
                type="button"
                onClick={() => {
                  void fetchLiveBootstrap();
                  if (selectedGuildId) void fetchLiveGuildDetail(selectedGuildId);
                }}
                title={t.topbar.refresh}
                className="rounded-lg border border-white/[0.08] bg-surface p-2 text-zinc-400 transition-colors hover:text-zinc-100"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
            )}

            <LanguageToggle
              locale={locale}
              onChange={handleLocaleChange}
              layoutId="topbar-lang-pill"
            />
          </div>
        </header>

        {/* Animated Page Container */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-8 lg:py-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeTab}-${selectedGuildId}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] as const }}
            >
              {activeTab === "overview" && (
                <OverviewTab
                  t={t}
                  status={status}
                  guild={guildDetail}
                  utterances={utterances}
                  leaderboard={leaderboard}
                  onNavigate={setActiveTab}
                  onStopAll={() => void handleStopPlayback()}
                />
              )}

              {activeTab === "voice" && (
                <VoiceTab
                  t={t}
                  guild={guildDetail}
                  utterances={utterances}
                  onSaveWakeWord={handleSaveWakeWord}
                  onChangeVoice={handleChangeVoice}
                  onJoinVc={handleJoinVc}
                  onLeaveVc={handleLeaveVc}
                  onStopPlayback={handleStopPlayback}
                  onSayText={handleSayText}
                  onToggleGreetings={handleToggleGreetings}
                  onModAction={handleModAction}
                />
              )}

              {activeTab === "music" && (
                <MusicTab
                  t={t}
                  guild={guildDetail}
                  onPlayQuery={handlePlayQuery}
                  onPause={handlePauseMusic}
                  onResume={handleResumeMusic}
                  onSkip={handleSkipTrack}
                  onStopClear={handleStopPlayback}
                  onRemoveTrack={handleRemoveTrack}
                  onChangeVolume={handleChangeVolume}
                />
              )}

              {activeTab === "personas" && (
                <PersonasTab
                  t={t}
                  guild={guildDetail}
                  memories={memories}
                  onSavePersona={handleSavePersona}
                  onResetMemory={handleResetMemory}
                  onAddMemory={handleAddMemory}
                  onDeleteMemory={handleDeleteMemory}
                />
              )}

              {activeTab === "logs" && (
                <LogsTab
                  t={t}
                  logs={logs}
                  streamConnected={streamConnected}
                  onClearLogs={() => setLogs([])}
                />
              )}

              {activeTab === "settings" && (
                <SettingsTab
                  t={t}
                  locale={locale}
                  onLocaleChange={handleLocaleChange}
                  status={status}
                  onUpdateProviders={handleUpdateProviders}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <ToastStack toasts={toasts} />
    </div>
  );
}
