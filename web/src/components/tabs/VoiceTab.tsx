"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Radio,
  RotateCcw,
  Send,
  Shield,
  Square,
  UserX,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { GuildDetail, VoiceUtteranceEvent } from "@/lib/types";
import { formatTime } from "@/lib/utils";
import { AudioEqualizer } from "../ui/AudioEqualizer";

interface VoiceTabProps {
  t: Dictionary;
  guild: GuildDetail | null;
  utterances: VoiceUtteranceEvent[];
  onSaveWakeWord: (word: string | null) => Promise<void>;
  onChangeVoice: (voice: string) => Promise<void>;
  onJoinVc: (channelId: string) => Promise<void>;
  onLeaveVc: () => Promise<void>;
  onStopPlayback: () => Promise<void>;
  onSayText: (text: string) => Promise<void>;
  onToggleGreetings: (enabled: boolean) => Promise<void>;
  onModAction: (payload: {
    userId: string;
    action: "mute" | "unmute" | "deafen" | "undeafen" | "disconnect" | "move";
    channelId?: string;
  }) => Promise<void>;
}

export function VoiceTab({
  t,
  guild,
  utterances,
  onSaveWakeWord,
  onChangeVoice,
  onJoinVc,
  onLeaveVc,
  onStopPlayback,
  onSayText,
  onToggleGreetings,
  onModAction,
}: VoiceTabProps) {
  const voiceChannels =
    guild?.channels.filter((ch) => ch.type === "voice") ?? [];

  const [wakeInput, setWakeInput] = useState(guild?.wakeWord ?? "");
  const [selectedVcId, setSelectedVcId] = useState(
    guild?.voice.channelId ?? voiceChannels[0]?.id ?? ""
  );
  const [sayText, setSayText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setWakeInput(guild?.wakeWord ?? "");
  }, [guild?.id, guild?.wakeWord]);

  useEffect(() => {
    const firstVc = guild?.channels.find((c) => c.type === "voice")?.id ?? "";
    setSelectedVcId(guild?.voice.channelId ?? firstVc);
  }, [guild?.id, guild?.voice.channelId, guild?.channels]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  if (!guild) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.voice.title}
        </h2>
        <p className="mt-1 text-sm text-zinc-400">{t.voice.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Wake Word Card */}
        <div className="panel-surface rounded-xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.voice.wakeWordTitle}
              </h3>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                guild.wakeWord
                  ? "border border-amber-400/25 bg-amber-400/10 text-amber-300"
                  : "border border-white/[0.08] bg-white/[0.04] text-zinc-400"
              }`}
            >
              {guild.wakeWord ? `"${guild.wakeWord}"` : "OFF"}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
            {t.voice.wakeWordDesc}
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction("wake", () =>
                onSaveWakeWord(wakeInput.trim() || null)
              );
            }}
            className="mt-4 flex gap-2"
          >
            <input
              type="text"
              value={wakeInput}
              onChange={(e) => setWakeInput(e.target.value)}
              placeholder={t.voice.wakeWordPlaceholder}
              className="flex-1 rounded-lg border border-white/[0.09] bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
            />
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="submit"
              disabled={busy === "wake"}
              className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
            >
              {t.voice.save}
            </motion.button>
          </form>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                void runAction("wake-reset", () => onSaveWakeWord("OK JARVIS"))
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-raised px-3 py-1.5 text-xs text-zinc-300 transition-colors hover:bg-surface-hover"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t.voice.resetDefault}
            </button>
            <button
              type="button"
              onClick={() =>
                void runAction("wake-off", () => onSaveWakeWord(null))
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-raised px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <VolumeX className="h-3.5 w-3.5" />
              {t.voice.disable}
            </button>
          </div>
        </div>

        {/* Edge TTS Voice Picker */}
        <div className="panel-surface rounded-xl p-5">
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.voice.ttsTitle}
            </h3>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
            {t.voice.ttsDesc}
          </p>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {guild.availableVoices.map((voice) => {
              const selected = guild.ttsVoice === voice.value;
              return (
                <motion.button
                  key={voice.value}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  disabled={busy === `voice-${voice.value}`}
                  onClick={() =>
                    void runAction(`voice-${voice.value}`, () =>
                      onChangeVoice(voice.value)
                    )
                  }
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    selected
                      ? "border-amber-400/50 bg-amber-400/10 text-amber-200"
                      : "border-white/[0.07] bg-surface-raised text-zinc-300 hover:border-white/[0.15] hover:bg-surface-hover"
                  }`}
                >
                  <span className="truncate font-medium">{voice.name}</span>
                  {selected && (
                    <span className="ml-2 h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                  )}
                </motion.button>
              );
            })}
          </div>
        </div>

        {/* Voice Channel Controls */}
        <div className="panel-surface rounded-xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.voice.vcControlTitle}
              </h3>
            </div>
            <AudioEqualizer active={guild.voice.speaking} color="emerald" />
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <select
              value={selectedVcId}
              onChange={(e) => setSelectedVcId(e.target.value)}
              className="flex-1 rounded-lg border border-white/[0.09] bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-400/60 focus:outline-none"
            >
              {voiceChannels.length === 0 && (
                <option value="">{t.voice.selectVc}</option>
              )}
              {voiceChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  🔊 {ch.name}
                </option>
              ))}
            </select>

            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              disabled={!selectedVcId || busy === "join"}
              onClick={() =>
                void runAction("join", () => onJoinVc(selectedVcId))
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              {t.voice.joinVc}
            </motion.button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              disabled={!guild.voice.connected || busy === "leave"}
              onClick={() => void runAction("leave", onLeaveVc)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-raised px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-surface-hover disabled:opacity-40"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              {t.voice.leaveVc}
            </motion.button>

            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              disabled={!guild.voice.connected || busy === "stop"}
              onClick={() => void runAction("stop", onStopPlayback)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-40"
            >
              <Square className="h-3 w-3 fill-current" />
              {t.voice.stopSpeaking}
            </motion.button>
          </div>
        </div>

        {/* TTS Speak in VC Tester */}
        <div className="panel-surface rounded-xl p-5">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.voice.sayTitle}
            </h3>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!sayText.trim()) return;
              const message = sayText.trim();
              setSayText("");
              void runAction("say", () => onSayText(message));
            }}
            className="mt-4 space-y-3"
          >
            <textarea
              rows={2}
              value={sayText}
              onChange={(e) => setSayText(e.target.value)}
              placeholder={t.voice.sayPlaceholder}
              className="w-full resize-none rounded-lg border border-white/[0.09] bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400/60 focus:outline-none"
            />
            <div className="flex justify-end">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="submit"
                disabled={!sayText.trim() || !guild.voice.connected || busy === "say"}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-40"
              >
                <Volume2 className="h-3.5 w-3.5" />
                {t.voice.sayButton}
              </motion.button>
            </div>
          </form>
        </div>

        {/* Voice Entrance Greetings Toggle */}
        <div className="panel-surface flex items-center justify-between gap-4 rounded-xl p-5 lg:col-span-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.voice.greetingsTitle}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              {t.voice.greetingsDesc}
            </p>
          </div>
          <button
            type="button"
            disabled={busy === "greetings"}
            onClick={() =>
              void runAction("greetings", () =>
                onToggleGreetings(!(guild.greetings ?? true))
              )
            }
            className={`relative inline-flex h-7 w-14 shrink-0 items-center rounded-full border transition-colors ${
              guild.greetings ?? true
                ? "border-emerald-400/40 bg-emerald-500/25"
                : "border-white/[0.1] bg-zinc-900"
            }`}
            aria-label={t.voice.greetingsTitle}
          >
            <motion.span
              layout
              transition={{ type: "spring", stiffness: 500, damping: 32 }}
              className={`inline-block h-5 w-5 rounded-full ${
                guild.greetings ?? true
                  ? "translate-x-7 bg-emerald-400"
                  : "translate-x-1 bg-zinc-500"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Voice Channel Moderation (/mod) */}
      <div className="panel-surface rounded-xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.voice.modTitle}
              </h3>
              <p className="text-xs text-zinc-400">{t.voice.modDesc}</p>
            </div>
          </div>
          <span className="font-mono text-xs text-zinc-500">
            {guild.voiceMembers?.length ?? 0}
          </span>
        </div>

        {!guild.voiceMembers || guild.voiceMembers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.08] py-8 text-center text-sm text-zinc-500">
            {t.voice.noVoiceMembers}
          </div>
        ) : (
          <div className="space-y-2.5">
            {guild.voiceMembers.map((member) => {
              const chName =
                voiceChannels.find((c) => c.id === member.channelId)?.name ??
                member.channelId;
              return (
                <div
                  key={member.id}
                  className="panel-raised flex flex-wrap items-center justify-between gap-3 rounded-lg px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-100">
                      {member.name}
                    </p>
                    <p className="font-mono text-[11px] text-zinc-500">
                      🔊 {chName}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void onModAction({
                          userId: member.id,
                          action: member.mute ? "unmute" : "mute",
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        member.mute
                          ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
                          : "border-white/[0.08] bg-zinc-950 text-zinc-300 hover:bg-white/[0.05]"
                      }`}
                    >
                      {member.mute ? (
                        <Mic className="h-3 w-3" />
                      ) : (
                        <MicOff className="h-3 w-3" />
                      )}
                      {member.mute ? t.voice.unmute : t.voice.mute}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void onModAction({
                          userId: member.id,
                          action: member.deaf ? "undeafen" : "deafen",
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        member.deaf
                          ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
                          : "border-white/[0.08] bg-zinc-950 text-zinc-300 hover:bg-white/[0.05]"
                      }`}
                    >
                      {member.deaf ? (
                        <Headphones className="h-3 w-3" />
                      ) : (
                        <HeadphoneOff className="h-3 w-3" />
                      )}
                      {member.deaf ? t.voice.undeafen : t.voice.deafen}
                    </button>

                    {voiceChannels.length > 1 && (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const target = e.target.value;
                          if (!target) return;
                          e.target.value = "";
                          void onModAction({
                            userId: member.id,
                            action: "move",
                            channelId: target,
                          });
                        }}
                        className="rounded-md border border-white/[0.08] bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300 focus:border-amber-400/60 focus:outline-none"
                      >
                        <option value="">{t.voice.moveTo}</option>
                        {voiceChannels
                          .filter((c) => c.id !== member.channelId)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                      </select>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void onModAction({
                          userId: member.id,
                          action: "disconnect",
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-red-500/25 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 transition-colors hover:bg-red-500/20"
                    >
                      <UserX className="h-3 w-3" />
                      {t.voice.disconnect}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Voice Transcript Feed */}
      <div className="panel-surface rounded-xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.voice.transcriptTitle}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t.voice.transcriptDesc}
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-500">
            {utterances.length}
          </span>
        </div>

        {utterances.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.08] py-10 text-center text-sm text-zinc-500">
            {t.voice.noTranscripts}
          </div>
        ) : (
          <div className="space-y-3">
            {utterances.map((utt) => {
              const total = Math.max(utt.totalMs, 1);
              const sttPct = Math.round((utt.sttMs / total) * 100);
              const llmPct = Math.round((utt.llmMs / total) * 100);
              const ttsPct = Math.max(0, 100 - sttPct - llmPct);

              return (
                <motion.div
                  key={utt.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="panel-raised rounded-lg p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-amber-400">
                        @{utt.username}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        {formatTime(utt.timestamp)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span className="text-sky-400">STT {utt.sttMs}ms</span>
                      <span className="text-amber-400">LLM {utt.llmMs}ms</span>
                      <span className="text-emerald-400">TTS {utt.ttsMs}ms</span>
                      <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-zinc-200">
                        {t.voice.total} {utt.totalMs}ms
                      </span>
                    </div>
                  </div>

                  <p className="mt-2 text-sm text-zinc-100">
                    &ldquo;{utt.transcript}&rdquo;
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    → {utt.reply}
                  </p>

                  {/* Pipeline timing bar */}
                  <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-zinc-900">
                    <div
                      style={{ width: `${sttPct}%` }}
                      className="bg-sky-400/80"
                    />
                    <div
                      style={{ width: `${llmPct}%` }}
                      className="bg-amber-400/85"
                    />
                    <div
                      style={{ width: `${ttsPct}%` }}
                      className="bg-emerald-400/85"
                    />
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
