# Project Rules — `discord-ai-bot`

- Read `AGENTS.md` and `docs/HANDOFF.md` before making changes.
- Respect folder ownership:
  - Person A owns `src/ai/` and `src/text/`.
  - Person B owns `src/voice/`.
  - `src/types.ts` and `src/index.ts` are shared contracts — keep changes minimal and backward-compatible.
- Voice channels require Discord DAVE E2EE (`@snazzah/davey`) and joining with `selfDeaf: false`.
- Verify `npx tsc --noEmit` passes before committing.
- Never commit `.env` or secrets.
- Update `docs/HANDOFF.md` when completing a milestone or handing off work.
