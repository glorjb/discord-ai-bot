"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Terminal, Trash2 } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { BotLogEvent } from "@/lib/types";
import { formatTime } from "@/lib/utils";

interface LogsTabProps {
  t: Dictionary;
  logs: BotLogEvent[];
  streamConnected: boolean;
  onClearLogs: () => void;
}

type FilterLevel = "all" | "info" | "warn" | "error";

export function LogsTab({
  t,
  logs,
  streamConnected,
  onClearLogs,
}: LogsTabProps) {
  const [level, setLevel] = useState<FilterLevel>("all");
  const [search, setSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (level !== "all" && entry.level !== level) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    });
  }, [logs, level, search]);

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [filtered.length, autoScroll]);

  const levels: Array<{ id: FilterLevel; label: string }> = [
    { id: "all", label: t.logs.all },
    { id: "info", label: t.logs.info },
    { id: "warn", label: t.logs.warn },
    { id: "error", label: t.logs.error },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
            {t.logs.title}
          </h2>
          <p className="mt-1 text-sm text-zinc-400">{t.logs.subtitle}</p>
        </div>

        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] ${
            streamConnected
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
              : "border-amber-500/25 bg-amber-500/10 text-amber-300"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              streamConnected ? "animate-pulse bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {streamConnected ? t.logs.streamConnected : t.logs.streamReconnecting}
        </span>
      </div>

      {/* Controls Bar */}
      <div className="panel-surface flex flex-wrap items-center gap-3 rounded-xl p-3.5">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.logs.searchPlaceholder}
            className="w-full rounded-lg border border-white/[0.08] bg-zinc-950 py-2 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-zinc-950 p-0.5">
          {levels.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLevel(item.id)}
              className={`rounded-md px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors ${
                level === item.id
                  ? "bg-white/[0.1] text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-white/20 bg-zinc-950 accent-amber-400"
          />
          <span>{t.logs.autoScroll}</span>
        </label>

        <button
          type="button"
          onClick={onClearLogs}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-raised px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:text-zinc-200"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {t.logs.clearView}
        </button>
      </div>

      {/* Terminal Output */}
      <div className="panel-surface overflow-hidden rounded-xl">
        <div className="flex items-center justify-between border-b border-white/[0.06] bg-zinc-950/70 px-4 py-2.5 font-mono text-[11px] text-zinc-500">
          <span className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-amber-400" />
            jarvis-runtime.log
          </span>
          <span>{filtered.length} lines</span>
        </div>

        <div className="h-[460px] overflow-y-auto bg-[#0B0B0E] p-4 font-mono text-xs leading-relaxed">
          {filtered.length === 0 ? (
            <p className="py-12 text-center text-zinc-600">{t.logs.noLogs}</p>
          ) : (
            <div className="space-y-1.5">
              {filtered.map((entry) => {
                const levelStyle =
                  entry.level === "error"
                    ? "text-red-400 bg-red-500/10 border-red-500/20"
                    : entry.level === "warn"
                      ? "text-amber-300 bg-amber-500/10 border-amber-500/20"
                      : "text-zinc-400 bg-white/[0.04] border-white/[0.07]";

                return (
                  <div
                    key={entry.id}
                    className="flex items-start gap-2.5 rounded px-2 py-1 transition-colors hover:bg-white/[0.025]"
                  >
                    <span className="shrink-0 text-zinc-600">
                      {formatTime(entry.timestamp)}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] uppercase ${levelStyle}`}
                    >
                      {entry.source}
                    </span>
                    <span
                      className={`break-all ${
                        entry.level === "error"
                          ? "text-red-300"
                          : entry.level === "warn"
                            ? "text-amber-200"
                            : "text-zinc-300"
                      }`}
                    >
                      {entry.message}
                    </span>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
