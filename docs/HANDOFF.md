# Handoff

## What Changed

- Initialized TypeScript Node.js project scaffold on `main`.
- Added shared contracts in `src/types.ts` (`VoiceUtterance`, `SpeechHandler`).
- Created module stubs for `src/ai/`, `src/voice/`, `src/text/`, and bot entrypoint `src/index.ts`.
- Added collaboration files (`AGENTS.md`, `CLAUDE.md`, `.agents/rules/project.md`, `.env.example`, `.gitignore`).

## How to Test

```bash
npm install
npx tsc --noEmit
npm run build
```

## Next Steps

- **Person A (`feat/ai-and-text`):** Implement `src/ai/` (STT, LLM, TTS, `handleVoiceUtterance`) and `src/text/` (@mention / `#bot-test` replies, `/reset` command).
- **Person B (`feat/voice`):** Implement `src/voice/` (DAVE E2EE via `@snazzah/davey`, `joinVoiceChannel` with `selfDeaf: false`, audio capture/playback wired to `SpeechHandler`).
