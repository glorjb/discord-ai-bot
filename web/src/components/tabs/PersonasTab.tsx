"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Brain, Eraser, Hash, Plus, RotateCcw, Save, Sparkles, Trash2 } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { GuildDetail, MemoryEntry } from "@/lib/types";

interface PersonasTabProps {
  t: Dictionary;
  guild: GuildDetail | null;
  memories: MemoryEntry[];
  onSavePersona: (channelId: string, persona: string | null) => Promise<void>;
  onResetMemory: (channelId: string) => Promise<void>;
  onAddMemory: (fact: string) => Promise<void>;
  onDeleteMemory: (id: number) => Promise<void>;
}

export function PersonasTab({
  t,
  guild,
  memories,
  onSavePersona,
  onResetMemory,
  onAddMemory,
  onDeleteMemory,
}: PersonasTabProps) {
  const textChannels =
    guild?.channels.filter((ch) => ch.type === "text") ?? [];

  const [selectedId, setSelectedId] = useState<string>(
    textChannels[0]?.id ?? ""
  );
  const selectedChannel = textChannels.find((c) => c.id === selectedId) ?? null;

  const [draft, setDraft] = useState(selectedChannel?.persona ?? "");
  const [factInput, setFactInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const first = guild?.channels.find((c) => c.type === "text");
    setSelectedId(first?.id ?? "");
  }, [guild?.id, guild?.channels]);

  useEffect(() => {
    setDraft(selectedChannel?.persona ?? "");
  }, [selectedChannel?.id, selectedChannel?.persona]);

  if (!guild) return null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.personas.title}
        </h2>
        <p className="mt-1 text-sm text-zinc-400">{t.personas.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Channel list */}
        <div className="panel-surface rounded-xl p-4 lg:col-span-4">
          <h3 className="mb-3 px-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            {t.personas.channelsList}
          </h3>
          <div className="space-y-1">
            {textChannels.map((ch) => {
              const active = ch.id === selectedId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedId(ch.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                    active
                      ? "bg-amber-400/[0.12] text-amber-300 ring-1 ring-inset ring-amber-400/30"
                      : "text-zinc-300 hover:bg-white/[0.04]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Hash className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="truncate font-medium">{ch.name}</span>
                  </span>
                  <span
                    className={`ml-2 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      ch.persona
                        ? "bg-amber-400/15 text-amber-300"
                        : "bg-white/[0.05] text-zinc-500"
                    }`}
                  >
                    {ch.persona ? t.personas.customBadge : t.personas.defaultBadge}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Editor & Memory */}
        <div className="space-y-5 lg:col-span-8">
          {selectedChannel ? (
            <>
              <div className="panel-surface rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-amber-400" />
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {t.personas.editorTitle} · #{selectedChannel.name}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {selectedChannel.id}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  {t.personas.editorDesc}
                </p>

                <textarea
                  rows={5}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={t.personas.placeholder}
                  className="mt-4 w-full rounded-xl border border-white/[0.09] bg-zinc-950 p-3.5 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
                />

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busy === "reset"}
                    onClick={async () => {
                      setBusy("reset");
                      try {
                        await onSavePersona(selectedChannel.id, null);
                        setDraft("");
                      } finally {
                        setBusy(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-raised px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-surface-hover"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t.personas.resetPersona}
                  </button>

                  <motion.button
                    whileTap={{ scale: 0.97 }}
                    type="button"
                    disabled={busy === "save"}
                    onClick={async () => {
                      setBusy("save");
                      try {
                        await onSavePersona(
                          selectedChannel.id,
                          draft.trim() || null
                        );
                      } finally {
                        setBusy(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {t.personas.savePersona}
                  </motion.button>
                </div>
              </div>

              <div className="panel-surface flex flex-col items-start justify-between gap-4 rounded-xl p-5 sm:flex-row sm:items-center">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {t.personas.memoryTitle}
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    {t.personas.memoryDesc}
                  </p>
                </div>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  disabled={busy === "memory"}
                  onClick={async () => {
                    setBusy("memory");
                    try {
                      await onResetMemory(selectedChannel.id);
                    } finally {
                      setBusy(null);
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  {t.personas.clearMemory}
                </motion.button>
              </div>
            </>
          ) : (
            <div className="panel-surface rounded-xl py-16 text-center text-sm text-zinc-500">
              {t.personas.selectChannelPrompt}
            </div>
          )}
        </div>
      </div>

      {/* Persistent Server Memory (/memory) */}
      <div className="panel-surface rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.personas.serverMemoryTitle}
              </h3>
              <p className="text-xs text-zinc-400">
                {t.personas.serverMemoryDesc}
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-zinc-500">
            {memories.length} / 50
          </span>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!factInput.trim()) return;
            setBusy("add-mem");
            try {
              await onAddMemory(factInput.trim());
              setFactInput("");
            } finally {
              setBusy(null);
            }
          }}
          className="mt-4 flex flex-col gap-2.5 sm:flex-row"
        >
          <input
            type="text"
            maxLength={200}
            value={factInput}
            onChange={(e) => setFactInput(e.target.value)}
            placeholder={t.personas.addFactPlaceholder}
            className="flex-1 rounded-lg border border-white/[0.09] bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
          />
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="submit"
            disabled={!factInput.trim() || busy === "add-mem"}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.personas.addFactButton}
          </motion.button>
        </form>

        <div className="mt-4 space-y-2">
          {memories.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">
              {t.personas.noFacts}
            </p>
          ) : (
            <AnimatePresence initial={false}>
              {memories.map((entry) => (
                <motion.div
                  key={entry.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -14 }}
                  className="panel-raised flex items-start justify-between gap-3 rounded-lg px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-100">{entry.fact}</p>
                    <p className="mt-1 font-mono text-[11px] text-zinc-500">
                      #{entry.id} · {t.personas.addedBy}: {entry.addedBy}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteMemory(entry.id)}
                    className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          )}
        </div>
      </div>
    </div>
  );
}
