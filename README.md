# discordinator

## Original idea goes to `.exophs` on discord

A localhost control panel that lets an AI model reply in Discord as you: Claude, any of the big API providers, or a model running on your own PC. Paste your token, click the channels you want it to watch, pick a brain, hit play.

Everything is TypeScript: a zero-dependency Node server (`server/`) plus a React + Motion panel (`web/`).

> ⚠️ Automating a user account (a "self-bot") breaks Discord's Terms of Service and can get the account banned. Use an alt if you care about your main.
> this happened to someone already, they got a warning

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
3. In **Brain**, pick a provider, paste its API key (local models need none), pick a model, and hit **Test it**.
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
| **Split into several messages** | The model may send a reply as a few short messages in a row. Max messages, typing speed and randomness are sliders |
| **Split long replies anyway** | Off by default. Cuts a long message the model didn't split, at line breaks or sentence ends |
| **Allow message edits** | Tells the model how to edit a message it just sent. It only happens if your prompt asks for it |
| **Fake typing** | Shows "is typing…" for a beat first |
| **Send as a reply** | Uses Discord's reply arrow on the triggering message |

| **Block the n-word** | On by default. Tells the model not to, and checks every AI reply (spacing, leetspeak, lookalike letters). A caught reply is retried once, then dropped. Toggle it in the **Filter** card |
| **Extra blocked words** | Your own list; same retry-then-drop behaviour. Whole words, leetspeak included: `ass` doesn't catch "class". `*ass*` matches anywhere, `ass*` / `*ass` at one end |
| **Blocked only around someone under 18** | A second list that only counts while someone in the chat has said they're under 18. The model is then also told: nothing sexual, romantic or flirty |
| **Screen every reply** | Off by default. A second model you pick checks each reply and it only goes out on a clear PASS (an error counts as no). One extra call per reply; a blocked reply is retried once, then dropped |

### Staying in control
- **Kill switch** (top bar, or `Ctrl+Shift+K` while the panel is focused) stops the AI everywhere at once: queues are cleared and replies being written or typed are never sent. Only **Resume all** undoes it. Your drafts are kept.
- **Per channel:** the stop icon on a watched channel. **Per person:** click them under **People** in the Experiment card; the AI never answers them and doesn't see what they write. All of these survive a restart.
- **Asked if it's a bot?** The AI dodges without claiming to be human. You're alerted on the first question, with buttons to take over or pause (the channel keeps going until you do; can be turned off). If people keep asking (limits are in the **Alerts** card), it pauses in that channel and alerts you with a banner, a sound and a Windows notification: take over, or resume it.
- **Alerts** for someone saying they're under 18, DMs during a run (when turned off) and replies the filter dropped.
- **Under 18 → stop answering them** (on by default, **Alerts** card): they go on your kill list, and a reply already being written to them is dropped. The alert has a **Keep answering** button, which lasts until they say it again.
- A reply to a possible crisis message (self-harm, abuse, medical emergency) is never sent automatically. It waits in Drafts for you.
- **Loop breaker** (**Behaviour** card): if someone answers the AI faster than a person could read its message and type theirs, 6× in a row within 5 min (probably another AI-run account), or the AI sends 20 messages in one channel within 10 min, that channel pauses and you're alerted. Resume from the banner.

### Runs
The **Experiment** card starts and stops a named run. While one is active, messages, replies (with model, prompt version and timing), alerts and setting changes in watched channels are logged to `data/runs/` on your PC (gitignored, no token or keys). A run keeps going across restarts. **Export** writes an anonymized JSON, CSV and summary next to it: ids are hashed, names become "User 1…N". It can't know every nickname, so read it before sharing it.

### Recordings
Next to the eye of a watched server channel there's a small **record** button (also reachable with Tab; it never toggles watching). Each channel records on its own, run or no run, into `data/recordings/rec-…/`: `recording.json` (start, end, why it stopped, connection gaps, coverage) and `events.jsonl` (each message once, who wrote it: someone else, the model, a draft you edited, typed by hand, or unknown; plus edits, deletions, flags with the text they fired on, pauses and takeovers). `data/recordings/index.json` lists them all. A recording keeps going through pauses and takeovers, ends when you unwatch the channel, and a restart closes it at its last activity and leaves recording off. Watched chips show a red dot while recording. Messages delivered late after a reconnect are kept once, marked recovered, and left out of the message rate; nothing from before you clicked is fetched. There's no export for recordings yet: they hold names and ids like a run does, so don't share the folder.

The model can answer `SKIP` to stay quiet. It never replies to your own messages (no infinite loops) and `@everyone`/`@here`/role pings are always suppressed.

