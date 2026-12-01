# Control Panel Website — Developer Handoff (`discord-ai-bot`)

This handoff gives you everything needed to build a **Web Control Panel (Dashboard)** for `discord-ai-bot` — a 100% free Node.js + TypeScript Discord bot with Text AI, live DAVE E2EE Voice AI, Music Player, and Free Image Generation.

---

## 1. Bot Architecture Overview

- **Language / Runtime:** Node.js + TypeScript (`tsx` for dev, `tsc` for build)
- **Discord & Voice:** `discord.js` v14, `@discordjs/voice` v0.19, `@snazzah/davey` (DAVE E2EE), `@discordjs/opus`, `prism-media`, `ffmpeg-static`
- **AI & Media:**
  - **STT:** Groq `whisper-large-v3-turbo` (`src/ai/stt.ts`)
  - **LLM:** Google Gemini `gemini-2.5-flash` or Groq `llama-3.3-70b-versatile` (`src/ai/llm.ts`)
  - **TTS:** Microsoft Edge TTS (`msedge-tts`, 8 built-in neural voices in `src/ai/tts.ts`)
  - **Image Gen:** Pollinations AI (free, no key) or Gemini Image (`src/ai/image.ts`)
  - **Music:** `yt-search` + `yt-dlp-exec` + `ffmpeg-static` (`src/music/index.ts`)

### Key Files & Existing Exports You Can Wire Into an API

| File | Key Exports / State |
| :--- | :--- |
| `src/config.ts` | `BOT_ADMIN_IDS` (`675994735793537025`, `1495913226750132224`), `isBotAdmin(userId)` |
| `src/types.ts` | `VoiceUtterance`, `SpeechHandler` |
| `src/ai/index.ts` | `DEFAULT_WAKE_WORD` (`"OK JARVIS"`), `getWakeWord(guildId)`, `setWakeWord(guildId, word)`, `handleVoiceUtterance` |
| `src/ai/llm.ts` | `generateReply`, `clearChannelMemory(channelId)`, `getChannelPersona(channelId)`, `setChannelPersona(channelId, persona)`, `summarizeConversation` |
| `src/ai/tts.ts` | `AVAILABLE_TTS_VOICES`, `getGuildVoice(guildId)`, `setGuildVoice(guildId, voice)`, `synthesizeSpeech` |
| `src/ai/image.ts` | `generateImage(prompt, aspect)` |
| `src/voice/index.ts` | `getVoiceSessionInfo(guildId)`, `isBotSpeaking(guildId)`, `stopPlayback(guildId)`, `pausePlayback(guildId)`, `resumePlayback(guildId)`, `playAudioBuffer`, `playAudioUrl`, `ensureVoiceConnection` |
| `src/music/index.ts` | `Track`, `getNowPlaying(guildId)`, `clearMusicQueue(guildId)` (queue state is in `musicStates` Map) |
| `src/text/index.ts` | `@mention` & `#bot-test` replies, `/reset`, `/imagine`, `/persona`, `/summarize` |
| `src/index.ts` | Bot entrypoint, registers all 15 slash commands on `ClientReady` |

---

## 2. Access Control (CRITICAL)

Only these two Discord User IDs are allowed to access or mutate systematic bot settings:

```ts
export const BOT_ADMIN_IDS = [
  "675994735793537025",
  "1495913226750132224",
];
```

### Recommended Auth Flow
1. Use **Discord OAuth2** (`identify` scope) on the control panel login page.
2. On OAuth callback, fetch `GET https://discord.com/api/users/@me` to get the user's Discord `id`, `username`, and `avatar`.
3. **Reject** any user whose `id` is not in `BOT_ADMIN_IDS` with `403 Forbidden`.
4. Issue an `HttpOnly`, `SameSite=Lax` signed session cookie (or JWT) for authenticated admins.
5. Also protect every bot-side HTTP API route with a shared `DASHBOARD_API_SECRET` header (`Authorization: Bearer <secret>`) if the web frontend runs as a separate process.

---

## 3. Recommended Control Panel Architecture

Two clean options:

1. **Monorepo / Same-Process API (Simplest):**
   - Add a lightweight HTTP + WebSocket API inside the bot (`src/api/server.ts`, e.g. Express, Fastify, or Hono on `PORT=3001`) so it can directly call the exported functions (`getVoiceSessionInfo`, `setWakeWord`, `setGuildVoice`, `setChannelPersona`, `clearChannelMemory`, `stopPlayback`, etc.) with zero IPC overhead.
   - Build the frontend in `web/` (Next.js, Vite + React, or SvelteKit) talking to that API.
2. **Shared Persistent Settings File (`data/settings.json`):**
   - Right now `guildWakeWords`, `guildVoices`, and `channelPersonas` are stored in-memory `Map`s.
   - Adding a small JSON persistence layer (`data/settings.json`) ensures settings edited in either Discord or the web panel survive bot restarts.

---

## 4. Suggested Bot HTTP / WebSocket API Contract

Base URL: `http://localhost:3001/api` (all endpoints require admin auth / bearer token).

### Bot & Guild Overview
- `GET /api/status`
  - Returns: `{ online, tag, avatarUrl, uptimeMs, pingMs, llmProvider, imageProvider, guildCount }`
