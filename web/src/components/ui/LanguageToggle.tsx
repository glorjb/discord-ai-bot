"use client";

import { motion } from "framer-motion";
import type { Locale } from "@/lib/types";
import { cn } from "@/lib/utils";

interface LanguageToggleProps {
  locale: Locale;
  onChange: (next: Locale) => void;
  layoutId?: string;
}

export function LanguageToggle({
  locale,
  onChange,
  layoutId = "lang-pill",
}: LanguageToggleProps) {
  const options: Locale[] = ["tr", "en"];

  return (
    <div
      className="inline-flex items-center rounded-lg border border-white/[0.08] bg-zinc-950/90 p-0.5"
      role="group"
      aria-label="Language"
    >
      {options.map((opt) => {
        const active = locale === opt;
        return (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            className={cn(
              "relative rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors",
              active ? "text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", stiffness: 520, damping: 36 }}
                className="absolute inset-0 rounded-md bg-amber-400"
              />
            )}
            <span className="relative z-10">{opt}</span>
          </button>
        );
      })}
    </div>
  );
}
