"use client";

import { motion } from "framer-motion";
import {
  Activity,
  Clock,
  Cpu,
  Disc3,
  Image as ImageIcon,
  Mic,
  Radio,
  Server,
  Square,
  Trophy,
  Volume2,
  Wifi,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type {
  BotStatus,
  DashboardTab,
  GuildDetail,
  LeaderboardEntry,
  VoiceUtteranceEvent,
} from "@/lib/types";
import { formatTime, formatUptime } from "@/lib/utils";
import { AudioEqualizer } from "../ui/AudioEqualizer";

interface OverviewTabProps {
  t: Dictionary;
  status: BotStatus | null;
  guild: GuildDetail | null;
  utterances: VoiceUtteranceEvent[];
  leaderboard: LeaderboardEntry[];
  onNavigate: (tab: DashboardTab) => void;
  onStopAll: () => void;
}

const cardVariants = {
  hidden: { opacity: 0, y: 12 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: i * 0.045,
      duration: 0.32,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};

export function OverviewTab({
  t,
  status,
  guild,
  utterances,
  leaderboard,
  onNavigate,
  onStopAll,
}: OverviewTabProps) {
  const voiceChannelName =
    guild?.voice.connected && guild.voice.channelId
      ? guild.channels.find((c) => c.id === guild.voice.channelId)?.name ??
        guild.voice.channelId
      : null;

  const kpis = [
    {
      label: t.overview.status,
      value: status?.online ? t.topbar.online : t.topbar.offline,
      icon: Activity,
      accent: status?.online ? "text-emerald-400" : "text-red-400",
      dot: status?.online ? "bg-emerald-400" : "bg-red-400",
    },
    {
      label: t.overview.uptime,
      value: formatUptime(status?.uptimeMs ?? 0),
      icon: Clock,
      accent: "text-zinc-100",
    },
    {
      label: t.overview.latency,
      value: `${status?.pingMs ?? 0} ms`,
      icon: Wifi,
      accent:
        (status?.pingMs ?? 0) < 90 ? "text-emerald-400" : "text-amber-400",
    },
    {
      label: t.overview.servers,
      value: String(status?.guildCount ?? 0),
      icon: Server,
      accent: "text-zinc-100",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.overview.title}
        </h2>
        <p className="mt-1 text-sm text-zinc-400">{t.overview.subtitle}</p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((item, idx) => {
          const Icon = item.icon;
          return (
            <motion.div
              key={item.label}
              custom={idx}
              initial="hidden"
              animate="show"
              variants={cardVariants}
              className="panel-surface rounded-xl p-4"
            >
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>{item.label}</span>
                <Icon className="h-4 w-4 text-zinc-500" />
              </div>
              <div className="mt-3 flex items-center gap-2">
                {item.dot && (
                  <span className="relative flex h-2.5 w-2.5">
                    <span
                      className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${item.dot}`}
                    />
                    <span
                      className={`relative inline-flex h-2.5 w-2.5 rounded-full ${item.dot}`}
                    />
                  </span>
                )}
                <span
                  className={`font-mono text-xl font-semibold tracking-tight ${item.accent}`}
                >
                  {item.value}
                </span>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Middle grid: Voice & Music live monitor + AI Pipeline */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Voice & Music Session */}
        <motion.div
          custom={4}
          initial="hidden"
          animate="show"
          variants={cardVariants}
          className="panel-surface flex flex-col justify-between rounded-xl p-5 lg:col-span-7"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-zinc-100">
                  {t.overview.voiceSession}
                </h3>
              </div>
              <AudioEqualizer
                active={Boolean(
                  guild?.voice.speaking ||
                    (guild?.music.current && !guild.music.paused)
                )}
                color={guild?.music.current ? "amber" : "emerald"}
              />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="panel-raised rounded-lg p-3.5">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                  {t.overview.connectedTo}
                </span>
                <p className="mt-1.5 text-sm font-medium text-zinc-100">
                  {voiceChannelName ? `# ${voiceChannelName}` : t.overview.notConnected}
                </p>
                <p className="mt-1 font-mono text-xs text-emerald-400">
                  {guild?.voice.connected
                    ? guild.voice.speaking
                      ? t.overview.speakingNow
                      : t.overview.listening
                    : t.overview.standby}
                </p>
              </div>

              <div className="panel-raised rounded-lg p-3.5">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                  {t.overview.nowPlaying}
                </span>
                <p className="mt-1.5 truncate text-sm font-medium text-zinc-100">
                  {guild?.music.current?.title ?? t.overview.nothingPlaying}
                </p>
                <p className="mt-1 font-mono text-xs text-zinc-400">
                  {guild?.music.current
                    ? `${guild.music.current.duration} · ${guild.music.current.requestedBy}`
                    : "—"}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-white/[0.06] pt-4">
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => onNavigate("voice")}
              className="rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
            >
              {t.overview.openVoice}
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => onNavigate("music")}
              className="rounded-lg border border-white/[0.09] bg-surface-raised px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-surface-hover"
            >
              {t.overview.openMusic}
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={onStopAll}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
            >
              <Square className="h-3 w-3 fill-current" />
              {t.overview.stopAll}
            </motion.button>
          </div>
        </motion.div>

        {/* Active AI Pipeline */}
        <motion.div
          custom={5}
          initial="hidden"
          animate="show"
          variants={cardVariants}
          className="panel-surface rounded-xl p-5 lg:col-span-5"
        >
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.overview.activeProviders}
            </h3>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="panel-raised flex items-center justify-between rounded-lg px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                <Cpu className="h-3.5 w-3.5 text-zinc-500" />
                <span>{t.overview.llmEngine}</span>
              </div>
              <span className="font-mono text-xs font-semibold text-amber-400">
                {status?.llmProvider === "groq"
                  ? `Groq · ${status.models?.groqModel ?? "openai/gpt-oss-120b"}`
                  : `Gemini · ${status?.models?.geminiModel ?? "gemini-3.8-flash"}`}
              </span>
            </div>

            <div className="panel-raised flex items-center justify-between rounded-lg px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                <Mic className="h-3.5 w-3.5 text-zinc-500" />
                <span>{t.overview.sttEngine}</span>
              </div>
              <span className="font-mono text-xs text-zinc-200">
                Groq Whisper v3 Turbo
              </span>
            </div>

            <div className="panel-raised flex items-center justify-between rounded-lg px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                <Volume2 className="h-3.5 w-3.5 text-zinc-500" />
                <span>{t.overview.ttsEngine}</span>
              </div>
              <span className="font-mono text-xs text-zinc-200">
                {guild?.ttsVoice ?? status?.defaultTtsVoice ?? "en-US-AndrewNeural"}
              </span>
            </div>

            <div className="panel-raised flex items-center justify-between rounded-lg px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                <ImageIcon className="h-3.5 w-3.5 text-zinc-500" />
                <span>{t.overview.imageEngine}</span>
              </div>
              <span className="font-mono text-xs uppercase text-zinc-200">
                {status?.imageProvider ?? "pollinations"}
              </span>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Recent Voice Utterances */}
      <motion.div
        custom={6}
        initial="hidden"
        animate="show"
        variants={cardVariants}
        className="panel-surface rounded-xl p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Disc3 className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.overview.recentVoice}
            </h3>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            STT · LLM · TTS
          </span>
        </div>

        {utterances.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">
            {t.overview.noRecentVoice}
          </p>
        ) : (
          <div className="space-y-3">
            {utterances.slice(0, 4).map((utt) => (
              <div
                key={utt.id}
                className="panel-raised rounded-lg p-3.5 transition-colors hover:border-white/[0.14]"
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
                  <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
                    <span>STT {utt.sttMs}ms</span>
                    <span className="text-zinc-600">/</span>
                    <span>LLM {utt.llmMs}ms</span>
                    <span className="text-zinc-600">/</span>
                    <span>TTS {utt.ttsMs}ms</span>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-zinc-200">
                      {utt.totalMs}ms
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-sm text-zinc-200">
                  &ldquo;{utt.transcript}&rdquo;
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  → {utt.reply}
                </p>
              </div>
            ))}
          </div>
        )}
      </motion.div>
      {/* Server Activity Leaderboard */}
      <motion.div
        custom={7}
        initial="hidden"
        animate="show"
        variants={cardVariants}
        className="panel-surface rounded-xl p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.overview.leaderboardTitle}
            </h3>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            /stats
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">
            {t.overview.noStats}
          </p>
        ) : (
          <div className="space-y-2">
            {leaderboard.slice(0, 6).map((entry, idx) => (
              <div
                key={entry.userId}
                className="panel-raised flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2.5"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`w-5 font-mono text-xs font-bold ${
                      idx === 0 ? "text-amber-400" : "text-zinc-500"
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <span className="text-sm font-medium text-zinc-100">
                    {entry.displayName}
                  </span>
                </div>
                <div className="flex items-center gap-4 font-mono text-xs text-zinc-400">
                  <span>
                    {t.overview.voiceTime}:{" "}
                    <strong className="text-zinc-200">
                      {formatUptime(entry.voiceSeconds * 1000)}
                    </strong>
                  </span>
                  <span>
                    {t.overview.songs}:{" "}
                    <strong className="text-zinc-200">{entry.songsPlayed}</strong>
                  </span>
                  <span>
                    {t.overview.messages}:{" "}
                    <strong className="text-zinc-200">
                      {entry.messagesSent}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}
