"use client";

import { motion } from "framer-motion";
import { AlertTriangle, Lock, Radio, ShieldCheck, Terminal } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/types";
import { LanguageToggle } from "./ui/LanguageToggle";

interface LoginViewProps {
  t: Dictionary;
  locale: Locale;
  onLocaleChange: (next: Locale) => void;
  oauthConfigured: boolean;
  authError: string | null;
  onEnterDemo: () => void;
}

export function LoginView({
  t,
  locale,
  onLocaleChange,
  oauthConfigured,
  authError,
  onEnterDemo,
}: LoginViewProps) {
  return (
    <div className="studio-grid relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-12">
      {/* Subtle warm studio top light */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-amber-500/[0.07] blur-3xl"
      />

      <div className="absolute right-6 top-6">
        <LanguageToggle
          locale={locale}
          onChange={onLocaleChange}
          layoutId="login-lang-pill"
        />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] as const }}
        className="panel-surface relative w-full max-w-md rounded-2xl p-8"
      >
        {/* Top hardware status strip */}
        <div className="mb-7 flex items-center justify-between border-b border-white/[0.06] pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/10 text-amber-400">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold tracking-[0.18em] text-zinc-100">
                  {t.brand.name}
                </span>
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  v1.0
                </span>
              </div>
              <p className="font-mono text-[11px] tracking-wider text-zinc-500">
                {t.brand.consoleTag}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            E2EE
          </span>
        </div>

        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          {t.login.title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          {t.login.subtitle}
        </p>

        {authError === "forbidden" && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 p-3.5 text-xs leading-relaxed text-red-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{t.login.forbiddenError}</span>
          </motion.div>
        )}

        {authError === "failed" && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t.login.authFailed}</span>
          </motion.div>
        )}

        {!oauthConfigured && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3.5 text-xs leading-relaxed text-zinc-400">
            <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t.login.oauthMissing}</span>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3">
          {oauthConfigured ? (
            <motion.a
              whileTap={{ scale: 0.98 }}
              href="/api/auth/login"
              className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-tactile transition-colors hover:bg-amber-300"
            >
              <ShieldCheck className="h-4 w-4" />
              {t.login.discordButton}
            </motion.a>
          ) : (
            <button
              type="button"
              disabled
              className="flex w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 text-sm font-medium text-zinc-500"
            >
              <Lock className="h-4 w-4" />
              {t.login.discordButton}
            </button>
          )}

          <motion.button
            whileTap={{ scale: 0.98 }}
            type="button"
            onClick={onEnterDemo}
            className={
              oauthConfigured
                ? "flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-surface-raised px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-white/[0.16] hover:bg-surface-hover"
                : "flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-tactile transition-colors hover:bg-amber-300"
            }
          >
            {t.login.demoButton}
          </motion.button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 border-t border-white/[0.06] pt-4 font-mono text-[11px] text-zinc-500">
          <Lock className="h-3 w-3 text-zinc-500" />
          <span>{t.login.restrictedNote}</span>
        </div>
      </motion.div>
    </div>
  );
}
