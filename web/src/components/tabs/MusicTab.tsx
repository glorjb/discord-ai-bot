"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Disc3,
  ExternalLink,
  ListMusic,
  Pause,
  Play,
  Plus,
  SkipForward,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { GuildDetail } from "@/lib/types";
import { AudioEqualizer } from "../ui/AudioEqualizer";

interface MusicTabProps {
  t: Dictionary;
  guild: GuildDetail | null;
  onPlayQuery: (query: string, channelId?: string) => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onSkip: () => Promise<void>;
  onStopClear: () => Promise<void>;
  onRemoveTrack: (index: number) => Promise<void>;
  onChangeVolume: (percent: number) => Promise<void>;
}

export function MusicTab({
  t,
  guild,
  onPlayQuery,
  onPause,
  onResume,
  onSkip,
  onStopClear,
  onRemoveTrack,
  onChangeVolume,
}: MusicTabProps) {
  const [query, setQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [volumeDraft, setVolumeDraft] = useState(guild?.volume ?? 35);

  useEffect(() => {
    setVolumeDraft(guild?.volume ?? 35);
  }, [guild?.id, guild?.volume]);

  if (!guild) return null;

  const { current, queue, paused } = guild.music;
  const fallbackVoiceChannelId =
    guild.voice.channelId ??
    guild.channels.find((c) => c.type === "voice")?.id;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSubmitting(true);
    try {
      await onPlayQuery(query.trim(), fallbackVoiceChannelId);
      setQuery("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.music.title}
        </h2>
        <p className="mt-1 text-sm text-zinc-400">{t.music.subtitle}</p>
      </div>

      {/* Add Track Bar */}
      <form
        onSubmit={handleAdd}
        className="panel-surface flex flex-col gap-3 rounded-xl p-4 sm:flex-row"
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.music.addTrackPlaceholder}
          className="flex-1 rounded-lg border border-white/[0.09] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
        />
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="submit"
          disabled={!query.trim() || submitting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-5 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {t.music.addAndPlay}
        </motion.button>
      </form>

      {/* Now Playing Deck */}
      <div className="panel-surface rounded-xl p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Disc3
              className={`h-4 w-4 text-amber-400 ${
                current && !paused ? "animate-spin" : ""
              }`}
              style={{ animationDuration: "6s" }}
            />
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t.music.nowPlaying}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <AudioEqualizer active={Boolean(current && !paused)} color="amber" />
            <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
              {!current
                ? t.music.idle
                : paused
                  ? t.music.paused
                  : t.music.playing}
            </span>
          </div>
        </div>

        {current ? (
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="relative h-28 w-44 shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-zinc-950">
              {current.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={current.thumbnail}
                  alt={current.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-600">
                  <Disc3 className="h-10 w-10" />
                </div>
              )}
              <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                {current.duration}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <a
                href={current.url}
                target="_blank"
                rel="noreferrer"
                className="group inline-flex items-center gap-2 text-lg font-semibold text-zinc-100 hover:text-amber-300"
              >
                <span className="truncate">{current.title}</span>
                <ExternalLink className="h-4 w-4 shrink-0 text-zinc-500 transition-colors group-hover:text-amber-400" />
              </a>
              <p className="mt-1 font-mono text-xs text-zinc-400">
                {t.music.requestedBy}:{" "}
                <span className="text-zinc-200">{current.requestedBy}</span>
              </p>

              {/* Transport Controls */}
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                {paused ? (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => void onResume()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    {t.music.resume}
                  </motion.button>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => void onPause()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                  >
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    {t.music.pause}
                  </motion.button>
                )}

                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => void onSkip()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-raised px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-surface-hover"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  {t.music.skip}
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => void onStopClear()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
                >
                  <Square className="h-3 w-3 fill-current" />
                  {t.music.stopClear}
                </motion.button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-white/[0.08] py-10 text-center text-sm text-zinc-500">
            {t.music.emptyNowPlaying}
          </div>
        )}
      </div>

      {/* Music Volume Control */}
      <div className="panel-surface rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.music.volumeTitle}
              </h3>
              <p className="text-xs text-zinc-400">{t.music.volumeDesc}</p>
            </div>
          </div>
          <span className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold text-amber-300">
            {volumeDraft}%
          </span>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="range"
            min={1}
            max={100}
            value={volumeDraft}
            onChange={(e) => setVolumeDraft(Number(e.target.value))}
            onMouseUp={() => void onChangeVolume(volumeDraft)}
            onTouchEnd={() => void onChangeVolume(volumeDraft)}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-400"
          />
          <div className="flex items-center gap-1.5">
            {[20, 35, 60, 100].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setVolumeDraft(preset);
                  void onChangeVolume(preset);
                }}
                className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                  volumeDraft === preset
                    ? "border-amber-400/50 bg-amber-400/15 text-amber-300"
                    : "border-white/[0.08] bg-surface-raised text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {preset}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Up Next Queue */}
      <div className="panel-surface rounded-xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ListMusic className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.music.upNext}
            </h3>
          </div>
          <span className="font-mono text-xs text-zinc-500">
            {queue.length} {t.music.tracksCount}
          </span>
        </div>

        {queue.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500">
            {t.music.emptyQueue}
          </p>
        ) : (
          <div className="space-y-2">
            <AnimatePresence initial={false}>
              {queue.map((track, idx) => (
                <motion.div
                  key={`${track.url}-${idx}`}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.2 }}
                  className="panel-raised flex items-center justify-between gap-3 rounded-lg px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-5 font-mono text-xs text-zinc-500">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-zinc-100">
                        {track.title}
                      </p>
                      <p className="font-mono text-[11px] text-zinc-500">
                        {track.duration} · {track.requestedBy}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void onRemoveTrack(idx)}
                    title={t.music.remove}
                    className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}
