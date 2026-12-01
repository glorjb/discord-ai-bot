# AGENTS.md — `discord-ai-bot`

## Project Overview

A 100% free AI Discord bot built with **Node.js + TypeScript** that supports both **text channels** and **voice channels** (with Discord DAVE E2EE support).

## Tech Stack

- **Runtime & Language:** Node.js, TypeScript (`tsx` for dev, `tsc` for build)
- **Discord & Voice:** `discord.js`, `@discordjs/voice`, `@snazzah/davey` (DAVE E2EE), `@discordjs/opus`, `prism-media`, `ffmpeg-static`
- **AI Services (Free Tier):**
  - **STT:** Groq (`groq-sdk`, `whisper-large-v3-turbo`)
  - **LLM:** Google Gemini (`@google/genai`, `gemini-2.5-flash`) or Groq (`llama-3.3-70b-versatile`) via `LLM_PROVIDER`
  - **TTS:** Microsoft Edge TTS (`msedge-tts`, e.g. `en-US-AndrewNeural`)
- **Config:** `dotenv`

## Folder Ownership

Two developers work in parallel on separate branches. Respect these boundaries to avoid merge conflicts:

- **Person A — AI Pipeline & Text Chat:**
  - `src/ai/` (`stt.ts`, `llm.ts`, `tts.ts`, `index.ts`)
  - `src/text/` (`index.ts`)
- **Person B — Voice Pipeline:**
  - `src/voice/` (`index.ts` and any voice helpers)
- **Shared (coordinate before editing):**
  - `src/types.ts` — shared TypeScript contracts
  - `src/index.ts` — bot entrypoint wiring text + voice together

## Shared Interfaces (`src/types.ts`)

```ts
export interface VoiceUtterance {
  guildId: string;
  channelId: string;
  userId: string;
  username: string;
  wavBuffer: Buffer;
  durationMs: number;
}

export type SpeechHandler = (utterance: VoiceUtterance) => Promise<Buffer | null>;
```

- `VoiceUtterance` is produced by `src/voice/` when a user finishes speaking and passed to the `SpeechHandler` provided by `src/ai/` (`handleVoiceUtterance`).
- `SpeechHandler` returns an MP3/audio `Buffer` to play back in the voice channel, or `null` to remain silent (e.g., noise-only or empty transcript).

## Discord Voice & DAVE E2EE Requirements

- Discord voice channels require **DAVE E2EE**, provided by `@snazzah/davey` (automatically detected by `@discordjs/voice` when installed).
- When joining a voice channel with `joinVoiceChannel`, **always set `selfDeaf: false`** so the bot can receive and decrypt user audio.
- Required gateway intents in `src/index.ts`:
  - `GatewayIntentBits.Guilds`
  - `GatewayIntentBits.GuildMessages`
  - `GatewayIntentBits.MessageContent`
  - `GatewayIntentBits.GuildVoiceStates`

## Development Workflow

- Always run `npx tsc --noEmit` (or `npm run build`) before committing.
- Never commit `.env` or API keys.
- Update `docs/HANDOFF.md` at the end of a work session so the other developer/agent has current context.
