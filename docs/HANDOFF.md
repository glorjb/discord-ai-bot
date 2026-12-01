# Handoff — Phase 2 Complete (`feat/ai-and-text`)

**Branch:** `feat/ai-and-text` (based on `main` commit `af4af78`)
**Owner:** Person A (`src/ai/` + `src/text/`)

## What Changed

- **Phase 1 (committed on `main`):**
  - Installed `@discordjs/opus` (verified `OpusEncoder` loads cleanly on Windows).
  - Configured `tsconfig.json`, `package.json` scripts (`dev`, `build`, `start`), `.gitignore`, `.env.example`.
  - Added collaboration docs (`AGENTS.md`, `CLAUDE.md`, `.agents/rules/project.md`, `docs/HANDOFF.md`).
  - Scaffolded `src/types.ts`, `src/ai/`, `src/voice/`, `src/text/`, and `src/index.ts`.
- **Phase 2 (on `feat/ai-and-text`):**
  - `src/ai/stt.ts`: `transcribeAudio(wavBuffer: Buffer): Promise<string>` using Groq (`whisper-large-v3-turbo`), filtering out empty, punctuation-only, and non-speech tag transcripts.
  - `src/ai/llm.ts`: `generateReply(channelId, username, message)` supporting Gemini (`gemini-2.5-flash`) and Groq (`llama-3.3-70b-versatile`) via `LLM_PROVIDER`, with rolling 15-message per-channel memory and conversational 1–3 sentence instructions. Also exports `clearChannelMemory(channelId)`.
  - `src/ai/tts.ts`: `synthesizeSpeech(text: string): Promise<Buffer>` using `msedge-tts` (`en-US-AndrewNeural` by default, overrideable via `TTS_VOICE`), returning an MP3 `Buffer` (`AUDIO_24KHZ_48KBITRATE_MONO_MP3`).
  - `src/ai/index.ts`: `handleVoiceUtterance(utterance: VoiceUtterance): Promise<Buffer | null>` running `STT -> LLM -> TTS` with per-stage millisecond timing logs.
  - `src/text/index.ts`: `registerTextHandlers(client)` replying on bot `@mention` or in `#bot-test` (ignoring bots), plus a `/reset` slash command (auto-registered on `ClientReady`) to clear per-channel memory.
  - `src/index.ts`: Wired `registerTextHandlers(client)` and `registerVoiceHandlers(client, handleVoiceUtterance)`.

## Exports Available for Step 5 (Person B — Voice Pipeline)

### Shared Types (`src/types.ts`)
- `VoiceUtterance`: `{ guildId: string; channelId: string; userId: string; username: string; wavBuffer: Buffer; durationMs: number }`
- `SpeechHandler`: `(utterance: VoiceUtterance) => Promise<Buffer | null>`

### AI Pipeline (`src/ai/index.ts`)
- `handleVoiceUtterance: SpeechHandler` — already passed into `registerVoiceHandlers(client, handleVoiceUtterance)` in `src/index.ts`. Takes a `VoiceUtterance` (WAV buffer), runs STT -> LLM -> TTS, and returns an MP3 `Buffer` to play back (or `null` if silence/noise).
- `transcribeAudio(wavBuffer: Buffer): Promise<string>`
- `generateReply(channelId: string, username: string, message: string): Promise<string>`
- `clearChannelMemory(channelId: string): void`
- `synthesizeSpeech(text: string): Promise<Buffer>`

### Voice Hook (`src/voice/index.ts`)
- `registerVoiceHandlers(client: Client, onSpeech: SpeechHandler): void` — currently a stub. Implement `/join` and `/leave` (or voice connection management) here, using `@snazzah/davey` (DAVE E2EE) and `joinVoiceChannel({ ..., selfDeaf: false })`, then invoke `await onSpeech(utterance)` when a user finishes speaking and play back the returned MP3 `Buffer` via `AudioPlayer`.

## How to Test Text Chat

1. Copy `.env.example` to `.env` and fill in:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `GEMINI_API_KEY` (if `LLM_PROVIDER=gemini`) and/or `GROQ_API_KEY` (if `LLM_PROVIDER=groq` or for voice STT)
2. Ensure **Message Content Intent** is enabled in the Discord Developer Portal for your bot.
3. Run typecheck / build:
   ```bash
   npx tsc --noEmit
   npm run build
   ```
4. Start the bot in dev mode:
   ```bash
   npm run dev
   ```
5. In your Discord server:
   - Mention `@YourBot hello` in any channel the bot can read, or send a message in `#bot-test`.
   - Ask a follow-up question to verify 15-message per-channel memory works.
   - Run `/reset` to clear memory for the current channel and confirm the bot forgets prior context.
   - Optionally switch `LLM_PROVIDER=groq` in `.env` and restart to test Groq (`llama-3.3-70b-versatile`).

## Next Steps

- Review and push `main` and `feat/ai-and-text` when ready.
- **Step 5 (Person B):** Branch `feat/voice` from `main` (or after merging `feat/ai-and-text`) and implement `src/voice/index.ts` against `SpeechHandler` and `VoiceUtterance`.