- `GET /api/guilds`
  - Returns list of guilds the bot is in: `[{ id, name, iconUrl, voiceConnected, voiceChannelId, voiceChannelName, nowPlaying }]`
- `GET /api/guilds/:guildId`
  - Returns detailed guild state:
    - `channels`: text & voice channels (`id`, `name`, `type`)
    - `voice`: `{ connected, channelId, speaking }`
    - `ttsVoice`: current voice (e.g. `"en-US-AndrewNeural"`)
    - `availableVoices`: `AVAILABLE_TTS_VOICES`
    - `wakeWord`: string or `null` (default `"OK JARVIS"`)
    - `music`: `{ current: Track | null, queue: Track[], paused: boolean }`

### Systematic Settings (Admin-Only)
- `PATCH /api/guilds/:guildId/wakeword`
  - Body: `{ wakeWord: string | null }` (`null` disables wake word)
- `PATCH /api/guilds/:guildId/voice`
  - Body: `{ voice: string }` (one of `AVAILABLE_TTS_VOICES`)
- `GET /api/channels/:channelId/persona`
  - Returns: `{ persona: string | null }`
- `PUT /api/channels/:channelId/persona`
  - Body: `{ persona: string | null }` (`null` resets to default)
- `POST /api/channels/:channelId/reset`
  - Calls `clearChannelMemory(channelId)`
- `PATCH /api/config/providers` *(optional)*
  - Switch `LLM_PROVIDER` (`"gemini"` | `"groq"`) or `IMAGE_PROVIDER` (`"pollinations"` | `"gemini"`) at runtime

### Live Voice & Music Controls
- `POST /api/guilds/:guildId/voice/join` — Body: `{ channelId: string }`
- `POST /api/guilds/:guildId/voice/leave`
- `POST /api/guilds/:guildId/voice/stop` — Interrupts TTS/music & clears queue
- `POST /api/guilds/:guildId/voice/say` *(bonus)* — Body: `{ text: string }` (synthesizes via `synthesizeSpeech` and plays in VC!)
- `POST /api/guilds/:guildId/music/play` — Body: `{ query: string, channelId?: string }`
- `POST /api/guilds/:guildId/music/skip`
- `POST /api/guilds/:guildId/music/pause`
- `POST /api/guilds/:guildId/music/resume`
- `DELETE /api/guilds/:guildId/music/queue/:index` — Remove a queued track

### Live Logs / Events (WebSocket or SSE)
- `GET /api/events` (SSE or WebSocket)
  - Stream real-time events to the dashboard:
    - `voice:utterance` (`username`, `transcript`, `reply`, `sttMs`, `llmMs`, `ttsMs`)
    - `music:update` (`guildId`, `current`, `queue`, `paused`)
    - `bot:log` (live console feed)

---

## 5. Recommended Dashboard UI Pages

1. **Overview / Home**
   - Bot online badge, uptime, WebSocket ping, active LLM/Image/TTS providers, server selector dropdown.
2. **Voice & AI Controls**
   - Wake Word toggle + text input (defaults to `OK JARVIS`, quick "Reset to OK JARVIS" and "Disable" buttons).
   - Edge TTS Voice picker (dropdown of the 8 neural voices + "Test Voice" button).
   - Quick "Join VC / Leave VC / Stop Speaking" buttons + live speaking indicator.
   - Live Voice Transcript feed showing STT → LLM → TTS timing in real time.
3. **Music Player**
   - Now Playing card with thumbnail, title, duration, and requester.
   - Transport controls (**Pause / Resume**, **Skip**, **Stop & Clear**).
   - "Add Track" input (YouTube URL, search query, or direct audio URL).
   - Reorderable / removable Up Next queue list.
4. **Channel Personas & Memory**
   - Pick any text channel → view/edit its custom persona prompt, save, or reset to default.
   - "Clear Channel Memory" (`/reset`) button per channel.
5. **Logs & Diagnostics**
   - Live scrollable log viewer (STT/LLM/TTS timings, music events, errors).

---

## 6. Environment Variables

Existing bot `.env` variables (see `.env.example`):
```env
DISCORD_TOKEN=
DISCORD_CLIENT_ID=
GROQ_API_KEY=
GEMINI_API_KEY=
LLM_PROVIDER=gemini
IMAGE_PROVIDER=pollinations
TTS_VOICE=en-US-AndrewNeural
WAKE_WORD=OK JARVIS
```

Additional `.env` variables you'll want for the dashboard:
```env
DISCORD_CLIENT_SECRET=your_discord_oauth2_client_secret
DISCORD_REDIRECT_URI=http://localhost:3000/api/auth/callback
DASHBOARD_API_PORT=3001
DASHBOARD_API_SECRET=generate_a_random_32_byte_secret
SESSION_SECRET=generate_another_random_32_byte_secret
```

---

## 7. Quick Start for the Bot Code

```bash
npm install
npx tsc --noEmit
npm run dev
```

*(Note: on Windows with npm 11, approve install scripts for `ffmpeg-static`, `esbuild`, `protobufjs`, `@discordjs/opus`, and `yt-dlp-exec` if prompted — do **not** approve `msedge-tts`.)*
