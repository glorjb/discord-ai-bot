# Handoff — Full Feature Bot (`feat/wire-voice-ai`)

**Branch:** `feat/wire-voice-ai`
**Status:** Text AI, live DAVE Voice AI, Music Player, Free Image Generation, and utility commands are all wired and building cleanly (`npx tsc --noEmit` & `npm run build` pass).

## What Changed

- **Music Player (`src/music/index.ts`):**
  - Uses `yt-search` + `yt-dlp-exec` (`yt-dlp 2026.11.23`) + `ffmpeg-static` to stream YouTube search queries, YouTube URLs, and direct audio URLs (`.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a`, `.aac`, `.opus`).
  - Per-guild queue with `/play <query>`, `/skip`, `/queue`, `/pause`, `/resume`, plus `/stop` clearing the queue.
  - Auto-joins the caller's voice channel with DAVE E2EE (`selfDeaf: false`) and suppresses voice STT while music is playing.
- **Free Image Generation (`src/ai/image.ts`):**
  - `/imagine <prompt> [aspect]` (`square`, `landscape`, `portrait`).
  - Defaults to **Pollinations AI** (100% free, zero extra API keys), or set `IMAGE_PROVIDER=gemini` to use Gemini image generation with automatic fallback to Pollinations.
- **Extra Utilities:**
  - `/persona [prompt]` — Set, view, or reset a custom per-channel AI personality (works in both text and voice).
  - `/voice <name>` — Switch the Edge TTS neural voice per server on the fly (8 built-in neural voices).
  - `/summarize [count]` — Summarize the last 5–100 messages in the current text channel into bullet points.
  - `/status` — Ephemeral status embed showing uptime, ping, active LLM/TTS/image providers, wake word, voice channel, and currently playing track.
- **Core Voice + Text AI (`src/voice/`, `src/ai/`, `src/text/`, `src/index.ts`):**
  - Live DAVE E2EE voice loop (`STT -> LLM -> TTS -> playAudioBuffer`), self-loop guard, `/join`, `/leave`, `/stop`, `/reset`, and `/wakeword`.
  - All 15 slash commands register atomically on `ClientReady`.

## Slash Commands (15 Total)

- **Voice:** `/join`, `/leave`, `/stop`, `/wakeword`, `/voice`
- **Music:** `/play`, `/skip`, `/queue`, `/pause`, `/resume`
- **AI & Text:** `/imagine`, `/persona`, `/summarize`, `/reset`, `/status`

## How to Test

1. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `GROQ_API_KEY`, and `GEMINI_API_KEY`.
2. Run:
   ```bash
   npx tsc --noEmit
   npm run build
   npm run dev
   ```
3. In Discord:
   - **Music:** Join a VC and run `/play lofi hip hop`, `/queue`, `/pause`, `/resume`, `/skip`, `/stop`.
   - **Images:** Run `/imagine prompt:a cyberpunk cat wearing headphones aspect:landscape`.
   - **Voice & Extras:** Run `/join`, speak, try `/persona prompt:Talk like a friendly pirate`, `/voice name:en-GB-SoniaNeural`, `/summarize count:20`, and `/status`.
