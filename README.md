# discordinator

A localhost control panel that lets **Claude** (Anthropic API) or a **Silk Compute** model reply in Discord as you. Paste your token, click the channels you want it to watch, pick a brain, hit play.

Everything is TypeScript: a zero-dependency Node server (`server/`) plus a React + Motion panel (`web/`).

> ⚠️ Automating a user account (a "self-bot") breaks Discord's Terms of Service and can get the account banned. Use an alt if you care about your main.

---

## Quick start (Windows)

Needs **Node 22.18+** (Node 24 recommended; it runs `.ts` files directly).

```powershell
cd C:\Users\thesupersupersigma\Desktop\project5\discordinator
npm install
npm start
```

`npm start` builds the panel and opens http://localhost:7171.

1. Paste your Discord token and hit **Connect**.
2. Pick a server on the left rail and click a channel (the eye lights up green = watched). DMs are under the 💬 button.
3. In **Brain**, pick Anthropic or Silk Compute, paste the API key, and hit **Test it**.
4. Hit the big ▶ button.

### Getting your token
Open Discord in a browser → `F12` → **Network** tab → click any channel → pick any request to `discord.com/api` → copy the `Authorization` request header. Treat it like a password: anyone with it is logged in as you.

---

## How it behaves

| Setting | What it does |
|---|---|
| **Reply when: Pinged** | Replies when someone @'s you, replies to one of your messages, or DMs you |
| **Reply when: Anything** | Replies to every message in watched channels (pair with cooldown + reply chance) |
| **Reply when: Manual** | Never on its own; use the ⚡ button on a watched channel |
| **Draft first** | AI writes a draft in the panel, you edit/send/toss it |
| **Send it** | AI sends straight away |
| **Cooldown** | Min seconds between sent AI messages per channel. Pings wait for it, they don't get dropped |
| **Reply chance** | Dice roll for ordinary messages in **Anything** mode. Pings, replies to you and DMs are always answered |
| **Context messages** | How many recent messages the model sees |
| **Tag on AI messages** | Optional suffix like `🤖` on every AI message |
| **Put tag on its own line** | Puts the tag on a new line, so line-start formatting like `-# sent by ai` (small grey text) works |
| **Fake typing** | Shows "is typing…" for a beat first |
| **Send as a reply** | Uses Discord's reply arrow on the triggering message |

| **Block the n-word** | On by default. Tells the model not to, and checks every AI reply (spacing, leetspeak, lookalike letters). A caught reply is retried once, then dropped. Toggle it in the **Filter** card |
| **Extra blocked words** | Your own list; same retry-then-drop behaviour |

The model can answer `SKIP` to stay quiet. It never replies to your own messages (no infinite loops) and `@everyone`/`@here`/role pings are always suppressed.

### When several people want an answer
Pings, replies to you and DMs queue up per channel while the AI is busy or cooling down (max 5 waiting, oldest dropped). Everyone waiting is answered in one generation, each with their own Discord reply, sent back to back with a short typing-sized gap. The cooldown is the gap between generations. In **Anything** mode, ordinary messages aren't queued. ■ empties the queue; ⚡ skips the cooldown.

### System prompts
**Personality** has two tabs. **Default** is used by every model without its own prompt. **This model** shows what the selected model uses: *Customize for this model* copies the default in so you can change it, *Reset to default* removes it.

Placeholders: `{username}`, `{where}`, `{channel}`, `{server}`.

### Providers
- **Anthropic** — `https://api.anthropic.com/v1/messages`, key from console.anthropic.com. Default model `claude-haiku-5-5` (fast and cheap).
- **Silk Compute** — OpenAI-compatible `https://api.silkcompute.com/chat/completions`, key from silkcompute.com. Default model `deepseek-v4.1-flash-1017-uncensored`.

**Model** is a searchable dropdown. It loads the provider's list once a key is saved (**refresh** re-fetches it); the last item lets you type a custom model ID.

---

## Commands & flags

```powershell
npm start                    # build panel + run on :7171 and open the browser
npm start -- --port 8080     # different port
npm start -- --no-open       # don't open the browser
npm run serve                # run without rebuilding the panel
npm run dev                  # hot-reload: API on :7171 + Vite on :5173
npm run typecheck            # tsc on server + web
npm test                     # offline tests for the reply queue and prompts (stop npm run mock first)
npm run mock                 # offline: fake Discord + fake AI (token "good-token"), see dev/mock.ts
```

Optional env vars (override config.json, never written to disk): `DISCORD_TOKEN`, `ANTHROPIC_API_KEY`, `SILK_API_KEY`, `PORT`.

### Secrets
By default your token and API keys live **in memory only** and are forgotten when the server stops. Turn on **Remember token & keys** to save them in `config.json` (gitignored). Non-secret settings (prompt, sliders, watched channels) are always saved there.

The server binds to `127.0.0.1` only and rejects requests from other origins/hosts, so random websites can't drive your account through it.

---

## Layout

```
server/
  server.ts    HTTP API + SSE + static panel, CLI flags
  discord.ts   Discord REST + gateway client (no deps; Node's built-in fetch/WebSocket)
  bot.ts       auto-reply engine: triggers, cooldowns, prompt building, drafts
  ai.ts        Anthropic + Silk Compute providers
  filter.ts    n-word / blocked-word output filter
  config.ts    load/save/validate config.json
shared/
  types.ts     types shared by server + panel
web/
  src/         React panel (App, components/, styles.css)
dev/
  mock.ts      offline test harness (fake Discord REST/gateway, Anthropic, Silk); uses a temp config
  test-queue.ts  npm test
brainstorm.md  design doc / decision log
CLAUDE.md      rules for Claude Code sessions (task prompts go in prompts/, gitignored)
```

License: GPL-3.0 (see LICENSE). © thesupersupersigma
