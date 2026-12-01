"use client";

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

interface AudioEqualizerProps {
  active: boolean;
  color?: "amber" | "emerald";
  className?: string;
}

const BARS = [
  { delay: 0, heights: ["25%", "85%", "40%", "95%", "30%"] },
  { delay: 0.12, heights: ["50%", "30%", "95%", "45%", "75%"] },
  { delay: 0.24, heights: ["35%", "95%", "55%", "25%", "85%"] },
  { delay: 0.08, heights: ["65%", "40%", "80%", "90%", "35%"] },
  { delay: 0.18, heights: ["30%", "75%", "35%", "85%", "45%"] },
];

export function AudioEqualizer({
  active,
  color = "emerald",
  className,
}: AudioEqualizerProps) {
  const barColor =
    color === "amber" ? "bg-amber-400" : "bg-emerald-400";

  return (
    <div
      className={cn("flex h-4 items-end gap-[3px]", className)}
      aria-hidden="true"
    >
      {BARS.map((bar, idx) => (
        <motion.span
          key={idx}
          className={cn("w-[3px] rounded-full", active ? barColor : "bg-zinc-600")}
          animate={
            active
              ? { height: bar.heights }
              : { height: "22%" }
          }
          transition={
            active
              ? {
                  duration: 0.85,
                  repeat: Infinity,
                  repeatType: "mirror",
                  ease: "easeInOut",
                  delay: bar.delay,
                }
              : { duration: 0.25 }
          }
        />
      ))}
    </div>
  );
}
