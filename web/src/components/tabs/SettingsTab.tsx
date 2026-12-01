"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Cpu, Database, Globe, ShieldCheck } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { BotStatus, Locale } from "@/lib/types";
import { LanguageToggle } from "../ui/LanguageToggle";

interface SettingsTabProps {
  t: Dictionary;
  locale: Locale;
  onLocaleChange: (next: Locale) => void;
  status: BotStatus | null;
  onUpdateProviders: (providers: {
    llmProvider: "gemini" | "groq";
    imageProvider: "pollinations" | "gemini";
  }) => Promise<void>;
}

const ADMIN_IDS = ["675994735793537025", "1495913226750132224"];

export function SettingsTab({
  t,
  locale,
  onLocaleChange,
  status,
  onUpdateProviders,
}: SettingsTabProps) {
  const [llm, setLlm] = useState<"gemini" | "groq">(
    status?.llmProvider === "groq" ? "groq" : "gemini"
  );
  const [image, setImage] = useState<"pollinations" | "gemini">(
    status?.imageProvider === "gemini" ? "gemini" : "pollinations"
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLlm(status?.llmProvider === "groq" ? "groq" : "gemini");
    setImage(status?.imageProvider === "gemini" ? "gemini" : "pollinations");
  }, [status?.llmProvider, status?.imageProvider]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.settings.title}
        </h2>
        <p className="mt-1 text-sm text-zinc-400">{t.settings.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Runtime AI Providers */}
        <div className="panel-surface rounded-xl p-5">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {t.settings.providersTitle}
            </h3>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
            {t.settings.providersDesc}
          </p>

          <div className="mt-5 space-y-4">
            <div>
              <label className="mb-2 block font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                {t.settings.llmLabel}
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { id: "gemini", title: "Google Gemini", sub: "gemini-3.8-flash" },
                    { id: "groq", title: "Groq Cloud", sub: "openai/gpt-oss-120b" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLlm(opt.id)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      llm === opt.id
                        ? "border-amber-400/50 bg-amber-400/10"
                        : "border-white/[0.08] bg-surface-raised hover:border-white/[0.15]"
                    }`}
                  >
                    <p className="text-xs font-semibold text-zinc-100">
                      {opt.title}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                      {opt.sub}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                {t.settings.imageLabel}
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      id: "pollinations",
                      title: "Pollinations AI",
                      sub: "Free · No Key",
                    },
                    { id: "gemini", title: "Gemini Image", sub: "Auto-fallback" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setImage(opt.id)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      image === opt.id
                        ? "border-amber-400/50 bg-amber-400/10"
                        : "border-white/[0.08] bg-surface-raised hover:border-white/[0.15]"
                    }`}
                  >
                    <p className="text-xs font-semibold text-zinc-100">
                      {opt.title}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                      {opt.sub}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onUpdateProviders({
                      llmProvider: llm,
                      imageProvider: image,
                    });
                  } finally {
                    setSaving(false);
                  }
                }}
                className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
              >
                {t.settings.applyProviders}
              </motion.button>
            </div>
          </div>
        </div>

        {/* Security, Language & Persistence */}
        <div className="space-y-5">
          <div className="panel-surface flex items-center justify-between gap-4 rounded-xl p-5">
            <div>
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-zinc-100">
                  {t.settings.languageTitle}
                </h3>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {t.settings.languageDesc}
              </p>
            </div>
            <LanguageToggle
              locale={locale}
              onChange={onLocaleChange}
              layoutId="settings-lang-pill"
            />
          </div>

          <div className="panel-surface rounded-xl p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.settings.securityTitle}
              </h3>
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              {t.settings.securityDesc}
            </p>
            <div className="mt-3 space-y-2">
              {ADMIN_IDS.map((id) => (
                <div
                  key={id}
                  className="panel-raised flex items-center justify-between rounded-lg px-3.5 py-2 font-mono text-xs"
                >
                  <span className="text-zinc-200">{id}</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                    ADMIN
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel-surface rounded-xl p-5">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                {t.settings.persistenceTitle}
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              {t.settings.persistenceDesc}
            </p>
            <div className="mt-3 rounded-lg border border-white/[0.07] bg-zinc-950 px-3 py-2 font-mono text-[11px] text-zinc-400">
              data/settings.json · http://127.0.0.1:3001/api
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
