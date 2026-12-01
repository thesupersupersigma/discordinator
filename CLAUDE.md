# discordinator — notes for Claude Code sessions

Localhost app that logs into Discord with the owner's user token and has an AI model (any provider in
`server/providers.ts`, cloud or local) reply as him in chosen channels. Owner: thesupersupersigma (always lowercase; never
use a real name anywhere — files, licenses, credits, output).

Read `brainstorm.md` first: it's the design doc and decision log. Task prompts live in `prompts/`
(gitignored).

## Layout
- `server/` — Node/TS server, **no runtime dependencies**. Runs directly with Node's type stripping
  (Node 22.18+, owner has Node 24), so server code must be *erasable* TS only: no enums, no parameter
  properties, no namespaces; imports use `.ts` extensions.
  - `discord.ts` REST + gateway client · `bot.ts` reply engine · `providers.ts` provider registry · `ai.ts` talks to them · `filter.ts`
    output filter · `thinking.ts` cuts out a model's thinking · `split.ts` several messages per reply · `media.ts` / `ffmpeg.ts` media understanding · `suspicion.ts` / `detectors.ts` message rules · `runs.ts` / `export.ts` run logs · `echo.ts` debug echo · `memory.ts` / `private.ts` server profiles, people notes and what stays out of them · `data.ts` / `wipe.ts` data folder, deleting ·
  `config.ts` config.json · `server.ts` HTTP API, SSE, static panel, CLI flags
- `shared/types.ts` — types shared by server and panel (no runtime code, no Node imports)
- `web/` — React 19 + Vite + `motion` + `lucide-react` panel, built to `dist/web`
- `dev/mock.ts` — offline harness (fake Discord, gateway, AI providers). Use it to test.

## Commands (owner is on Windows / PowerShell)
- `npm start` build panel + run on :7171 · `npm run dev` hot reload (API :7171 + Vite :5173)
- `npm run mock` same as start but against the fake Discord; connect with token `good-token`,
  inject messages with `curl "localhost:7999/fire?from=bob&text=hi&mention=1"` (`reply=1` = reply to
  the owner's last message; users: bob, alice, carl), read what was sent at `localhost:7999/`.
  `MOCK_DELAY_MS=3000` slows the model; `MOCK_BAD=1|2` makes it output a slur.
- `npm test` offline tests (`dev/test-queue.ts`, `dev/test-experiment.ts`, `dev/test-media.ts`, `dev/test-split.ts`, `dev/test-providers.ts`, `dev/test-debug.ts`, `dev/test-memory.ts`, `dev/test-reasoning.ts`, ~3 min); stop `npm run mock` first, they share :7999.
- `npm run typecheck` must pass before you commit.

## Rules
- **Git:** you may commit. Short one-line conventional messages (`feat: …`, `fix: …`, `refactor: …`).
  Never put a Claude session link in a commit. Never create git tags, never push, never rewrite history.
- Never read, print, log or commit `config.json` (holds the token and API keys) or any token/key.
- Keep the security model: server binds 127.0.0.1 only; Host/Origin checks; `X-DMCP: 1` header on
  POSTs; secrets never sent to the browser (`publicConfig`).
- Keep the safety rails: the n-word / blocked-word filter (on by default), `allowed_mentions:
  { parse: [] }` (no @everyone/@here/role pings), never replying to the owner's own messages.
- The system prompt text itself is the owner's to tune; don't rewrite his prompts' wording unless asked.
- Every log line or UI string must render untrusted Discord names/content as text, never HTML.
- When done, update `brainstorm.md` (dated notes, nothing deleted) and `README.md` if behaviour changed,
  and end with a short plain-English summary plus what you tested.