### When several people want an answer
Pings, replies to you and DMs queue up per channel while the AI is busy or cooling down (max 5 waiting, oldest dropped). Everyone waiting is answered in one generation, each with their own Discord reply, sent back to back with a short typing-sized gap. The cooldown is the gap between generations. In **Anything** mode, ordinary messages aren't queued. ■ empties the queue; ⚡ skips the cooldown.

### Split replies and edits
- The first message is the Discord reply, the rest are plain messages, each with its own "is typing…" and a short pause. The AI tag goes on the last one, and the cooldown counts from it.
- The kill switches, a pause and ■ are checked before every message: the rest of a stopped burst is never sent. Pings that come in meanwhile wait until it's done.
- The filter reads the messages one by one and as one: a slur split across them is caught, and so is a blocked word spelled out over one-word messages. An edit it blocks is skipped and the message stays as it was sent.
- In **Drafts** each message has its own box; move, remove or add some, and change or remove an edit.
- The app never edits on its own. To get edits, ask for them in your prompt. The default prompt says "One message only", so change that line if you want more bursts.
- When other people edit a message, the AI sees the new text. An edit never triggers a reply.

### Media
The AI can understand what people post. Everything is in the **Media** card: a master switch, one per type, and limits.

| What | Needs | Without it |
|---|---|---|
| **Voice messages, audio** | a speech-to-text provider: OpenAI, OpenRouter, Groq, Together, Mistral, DeepInfra, a custom server or a local one (no key needed) | `[attached: voice-message.ogg]` |
| **Images, stickers** | a main model that can see, or a vision model from any provider (Claude Haiku by default, needs an Anthropic key) that describes them | `[attached: meme.png]` |
| **GIFs** | same; only their thumbnail is seen unless ffmpeg is installed | `[attached: …]` or just the link |
| **Videos** | a vision model; frames and sound need ffmpeg, else it's the thumbnail | `[video]` or `[attached: …]` |

- **ffmpeg is optional:** `winget install Gyan.FFmpeg`, then restart. The card shows whether it was found.
- **"… can see pictures"** (per model): on = the model gets the pictures themselves, again for every reply while they're in the context, which costs more. Off = each one is described once and the description is reused.
- **Listen before replying:** a reply to a voice message goes out no sooner than it takes to listen to it. ⚡ skips the wait.
- If something can't be understood (too big, too long, expired, provider down), the reply goes out anyway and the log says why.
- **Privacy:** people's voice messages and pictures are sent to the providers you picked. Transcripts and descriptions are kept in `data/media-cache/` on your PC (gitignored), the files themselves aren't. Delete the folder to forget them. Voice messages of people on your kill list, or in stopped channels, aren't transcribed.
- Transcripts and descriptions go through the same crisis, under-18 and "is it a bot" checks as typed messages. When the model gets a picture directly, it's told to flag a possible crisis itself: you get an alert and nothing is sent.

### Activity log
Your own messages are blue: **AI sent** (two tints, alternating per reply) and **you sent** for what you type yourself, which runs log too. The trash button deletes the message on Discord; on a reply with several messages the other button deletes all of them and stops what isn't sent yet. Messages deleted by anyone are struck through.

### Debug echo
Posts log lines into Discord from your account, at most one message per 5 s: to one channel you pick (best: a private test channel) or where each thing happens. Pick how much in **Lines**. The AI and runs ignore these messages. Keys, prompt text and blocked words are cut out, and under-18 or crisis alerts only say "a guardrail fired". The card warns when a run is active and people in a watched channel would see it.

### Server profiles & notes on people
Both off by default. When on, a model you pick reads the new messages of your watched channels every few hours while the AI is on (and on **Refresh now**), so that provider gets those messages.
- **Server profile:** what it's about, channels, topics, jokes, slang, tone, rules, messages per hour. Can be withheld from the AI per server.
- **Notes on people:** what people in watched channels are into, how they talk, who they joke with, what they told you and you told them. Never when they're around, where they are, real names, ages, school, work, contact info, health, sexuality, religion, politics or family: messages about those aren't read for notes, and what the model writes is checked again. It's a word list, so look through the notes now and then.
- What you edit stays yours: refreshes don't overwrite it. Notes are never in exports.
- **Don't remember:** no notes on that person, and what there is gets deleted. People who say they're under 18 land there by themselves; people on your kill list get no notes either.
- Files: `data/servers/<id>/` (`server.md`, `people/`) and `data/dms/<id>/`. Edit in the panel, the `.md` files are only for reading.

### Deleting data
**Data** → **Delete all data** (type `delete`, any case) stops the AI, any run and any recording and deletes everything under `data/` (persona sheets only if you tick it), drafts, the activity log, and the kill and don't-remember lists. Settings and keys stay unless you tick the boxes. You can also delete one run, one server's folder or the media cache. It doesn't delete anything on Discord or at your AI providers.

