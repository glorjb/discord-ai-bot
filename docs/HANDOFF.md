# Handoff — Step 5 Complete (`feat/wire-voice-ai`)

**Branch:** `feat/wire-voice-ai` (branched from `main` with `feat/ai-and-text` merged)
**Status:** Full text + live DAVE voice AI loop wired and building cleanly (`npx tsc --noEmit` & `npm run build` pass).

## What Changed

- **DAVE Voice Engine (`src/voice/`):**
  - `src/voice/wav.ts`: `pcmToWav()` wraps 48kHz 16-bit stereo PCM in a standard 44-byte RIFF WAV header for Groq Whisper STT.
  - `src/voice/index.ts`:
    - Joins voice channels with `selfDeaf: false` and `@snazzah/davey` DAVE E2EE support.
    - Subscribes to user speech (`EndBehaviorType.AfterSilence`, 900ms), decodes Opus via `prism-media` + `@discordjs/opus`, filters out `< 300ms` blips, and emits `VoiceUtterance` to the speech handler.
    - `playAudioBuffer(guildId, mp3Buffer)`: transcodes MP3 buffers to 48kHz stereo PCM via `ffmpeg-static` and plays them through `@discordjs/voice`'s `AudioPlayer`.
    - `isBotSpeaking(guildId)` & `stopPlayback(guildId)`: prevents self-looping by ignoring incoming audio while the bot is speaking and lets `/stop` interrupt playback immediately.
    - Exports `voiceSlashCommands` (`/join`, `/leave`, `/stop`).
- **Wake-Word Safeguard (`src/ai/index.ts`, `src/index.ts`, `.env.example`):**
  - Optional `WAKE_WORD` environment variable (default empty / off for easy testing) and per-guild runtime `/wakeword` command (`word` option to set a word or `"off"` to disable; omit to toggle).
  - When enabled, `handleVoiceUtterance` checks the Whisper transcript for the wake word before calling the LLM or TTS.
- **Unified Entrypoint & Slash Commands (`src/index.ts`, `src/text/index.ts`):**
  - Wired `registerVoiceHandlers` -> `handleVoiceUtterance` -> `playAudioBuffer` with `isBotSpeaking` guards.
  - Registers all five slash commands (`/join`, `/leave`, `/stop`, `/reset`, `/wakeword`) atomically on `ClientReady`.

## Final Setup

1. Copy `.env.example` to `.env` and fill in your credentials:
   ```env
   DISCORD_TOKEN=...
   DISCORD_CLIENT_ID=...
   GROQ_API_KEY=...
   GEMINI_API_KEY=...
   LLM_PROVIDER=gemini
   TTS_VOICE=en-US-AndrewNeural
   WAKE_WORD=
   ```
2. In the **Discord Developer Portal** for your application:
   - Under **Bot → Privileged Gateway Intents**, enable **Message Content Intent**.
   - Invite the bot with scopes `bot` and `applications.commands` and permissions: **View Channels**, **Send Messages**, **Read Message History**, **Connect**, and **Speak**.
3. Verify compilation:
   ```bash
   npx tsc --noEmit
   npm run build
   ```
4. Start the bot:
   ```bash
   npm run dev
   ```
   Confirm the console logs:
   - `Logged in as <BotTag>`
   - `[Bot] Registered slash commands: /join, /leave, /stop, /reset, /wakeword`

## Live Voice Channel & Text Testing

### Text Chat
1. Mention `@YourBot hello` in any channel or type in `#bot-test`.
2. Ask a follow-up question to confirm 15-message per-channel memory works.
3. Run `/reset` to clear memory for the current channel.

### Live Voice Chat (DAVE E2EE)
1. Join a voice channel in your Discord server and run `/join`.
   - The bot should join undeafened (`selfDeaf: false`) with DAVE E2EE active.
2. Speak a short sentence and pause (~1 second).
   - Check the terminal for `[AI] STT (...)`, `[AI] LLM (...)`, and `[AI] TTS (...) | Total: ...ms`.
   - The bot should speak its reply back in the voice channel without triggering itself.
3. Test safeguards:
   - While the bot is speaking, run `/stop` to interrupt playback immediately.
   - Run `/wakeword word:jarvis` (or `/wakeword` to toggle using the bot's name). Speak without saying the wake word — console should log `Wake word "..." not detected — ignoring utterance`. Then say `"Hey Jarvis, tell me a quick joke"` and confirm it replies.
   - Run `/wakeword word:off` to turn wake word back off.
4. Run `/leave` to disconnect cleanly from the voice channel.

## Next Steps

- Review `git log` and `git diff main..feat/wire-voice-ai`.
- Merge `feat/wire-voice-ai` into `main` and push to your remote repository once verified in a live voice channel.
