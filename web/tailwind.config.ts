import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        canvas: "#09090B",
        surface: {
          DEFAULT: "#111114",
          raised: "#16161B",
          hover: "#1C1C22",
        },
        signal: {
          amber: "#F59E0B",
          emerald: "#10B981",
          crimson: "#EF4444",
        },
      },
      boxShadow: {
        panel:
          "0 1px 0 0 rgba(255,255,255,0.04) inset, 0 12px 32px -12px rgba(0,0,0,0.65)",
        tactile:
          "0 1px 0 0 rgba(255,255,255,0.08) inset, 0 2px 6px rgba(0,0,0,0.45)",
      },
    },
  },
  plugins: [],
};

export default config;