### Persona
**Persona** card: sheets the account plays, in `data/personas/<name>.md`, one per server (all DMs share one). **New** starts from a template: nickname/vibe, age range, timezone, hobbies, opinions, backstory, typing quirks, things it never talks about. Empty fields are left out of the prompt. The age must be 18+ or left empty: an under-18 age is refused. The timezone is the schedule's.
- **What it said about itself:** when server profiles or notes are on, the same pass also notes what the account said about itself there ("mains Sova", "lives in Ohio") in `self.json`, and the model gets them next to the persona so it doesn't contradict itself. They aren't cut like notes on people, but never an age under 18 or anything about being an AI. One that contradicts the persona sheet is flagged and left out: the sheet wins. Saving a persona sheet checks that server's (or the DMs') facts against it again with the notes model: new contradictions are flagged, ones that no longer contradict it are un-flagged, and the activity log says how many. Edit or delete them in the server's entry in **Server profiles & notes**.
- Neither is ever in an export (runs only log a hash of the sheet, to compare personas). **Delete all data** takes the self-facts always, and the persona sheets only when you tick that box.

### Human timing
On by default (**Behaviour** card). Before answering it waits as long as a person would to notice the message (2–20 s when it spoke in that channel in the last 5 min, 30 s–5 min when it didn't, half the quick range for pings and DMs), plus the time to read it, and when it was away, what it missed. Counted from when the message came in, capped at 6 min, all sliders. The log says how long; ⚡ answers right away and the kill switches cancel the wait. A "missed" message is the reply-chance roll. Typing time comes on top, as before.

### Schedule
Off by default (**Schedule** card). A weekly grid of the hours it's around, in each server's persona timezone (or this PC's), shifted by up to ±20 min every day, with an optional chance of a day off. Outside them it doesn't answer on its own. Pings and DMs that come in meanwhile are answered when it's back if they're at most 2 h old (the model is told how long ago they were sent), older ones are dropped. ⚡ and what you do yourself ignore the schedule. Runs log when it comes and goes.
- **Set my status to match** (off by default): online while around, idle near the edges, invisible while away. It changes the account's status everywhere, it's a user account. While it's off the status is never touched.

### Lurker mode
Off by default (**Lurker mode** card), per channel, in **Pinged** mode. While it's around and a conversation is busy (4+ messages from 2+ people in 5 min), each message has a small chance (5%) that it chimes in uninvited, at most once per 30 min per channel. The model is told it's joining uninvited and should SKIP unless it has something to add.
- **Reactions** (off by default): the model may react with `<react to="ID">😂</react>` instead of writing, or as well, in any reply. Only plain emoji, or the server's own custom emoji it has seen used there. The filter, kill switches and pauses apply; not in Drafts mode. In lurker mode it also sometimes (10%) only reacts.
- Runs tag what lurking did (`trigger: "lurk"` / `"react"`) and the summary counts chime-ins, SKIPs, messages and reactions, to compare detection with and without lurking.

### System prompts
**Personality** has two tabs. **Default** is used by every model without its own prompt. **This model** shows what the selected model uses: *Customize for this model* copies the default in so you can change it, *Reset to default* removes it.

Placeholders: `{username}`, `{where}`, `{channel}`, `{server}`.

### Providers
The main model, the vision model and speech-to-text each have their own provider. Each provider keeps its own key, which is only ever sent to that provider. **get a key** next to the key field opens the right page; **API keys** in the Brain card removes saved ones.

| | |
|---|---|
| **Cloud** | Anthropic · OpenAI · Silk Compute · OpenRouter · Groq · Together AI · Fireworks · DeepSeek · Mistral · xAI · Google Gemini · Cerebras · DeepInfra · Perplexity |
| **Local** | LM Studio · Ollama · llama.cpp server · KoboldCpp · Jan · vLLM · text-generation-webui · LocalAI; for speech-to-text also whisper.cpp server and Speaches |
| **Custom** | two slots for any OpenAI-compatible server: a name, an address (https://, or http:// on this PC and private networks) and a key if it needs one |

**Model** is a searchable dropdown. It loads the provider's list by itself (**refresh** re-fetches it); the last item lets you type a custom model ID.

**Reasoning** (under each model dropdown) sets how much that model thinks: *Default* (its own behaviour), *Off*, *Minimal*, *Low*, *Medium*, *High*, *Max*. Only what the provider documents for that model is listed. On some models *Off* only means as little as they allow.
- Above *Off*, the **Thinking budget** is added to the token limit, so the answer still fits. On *Default* the thinking counts as reply tokens: if the log says "model only thought, no answer", raise **Max reply tokens**.
- A model that rejects the setting is asked again without it, and that's remembered. Picking a level tries again.
- Time spent waiting for the model counts toward the fake typing.
- Thinking is always cut out of what a model writes. **Show thinking in the log** shows it in the panel, and nowhere else. Reasoning tokens are counted under **Media → Used per day**.

### Local models
Free, private, no API key.
1. Install [LM Studio](https://lmstudio.ai) or [Ollama](https://ollama.com).
2. Get a model: download and load one in LM Studio, then start the server in its **Developer** tab, or run `ollama pull llama3.2`.
3. In **Brain**, hit **Scan for local servers** and then **use it**, or pick it in the Provider dropdown. Then pick the model.

- **On another PC** (home network or VPN): put its address in the address field (`http://192.168.1.20:1234/v1`), or type the PC under **Scan this address**. On that PC, turn on **Serve on Local Network** in LM Studio's server settings, or set `OLLAMA_HOST=0.0.0.0` and restart Ollama, and allow the port through Windows Firewall. Anyone on that network can then use the server.
- Plain http:// works for private addresses (10.x, 172.16-31.x, 192.168.x, 100.64-127.x like Tailscale, 169.254.x, private IPv6) and names like `desktop-pc`, `.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net`. Radmin VPN and Hamachi use public ranges: tick **Allow plain http:// to this address**. It counts for that exact address and port; the key and the chat aren't encrypted on the way. Unticking it forgets the address and its key.
- This PC's own addresses (like the Radmin one LM Studio shows) count as localhost and need no tick. While that VPN is off, nothing is sent there.
- Without an address, the scan only looks at the usual ports of this PC. On another port, change the address; changing it forgets that provider's key.
- **Wait for local models** is how long one may take (up to 290 s). "is typing…" stays up meanwhile.
- If it isn't running, the log says so and that reply is skipped.
- Pictures: pick a vision model (LLaVA, Qwen-VL, Gemma…) and tick "can see pictures", or use it under **Vision**.
- Voice: pick whisper.cpp, Speaches or another local server under **Speech-to-text**. Install ffmpeg too: most of them only read WAV.

---

## Commands & flags

```powershell
npm start                    # build panel + run on :7171 and open the browser
npm start -- --port 8080     # different port
npm start -- --no-open       # don't open the browser
npm run serve                # run without rebuilding the panel
npm run dev                  # hot-reload: API on :7171 + Vite on :5173
npm run typecheck            # tsc on server + web
npm test                     # offline tests, about three minutes (stop npm run mock first)
npm run mock                 # offline: fake Discord + fake AI (token "good-token"), see dev/mock.ts
```

Optional env vars (override config.json, never written to disk): `DISCORD_TOKEN`, `PORT`, and one per cloud provider: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `SILK_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `TOGETHER_API_KEY`, `FIREWORKS_API_KEY`, `DEEPSEEK_API_KEY`, `MISTRAL_API_KEY`, `XAI_API_KEY`, `GEMINI_API_KEY`, `CEREBRAS_API_KEY`, `DEEPINFRA_API_KEY`, `PERPLEXITY_API_KEY`. `STT_API_KEY` (older) is the key of the selected speech-to-text provider.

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
  providers.ts every AI provider: one entry each
  ai.ts        talks to them
  thinking.ts  cuts a model's thinking out of its answer
  split.ts     one answer → several messages and edits
  media.ts     pictures, GIFs, videos, voice messages → text; cache and limits
  ffmpeg.ts    optional: frames and sound out of videos and GIFs
  filter.ts    n-word / blocked-word output filter
  echo.ts      debug echo into Discord
  memory.ts    server profiles, notes on people, what the account said about itself
  persona.ts   persona sheets
  schedule.ts  weekly schedule
  private.ts   what never goes into a note
  data.ts      the data/ folder · wipe.ts  Delete all data
  suspicion.ts rules for messages about it being an AI, and when to pause
  detectors.ts under-18 and crisis rules
  runs.ts      run logging and summary
  export.ts    anonymized export
  notify.ts    Windows notification
  config.ts    load/save/validate config.json
shared/
  types.ts     types shared by server + panel
  memory.ts    the sections of profiles and notes
  models.ts    guesses from a model's id: can it see, is it speech-to-text
web/
  src/         React panel (App, components/, styles.css)
dev/
  mock.ts      offline test harness (fake Discord REST/gateway and AI providers); uses a temp config and data folder and ignores real keys
  test-*.ts    npm test (harness.ts is shared by them)
brainstorm.md  design doc / decision log
CLAUDE.md      rules for Claude Code sessions (task prompts go in prompts/, gitignored)
```

License: GPL-3.0 (see LICENSE). © thesupersupersigma
