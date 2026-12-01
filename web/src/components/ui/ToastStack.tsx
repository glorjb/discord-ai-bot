"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";

export interface ToastItem {
  id: string;
  message: string;
  tone: "success" | "error" | "info";
}

export function ToastStack({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 460, damping: 32 }}
            className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-white/[0.09] bg-[#16161B]/95 px-4 py-2.5 text-sm text-zinc-100 shadow-2xl backdrop-blur-md"
          >
            {toast.tone === "success" && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            {toast.tone === "error" && (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            )}
            {toast.tone === "info" && (
              <Info className="h-4 w-4 shrink-0 text-amber-400" />
            )}
            <span className="font-medium">{toast.message}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
