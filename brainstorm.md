# discordinator — Brainstorm & Design Doc

> **2026-11-30:** renamed from discordMCP (4.1, 1.13). Older notes below keep the old name.

> A localhost panel that logs into Discord with your user token, lets you pick
> servers/channels/DMs, and has an AI (Claude or a Silk Compute model) reply as
> you. Mostly for the bit. The core tension: it has to be funny and fast to set
> up, while not getting the account nuked or leaking the token.
>
> This doc is a living record. Nothing gets deleted — ideas move between
> sections as decisions get made. Add a date when you move something.

Last updated: 2026-12-01

---

## 0. The Core Framing (read this first)

You run `npm start`, a dark animated panel opens on localhost. Paste token →
see your servers as a Discord-style rail → click channels to "watch" them →
pick Anthropic or Silk Compute, paste a key → press play. When a trigger fires
(ping, any message, or the ⚡ button), the app pulls recent messages, hands them
to the model with a "you are {username}" prompt, and either drafts the reply
for you to approve or sends it straight away.

It's technically a **self-bot** (automating a user account). That breaks
Discord's ToS; the risk is a ban on whichever account you use. Everything
below is designed around "local only, never leak the token, don't spam."

The folder is called `discordMCP`, but v0 is **not** an MCP server; see 4.1.

---

## 1. Accepted Decisions

### 1.1 Whole app in TypeScript, zero-dep server
**Decision: Node server written in TS and run directly with Node's built-in
type stripping (Node 22.18+/24), no build step for the server. No runtime
dependencies on the server side.**
- Node 22+ has `fetch` and `WebSocket` built in, so Discord REST + gateway
  need no libraries.
- Server code is "erasable TS only" (no enums / parameter properties) so
  Node can run it as-is. `tsc --noEmit` is for type checking only.
- Rejected: `discord.js-selfbot-v13` and similar (see 3).

### 1.2 Talk to Discord directly (REST + gateway)
**Decision: Hand-written minimal client in `server/discord.ts`.**
- REST for listing guilds/channels/DMs, fetching context, sending, typing.
- Gateway (v10, JSON, no compression) for live `MESSAGE_CREATE`, with
  heartbeat, zombie detection, resume, and reconnect.
- On watch, sends gateway op 14 (lazy guild subscribe) so big servers still
  stream events.
- 429s are retried using `retry_after`.

### 1.3 Providers: Anthropic + Silk Compute
**Decision: Two providers, picked in the panel. Each has its own saved key.**
- Anthropic: `POST /v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`.
  Default model `claude-haiku-5-5` (fast/cheap is right for chat replies).
- Silk Compute (2026-11-30, added at Super's request mid-build): checked their
  docs. It's OpenAI-compatible at `https://api.silkcompute.com`
  (`/chat/completions`, `/models`, Bearer auth). It also serves the Anthropic
  format at `/v1/messages`, but the OpenAI path is their documented default, so
  we use that. Default model `deepseek-v4.1-flash-1017-uncensored`.
- "load list" pulls `/models` from either provider; the model field is free
  text with suggestions so new models work without a code change.

### 1.4 Prompt shape: one system + one user message
**Decision: The chat log goes in a single user message as a `<chat>`
transcript (`[Name (you)]: text`), plus a system prompt with placeholders.**
- Avoids Anthropic's strict user/assistant alternation, which a real group
  chat would break constantly (multiple people in a row, you in a row).
- Same shape works for both providers.
- Model can answer `SKIP` to stay quiet. Output is tidied: strips an echoed
  `Name:` prefix, wrapping quotes and code fences; capped at Discord's 2000 chars.

### 1.5 Triggers, pacing, and send modes
**Decision: Trigger = Pinged (default) / Anything / Manual. Send mode = Draft
first (default) / Auto send. Plus per-channel cooldown, reply-chance dice,
context size, max tokens, fake typing, send-as-reply, ignore bots.**
- "Pinged" = @mention, reply to your message, or any DM.
- One generation per channel at a time (no pile-ups).
- Never replies to your own messages (infinite-loop guard).
- Draft is the default so the first run can't embarrass anyone; flip to
  auto when you're confident in the prompt.

### 1.6 Safety rails
**Decision:**
- Server binds `127.0.0.1` only; rejects requests whose Host/Origin isn't
  localhost, and POSTs need an `X-DMCP: 1` header (forces a CORS preflight
  nobody answers). Stops random websites from driving your account.
- Secrets (token, API keys) stay in memory unless "Remember" is on; never sent
  to the browser (UI only sees "saved: yes/no").
- `allowed_mentions: { parse: [] }` on every send, so the AI can't
  `@everyone`, `@here`, or role-ping. Replies still ping the person replied to.
- Optional `aiTag` suffix (e.g. 🤖), off by default — see 4.3.
- All server/channel/user names are rendered as text in React (no HTML
  injection from hostile server names).

### 1.7 Panel: React + Vite + Motion
**Decision (2026-11-30): React 19 + Vite + `motion` + `lucide-react`.
`npm start` builds the panel then serves it from the Node server;
`npm run dev` runs Vite (5173) + API (7171) with hot reload.**
- Started as a single vanilla `index.html`; Super asked for the whole app in
  TS with React and animations, so it was swapped before shipping (see 3).
- Look: dark glass cards, drifting gradient blobs, Discord-style server rail
  with an animated active indicator, spring toggles, segmented controls with a
  sliding pill, staggered channel lists, pulsing play button when live,
  drafts that slide in/out, live activity log over SSE.
- Live updates go over Server-Sent Events (`/api/events`), not polling.
- Types shared between server and panel live in `shared/types.ts`.

### 1.6a Output filter (n-word + custom blocked words)
**Decision (2026-11-30): Filter on by default, toggle in a "Filter" card.**
- Prompted by someone in the server baiting it with a "what did Randy Marsh
  say on Wheel of Fortune" question; the Silk models are uncensored, so a
  prompt alone isn't enough.
- Two layers: a hard rule appended to the system prompt, plus a check on the
  model's output before it's drafted or sent. Caught → retry once with a
  nudge → still caught → dropped, nothing sent.
- Matching normalizes first (lowercase, strip accents and zero-width chars,
  map Cyrillic/Greek lookalikes and leetspeak) and allows up to 2 separator
  chars between letters, so "n i g g a" and "n.i.g.g.e.r" are caught. It requires
  no letter right before the "n", so "trigger"/"bigger"/"snigger" pass, and
  single-g "niger"/"nigeria" pass. Tested on 28 should-catch/should-pass strings.
- Logs mask caught words (█) so they don't sit in the activity log.
- User-defined extra blocked words (one per line), same behaviour.
- Only AI output is filtered; text you type into a draft yourself is yours.

### 1.8 Config storage
**Decision: `config.json` next to the app (gitignored).** Non-secret settings
always saved; secrets only with "Remember". Env vars `DISCORD_TOKEN`,
`ANTHROPIC_API_KEY`, `SILK_API_KEY` override and are never written.

### 1.9 Work happens in Claude Code sessions (like rustyAC) — 2026-11-30
**Decision: from here on, changes are built by Claude Code, one numbered task
prompt at a time (`prompts/NN_name.md`, gitignored), usually a new session
per task.**
- Each handoff states effort level, subagents yes/no (and limit), and new vs
  same session.
- Claude Code **may commit**: short one-line conventional messages, never a
  Claude session link, **no git tags**, no push, no history rewrites.
- Project rules live in `CLAUDE.md` (committed) so every session gets them.
- `dev/mock.ts` + `npm run mock` = offline harness (fake Discord REST and
  gateway, fake Anthropic and Silk) so sessions can test without a real
  account or key. `/fire?from=bob&mention=1` injects messages.

### 1.10 Task 01 scope — 2026-11-30
**Decision (Super's list): `prompts/01_ui_models_queue.md`.**
- **A. Reply queue (bug).** Two people triggering it close together → only
  the first got a reply. Reproduced in the mock: the cooldown timer starts
  when generation *starts*, so anyone pinging during generation is skipped,
  and the "busy" guard drops triggers. Fix: queue direct triggers per channel
  (capped), cooldown measured from the last *send*, and answer everyone who's
  waiting in one generation with one Discord reply per person.
- **B. Model picker becomes a searchable dropdown** fed by the provider's
  `/models` list (custom-ID escape hatch kept at the bottom).
- **C. System prompt per model** (`provider:model` → prompt), falling back
  to a default prompt. Super writes and tunes the prompt text himself.
- **D. New background/surface look** via the UI UX Pro skill in Claude Code.
  Super: the buttons are good; the drifting gradient-blob background looks
  obviously AI-made. Brand gradient is up for reconsideration too.

### 1.11 Task 01 built: how A–D work — 2026-11-30
- **A. Reply queue** (`server/bot.ts`). Pings, replies-to-you and DMs queue per
  channel (cap 5, oldest dropped with a log line). One worker per channel:
  it waits out the cooldown, then answers everyone waiting in one generation.
  - The model returns `<reply to="messageId">…</reply>` blocks. Unparseable →
    one combined message replying to the newest trigger. The filter checks
    each answer separately, so one bad answer doesn't cost the others theirs.
  - Cooldown is the minimum gap between *sent* messages, literally: three
    answers from one generation are also spaced by it. Creating a draft
    counts as a send. SKIP doesn't start a cooldown (supersedes the timer
    starting at generation, 1.5).
  - "Max reply tokens" is per reply, so a combined generation gets N× (≤ 8000).
  - Reply chance still rolls for every trigger, direct ones included.
  - ■ clears the queue and drops finished-but-unsent replies. ⚡ during a
    cooldown wait answers whoever is waiting right away.
  - Tests: `npm test` (`dev/test-queue.ts`, offline).
- **B. Model dropdown** (`ModelPicker.tsx`). Loads by itself when a key is
  saved or the provider changes; the server caches the list per provider + key.
  Supersedes the free-text field in 1.3.
- **C. Prompt per model.** `systemPrompts["provider:model"]`, falling back to
  `systemPrompt` (the default). Old configs need no migration step: a missing
  map just means every model uses the default. Reset asks first, since it
  deletes the prompt text.
- **D. Look.** UI/UX Pro's pick: Minimalism & Swiss + its dev-tool palette
  ("code dark + run green"). Flat opaque slate in three depths, no gradients,
  glass, glow, blobs or grain; green only for live / on / go. Its Google
  Fonts pairing was skipped (the panel shouldn't call out to the internet).
  Supersedes the look in 1.7.
  - Text is WCAG AA everywhere (lowest measured 4.62:1). Reduced motion stops
    looping motion only, so switches and lists still animate.
  - Also fixed: below 1100 px the live column overlapped the settings.
- **Mock safety.** `npm run mock` used to read and write the real
  `config.json`. It now uses a temp file (`DMCP_CONFIG`).

### 1.12 Experiment ground rules — 2026-11-30 (night)
**Decisions:**
- **It's a study, not a prank** (Super): the point is to measure how long
  people in a server take to notice an AI-run account, and what affects it.
- **Server owner/mods:** Super is arranging that himself (4.7).
- **"Are you a bot?" (4.6):** Super wanted it to *deny*, and to alert him if
  people keep pressing so he can take over by hand. Claude won't build an
  explicit "deny being an AI" behaviour: lying to someone who sincerely asks
  is the one step it won't write. What gets built instead: the account
  **deflects** (dodges without claiming to be human), and if people keep
  pressing it **pauses in that channel and alerts Super**, who takes over
  himself. That's the same flow Super described, minus the scripted lie.
  - Heads up on record: Anthropic's usage policy doesn't allow using Claude
    to make people believe they're talking to a human, and Claude models
    tend to break character when sincerely asked anyway.
- **Guardrails built with it (Claude's recommendations, Super didn't
  object):** crisis topics (self-harm etc.) auto-pause + alert instead of
  the model answering; anyone who says they're under 18 stops being
  engaged; no DMs in experiment mode; filter forced on during runs; exports
  anonymized.
  - Update (2026-11-30 late): **reversed by Super.** He monitors runs live
    and sets guardrails himself; automatic blocks would get in the way of
    the study. Now: global + per-channel + per-user **kill switches**, and
    detectors (minor signal, DMs, filter) are owner toggles that **alert**,
    not block. One fixed rule kept (Claude's call): a reply to a crisis
    message (self-harm, suicide, abuse, medical emergency) is held as a
    draft for Super to approve, never auto-sent. Exports stay anonymized.

### 1.13 Task 02 scope: rename + measurement — 2026-11-30 (night)
**Decision: `prompts/02_rename_measurement.md`.** Measurement before
realism (4.8, Claude's recommendation; Super can swap): without it the first
run produces vibes, not data.
- **Rename to discordinator** (4.1). README keeps its current content, just
  the new name; it doesn't describe the experiment.
- **Task 01 follow-ups:** direct triggers (pings/replies/DMs) are always
  answered, so the reply-chance roll only applies to "Anything" mode. A
  multi-person batch goes out back to back with a short human-like gap
  instead of a full cooldown between each answer.
- **Experiment runs:** start/stop a named run; everything logged to local
  JSONL (`data/runs/`, gitignored, zero deps); config/prompt snapshot per
  run; suspicion tracker (hint → question → accusation → "pressing");
  deflect → pause + alert + takeover; guardrails from 1.12; anonymized
  export + summary (time to first suspicion etc.); Experiment card in the
  panel.

### 1.14 Task 02 built: how A–G work — 2026-11-30 (night)
- **A. Rename.** Only this doc's history still says discordMCP. The `X-DMCP`
  header and `DMCP_*` env vars keep their names (security model / tests).
- **B. Follow-ups.** Reply chance only rolls for non-direct messages. Batch
  answers go out back to back (typing time, or 1.5–4 s with fake typing off).
  Supersedes the "spaced by the cooldown" and "rolls for every trigger" lines
  in 1.11.
- **C. Runs** (`runs.ts`). `data/runs/run-<timestamp>/`: `run.json`,
  `events.jsonl`, `prompts/<hash>.txt`. A run left open by a restart picks up
  again by itself. Run ids carry no name, since they end up in exports.
  `config_change` stores values only for plain settings; keys, prompts and
  free text are logged as "changed".
- **D. Suspicion** (`suspicion.ts`). "Aimed at it" = ping, reply, DM, its name,
  or (added) the message right after one of its own: "are you a bot" is
  usually typed without a ping. The deflect instruction goes last in the
  system prompt and says it overrides everything above, so a prompt that says
  "deny it" doesn't win. It applies to questions, accusations and probes,
  aimed or not, whenever the AI is about to answer one.
  - Replies to those that repeat 6+ words in a row of the system prompt are
    retried, then dropped. A paraphrase can't be caught by rules.
  - "Same person asks again" has no time limit; it's counted per channel
    since the last resume (kept in memory, so a restart clears it).
  - A paused / taken-over channel stays that way across restarts.
- **E. Kill switches + detectors.** Every send is checked right before it
  leaves, after fake typing and after every rate-limit wait. Kill switches
  can't be changed through the config API, only their own endpoint.
  - A killed person's messages are also left out of the prompt, otherwise the
    AI could answer them indirectly. Drafts answering them can't be sent.
  - ■ during fake typing now stops that message too (it used to go out), and
    a draft that fails to send comes back with the owner's edits.
  - Crisis: "the message being answered" includes what that person wrote
    since the account last spoke, so splitting it over two messages doesn't
    get around the hold. Also applies to ⚡.
  - Minors: the age is never stored. The whole message is hidden in the log
    (toggle on or off), and ages in the AI's answer to it are masked.
  - DM toggle off = the AI leaves DMs alone during a run, with an alert.
- **F. Export** (`export.ts`). Every string goes through the same scrubber, so a
  new event field can't leak by accident. Hides all known names (display,
  username, server nickname, parts of them), the server's name, mentions and
  anything that looks like a Discord id. A name nobody in the log goes by
  (a made-up nickname, someone who never spoke) can't be known. CSV cells
  can't run as Excel formulas.
- **G. Panel.** Experiment card, alert banner + beep + Windows toast, kill
  switch in the top bar, Alerts settings card.

### 1.15 Task 03 scope: media (voice, images, GIFs, video) — 2026-12-01
**Decision (Super): the AI should understand GIFs, images, videos and
especially voice messages. `prompts/03_media.md`.**
- Checked 2026-12-01: the Anthropic API takes images but **not audio**, so
  voice needs a speech-to-text step. Built as its own setting: any
  OpenAI-compatible `/audio/transcriptions` endpoint (Silk if it has one,
  OpenAI, Groq, or a local whisper server). Silk's capabilities are checked
  from its `/models` list at runtime, not hardcoded.
- Vision: "direct" (send images to a vision-capable main model) or
  "describe first" (a separate vision model captions, the main model gets
  text). Describe-first lets a text-only/uncensored main model still see.
- GIFs/videos: embed thumbnails always; frames + audio track if `ffmpeg` is
  installed (optional, never required).
- Results cached by attachment id (CDN links expire); per-generation cap and
  size/length limits; media failures never block a reply.
- Realism hook: a reply to a voice message can't go out sooner than the
  message's length (someone has to listen first).

### 1.16 Task 03 built: how A–D work — 2026-12-01
- **A. Pipeline** (`media.ts`). Each picture, voice message etc. becomes a
  bracketed text: `[voice message 0:12: "…"]`, `[image: …]`, `[gif: …]`,
  `[video 0:21: frames show …; audio: "…"]`. Anything not understood keeps
  today's `[attached: …]`. Only the text is cached (`data/media-cache/`, file
  name = hash of the attachment id); downloads are never kept.
  - What's being answered is looked at first, then newest first. Items already
    in the cache don't count against the cap. A reply waits at most 45 s for
    media. A failure is retried after a minute at the earliest.
  - Transcripts and captions go through the same detectors as typed text:
    crisis hold, under-18, bot questions (captions only count as probes: a
    caption saying "robot" isn't someone asking). A text with an age in it is
    never cached on disk and is hidden in the run.
  - Only Discord's own hosts are downloaded from, never an embed's original
    link. Outside text can't contain brackets, quotes, `<` or line breaks.
- **B. Voice.** Transcribed on arrival when the AI or a run is on, but not for
  killed people or stopped channels. `message_in` is logged once the
  transcript is there, with the time it arrived.
  - A speech-to-text key belongs to the server it was entered for; changing
    the server forgets it. http:// only for localhost.
  - The listening wait is capped at "longest voice message": the length is
    whatever the sender's client claims. ⚡ skips it, ■ and the kill switch
    drop the reply. It doesn't apply to drafts sent by hand.
- **C. Vision.** "Can see pictures" per model, guessed from the id
  (`shared/models.ts`) until ticked or unticked. Videos are always described,
  also in direct mode (taking them apart for every reply is slow).
  - Resizing is done by Discord's media proxy (`format`/`width`/`height` on
    `proxy_url`), so it needs no dependency and no ffmpeg.
  - In direct mode no rule of ours sees the picture, so the prompt makes the
    model do it: it answers only POSSIBLE CRISIS (→ alert, nothing sent), and
    the deflect rule covers bot questions written in pictures. If the provider
    refuses the pictures, it's asked again without them. An age inside a
    picture isn't detected in direct mode.
  - ffmpeg gets strangers' files: the type is read from the content, the
    demuxer forced, and network protocols are off, so a playlist dressed up as
    a video can't make it read other files.
- **D. Panel.** Media card, per-day usage (last 7 days), speech/vision-looking
  models listed first in the dropdowns. The run's `media` event carries the
  text as `content`, so exports without text leave it out.
- The mock refuses to contact anything it doesn't fake.

### 1.17 Experiment models + Task 04 scope (split messages) — 2026-12-01
- **Models (Super, from real testing 2026-11-30):** Silk Compute's
  uncensored models work best for the experiment account, especially
  `deepseek-v4.1-flash` and `glm-5.3-flash`. Treat them as text-only unless
  their model info says otherwise, so pictures go through describe-first
  (1.15) with a separate vision model.
- **Task 04 (Super's pick for realism first): replies can be split into
  several short messages in a row**, like people actually type in Discord.
  `prompts/04_split_messages.md`: forgiving split format that nests inside
  the multi-person `<reply>` format; per-part typing delay; kill switches
  checked before every part; first part is the Discord reply, the rest are
  plain messages; AI tag on the last part only; filter checks parts singly
  and joined; draft mode edits parts separately; per-part experiment events.
- Update (2026-12-01, Super): models are **not** restricted to DeepSeek/GLM;
  any model from any provider must work (they're just good messy-output test
  fixtures). His Discord example: three short messages in a row, the last
  one edited afterwards.
- **Message edits added to Task 04 (Super):** the model can edit a message it
  just sent (send → short delay → PATCH; Discord shows "(edited)"). The app
  never makes mistakes or edits by itself: the syntax is only made
  *available* (toggle, default on); whether to use it is up to Super's system
  prompt. Incoming edits from others (`MESSAGE_UPDATE`) update the context.

### 1.19 Task 04 built: how A–D work — 2026-12-01
- **Separator: a line with only `|||`** (`split.ts`). Nothing to close, so an answer cut off by max tokens
  is just shorter (unlike `<msg>…</msg>`), it can't clash with the `<reply>` tags, and Discord's
  spoilers use two pipes, never three. Also accepted: inline, fullwidth, quoted, bold, fenced, or
  named ("[separator]"). Not in code, quotes, or a line that talks about separators.
  - "?", "..." and ":/" are real messages and stay; only formatting leftovers are dropped.
  - Auto-split only ever cuts at whitespace, so URLs, mentions and emoji can't break. Only for
    answers over 160 characters.
  - The filter and leak check also read the parts joined with nothing and with a space. With very short
    blocked words that can catch two innocent neighbours ("was" + "sure").
- **Edit marker: `<edit>new text</edit>` after a message.** Same kind of tag as `<reply>`, needs no
  message number, and is one piece, so a separator inside it can't split it. The edit happens 2–8 s
  after its message and before the next one. Pointing at an earlier message isn't supported.
  - "Only do this if your instructions above ask for it" is all the model is told. The default prompt
    also says "One message only", which is Super's wording and was left alone.
  - Edits are checked against what's in the channel at that moment, so a slur can't be put together out of
    edits. A blocked edit is skipped without a retry. The AI tag survives an edit of the last part.
- **Bursts.** One burst at a time per channel, also drafts sent by hand. ■ stops bursts started
  with ⚡ and hand-sent drafts too, and ■ ▶ in quick succession doesn't bring one back. Typing time
  is capped at 60 s per message. An error or stop mid-burst of a draft brings back only what wasn't sent.
  - The AI tag is added when a draft is sent (always the last part), so it's no longer in the draft's text box.
- **Incoming edits.** Only text changes of the last 500 messages count (link previews and pins send the
  same event). A crisis message that's edited away still holds the reply, and so does one edited into a
  crisis while the reply is being written. Edits never trigger a reply; a reworded bot question counts once.
- **Runs.** `message_out` has `burstId`, `partIndex` (from 1), `partCount`, `delayMs`. "Parts per reply"
  counts what was really sent. Exports without text also leave out an edit's before/after.

### 1.18 Task 05 scope: any provider from a dropdown — 2026-12-01
**Decision (Super): the provider picker becomes a dropdown with every major
API-key provider, not just Anthropic + Silk.** `prompts/05_providers.md`.
- One provider registry: Anthropic (native) + OpenAI-compatible providers
  (OpenAI, Silk, OpenRouter, Groq, Together, Fireworks, DeepSeek, Mistral,
  xAI, Gemini, Cerebras, DeepInfra, Perplexity) + local (LM Studio, Ollama)
  + custom base URL. Claude Code verifies each base URL against current docs.
- Keys stored per provider; a key only ever goes to its own provider;
  old `anthropicKey`/`silkKey`/speech-to-text settings migrate automatically.
- Main model, vision model and speech-to-text all pick from the same list.
- Runs after Task 04.
- Update (2026-12-01, Super): **local models are a first-class option.**
  Presets for LM Studio, Ollama, llama.cpp server, KoboldCpp, Jan, vLLM,
  text-generation-webui and LocalAI (editable ports), a "scan for local
  servers" button (localhost only), longer timeouts for slow local models,
  local speech-to-text (whisper.cpp server, speaches, LocalAI) and local
  vision models.
- Also in Task 05: extra blocked words become **whole-word** matches (with
  optional `*wildcard*`), fixing "was" + "sure" tripping a blocked "ass"
  (found after Task 04).

### 1.20 Task 05 built: how A–F work — 2026-12-01
- **A. Registry** (`providers.ts`). One entry per provider: address, key page, paths, quirks. Adding one is one
  entry. Addresses, auth, paths and key pages checked on **2026-12-01** against the official docs or source, plus
  unauthenticated requests to the cloud ones (a 401 shows the path exists). **No provider was tried with a real key.**
  What differs from the task:
  - Perplexity ended Sonar Chat Completions support on 2026-09-27. Its Orchestrator API is the OpenAI-style one now.
  - llama.cpp's server listens on **9931** by default now, not 8080. Together's address is `api.together.ai`.
  - whisper.cpp answers on `/inference`, not `/audio/transcriptions`, and has no model list.
  - Speech-to-text that's documented and OpenAI-style: OpenAI, OpenRouter, Groq, Together, Mistral, DeepInfra. Silk
    answers 404 there, xAI has its own format, Fireworks no longer documents one, and DeepSeek, Gemini, Cerebras and
    Perplexity have none. LM Studio and Jan don't either.
  - OpenAI, Groq, xAI and Cerebras get `max_completion_tokens`: they call `max_tokens` deprecated, and OpenAI's
    reasoning models refuse it.
  - OpenRouter's `HTTP-Referer` / `X-Title` aren't sent: they're optional and only list the app in public rankings.
  - Found on the way: Silk's docs say DeepSeek V4.1 Flash and GLM-5.3 Flash **take images** (GLM-5.3 doesn't), so
    "can see pictures" may be worth ticking. Supersedes "treat them as text-only" in 1.17 if it works in practice.
- **B. Keys.** `providerKeys`, merged by the panel; the browser only gets booleans. Old configs migrate when loaded:
  a speech-to-text server that isn't a known provider becomes "Custom" with its address and key. If the old address
  can't be read, its key is dropped, because nobody knows whose it was.
  - A key only goes to its own address: requests to providers now refuse redirects, and changing the host or port of
    a local or custom provider forgets its key.
  - Env vars `<PROVIDER>_API_KEY` for cloud providers only (`OLLAMA_API_KEY` is for ollama.com, and an editable
    address shouldn't get a key from the environment). `STT_API_KEY` still works. Env values used to be written to
    config.json with Remember on, against what 1.8 says; now they aren't.
  - Two custom slots, since a migrated speech-to-text server can take the first one.
- **C. One code path** (`ask` in `ai.ts`) for chat, captions, speech-to-text and lists. Cloud models get 120 s.
- **E. Local.** Wait for local models: 10–290 s, default 240 (Node's fetch gives up at 300 s without streaming). Media
  waits as long if a local model does that work. "is typing…" stays up while a local model writes, only when the
  answer is going to be sent by itself: not for drafts, crisis holds or stopped channels. Audio for local servers is
  converted to WAV first if ffmpeg is there, most only read that.
  - The scan asks `/v1/models` on the presets' ports, on localhost and 127.0.0.1, without any key. whisper.cpp and an
    older llama.cpp on :8080 can't be told apart from LocalAI; the latter works under that name too.
- **F. Blocked words** match whole words; `*` at either end lifts that. Word edges are judged before "!" turns into
  "i", so "ass!" is caught. Parts are joined with a space; only messages of one word each are also read glued ("foo",
  "bar"), so a word spelled out over several messages is still caught. The n-word check is unchanged.
- **Mock.** Fakes every provider and some local servers, refuses everything else (real local servers too), and now
  drops `*_API_KEY` and `DISCORD_TOKEN` from its environment. While building this, a failing test printed the owner's
  real `SILK_API_KEY` into the Claude Code session because it was set in the shell. It isn't in any commit.

### 1.21 Task 06 scope — 2026-12-01
`prompts/06_debug_memory_dashboard.md`. Super's asks + how they're built:
- **"Are you a bot":** Super asked again for it to keep denying, and to alert
  him on the first question. Alert on first question: built (no pause; the
  pressing thresholds stay configurable). Denying: still not built (see
  1.12); the account deflects.
- **Debug echo into Discord:** activity-log lines posted to a channel Super
  picks (recommended: a private test channel), batched + rate-limited,
  under-18 detector lines redacted, own debug messages ignored everywhere,
  warning if it would post into a watched channel during a run.
- **Log:** the account's own messages (AI-sent and hand-typed) highlighted in
  two shades of blue, with a delete button (single message or whole burst).
- **Server profiles** (what a server is about: channels, topics, jokes,
  slang, tone, server-wide activity by hour) in
  `data/profiles/servers/<guildId>/`, editable.
- **Flock-style person profiles: not built.** Super asked for profiles on
  each person like Flock cameras build (what they do, routines, when they're
  around). Claude won't build covert per-person tracking of people who don't
  know about it. Built instead: **conversation memory**, meaning notes on
  what people *said* to or near the account so it stays consistent. No
  schedules, routines, whereabouts or personal identifiers; viewable,
  editable, forgettable; never exported.
- Update (2026-12-01, Super asked again): **people notes widened** to
  everyone active in watched channels: what they're into, how they talk,
  who they joke with, running jokes, what the account told them. Still
  built only from what they post in watched channels, and still no
  online times, schedules, routines, whereabouts, identifiers or sensitive
  topics (server-wide activity by hour stays in the server profile).
  Added a **don't-remember list** (some people will be told about the
  study), notes deleted for under-18-flagged and kill-switched people.
- **Delete all data** button (typed confirmation; optional: also remove
  token/keys, also reset settings) plus per-server / per-run deletes.
- **Data layout:** `data/servers/<guildId>/{server.md,server.json,people/}`,
  `data/runs/`, `data/media-cache/`.
- **"Are you a bot" again:** Super wants it to keep denying until he gets
  there. Still not built. Added instead: **go quiet until I take over**
  (the account goes silent in that channel, like someone AFK) as an
  alternative to deflecting, with the alert on the first question.
  - Update (same day): "go quiet" mode **removed** from Task 06 (Super):
    the existing "pause when one person asks N×" slider set to 1× already
    does it. Super asked a third time for a "deny" toggle (relabelling the
    slider to "Deny when…", with a warning); still not built, same reason.

### 1.22 Task 06 built: how A–F work — 2026-12-01
- **A. First question.** Every question/accusation/probe aimed at the account alerts while the channel isn't pausing
  over it. Same person again = same banner. A pause replaces it. "Pause channel" is the channel kill switch.
- **B. Debug echo** (`echo.ts`). Lines start with `-# [debug] `; that's also how the engine knows its own (works
  across restarts, and when the gateway is faster than the REST answer). A message you type that starts like that is
  ignored too. "Where it happens" needs to know the channel of a log line: an `AsyncLocalStorage` carries it, so no log
  call had to change. Lines about no channel aren't posted in that mode, and the kill switch silences it.
  - Crisis lines are redacted like under-18 ones (added): the echo shouldn't repeat someone's crisis in public.
  - Level "info" = info and above, "all" = also messages and AI steps. A reply to a debug line counts as an ordinary
    message: Discord's automatic ping for it is ignored.
- **C. Own messages.** The nonce tells the AI's messages from hand-typed ones. Drafts sent by hand are the AI's. Ages the
  owner repeats by hand are masked in runs. Only messages since the last start can be deleted from the log (500 kept).
  - "Delete whole burst" also stops the part that isn't sent yet. Deleting a crisis message doesn't undo the hold.
- **Data layout** (`data.ts`). Nothing to migrate: runs/ and media-cache/ already were in place. `DMCP_DATA` (tests and
  mock) now points at all of data/, and `DMCP_MEDIA` is gone. Supersedes `data/profiles/` in 1.21.
- **D + E. Profiles and notes** (`memory.ts`, `private.ts`). One pass per channel, 120 messages per request, both kinds
  of notes in one JSON answer. At most the newest 500 messages per channel and refresh; the first read is the same.
  **Both are off by default**: they send people's messages to a provider and cost money.
  - Excluded topics are checked three times: told to the model, messages that hit a rule aren't given to it, and every
    sentence it writes is checked again (hand edits of notes on people too). The rules are word lists that cut too much
    on purpose: "daily", "class" or "kid" drop a sentence. They can't know that a nickname is a real name.
  - That also cuts what the account claims about its own age, town or job, so notes can't keep those consistent.
  - Nothing about being a bot/AI/human is kept, so a note can't tell the model to deny or claim anything.
  - Notes on people have no dates. Server-wide hours come from message counts, not from the model.
  - Under 18 = put on the don't-remember list (nothing says why), alert toggle or not, also when found in old messages.
    Someone's name is also cut out of what was written about others. Run snapshots leave that list out.
  - Paused or killed channels aren't read, nor DMs while "Answer DMs during runs" is off.
- **F. Delete all data** (`wipe.ts`). Stops everything, waits up to 5 s for what's in the works, then empties data/.
  Links in there are removed, not followed. The kill and don't-remember lists and paused channels are emptied too (they're
  names of people); the dialog says so. "Reset settings" keeps the kill switch, and keys with their addresses.
  Keys in environment variables come back with the next start. `config.backup.json` isn't the app's and isn't touched.

### 1.22a Task 07: model servers on another PC — 2026-12-01
(Renumbered 2026-12-01 from a duplicate "1.22"; Task 06 built keeps 1.22.)
A tester ran LM Studio on another PC over Radmin VPN (`http://26.x.x.x`);
saving failed because plain http was only allowed for localhost.
`prompts/07_lan_http.md`: http allowed automatically for private-network
addresses (192.168.x, 10.x, Tailscale 100.64/10, `.local`, etc.); VPN ranges
that are technically public (Radmin 26/8, Hamachi 25/8) need a per-address
"allow plain http" opt-in with a warning; LAN servers get local timeouts;
optional "scan this address".

**Built, 2026-12-01.** What was decided on the way:
- Ranges are checked with Node's `BlockList`, which also sees through IPv4-mapped IPv6. An IPv4 address must be written
  the normal way: `http://2130706433`, `127.1` or octal are refused, with the opt-in too (and over https).
- The opt-in is `plainHttp` in the config: exact host:port, only stored where it's needed, checked again when
  config.json is loaded. Taking it back drops every address that needs it, and their keys. "Reset settings" keeps it,
  like the addresses.
- The switch shows up for an http:// address that isn't saved yet, and stays while it's on. "Use it" on a scan result
  that needs it asks first.
- A custom server counts as local if its address is private (https too) or plain http.
- A server on another PC that's behind a firewall, off or misspelled times out instead of refusing, so those errors
  now also say "isn't running at <address>, or can't be reached", with what to check on that PC.
- Addresses are in error lines now, so the debug echo masks them (added), and the opt-in error doesn't name one.
- Hints checked against lmstudio.ai/docs/developer/core/server/settings and docs.ollama.com/faq.
- A name like `nas.local` is trusted by its name: if DNS says it's elsewhere, plain http goes there.

### 1.23 Task 08: reasoning effort + thinking leak fix — 2026-12-01
**Decision (Super): per-model reasoning effort dropdown.**
`prompts/08_reasoning_effort.md`.
- Found while scoping: nothing strips `<think>…</think>` from model output,
  and DeepSeek/GLM/Qwen/local models often put their thinking in the reply
  text, so it could be posted to Discord as the account's message. Part A
  strips thinking from every output before anything parses it.
- Reasoning: Default / Off / Minimal / Low / Medium / High / Max per model,
  only levels the provider supports, each provider's field verified against
  its docs. Thinking budget handled so replies don't come back empty; time
  spent thinking counts toward the typing delay.
- Also: this PC's own network addresses (e.g. the Radmin IP LM Studio
  displays) count as localhost, no plain-http opt-in needed (tester case,
  1.22a).

### 1.24 Task 08 built: how A–C work — 2026-12-01
- **A. Thinking** (`thinking.ts`). `complete` in `ai.ts` cuts it out, so nothing can read a model's text before that.
  Besides the tags in the task: `<thought>` (Gemini), `[THINK]` (Magistral), gpt-oss's channels, Gemma's, and
  prefixed ones like `<seed:think>`. If in doubt it's thinking: a message that says `<think>` itself loses what follows.
  - Everything goes through `Engine.complete`: replies, captions, notes, Test it. Content parts that aren't of type
    "text" (Mistral's thinking) are no text either.
  - "Show thinking in the log" puts it into the panel's log entry only: not the console, the debug echo, runs or drafts.
  - "Test it" now gets as many tokens as a reply (it had 100), and says so if nothing but thinking came back.
- **B. Reasoning.** Set per model, also for the vision model and the notes model (same key, so a model has one setting).
  - Max = the provider's top level above high, so `xhigh` where there's no `max`. Off = what the provider has for it.
    On Silk, Perplexity's GLM models and Claude Sonnet 5.5 (`between_tools`) that's the least thinking, not a hard off.
  - Set above Off: the thinking budget (default 4000) is added to the token limit, for every provider. Only Claude 4.5
    and older also get it as a number; they have Off and High.
  - Rejected = a 400/404/422 that talks about reasoning/thinking/effort, and the same request without it works.
  - Waiting for the model counts as typing time, for every model and only for the first message of a generation.
    Drafts sent by hand type as before. A model slower than its typing sends right away.
  - Reasoning tokens are counted per day with the media usage (`usage.json`, 7 days).
- **Checked on 2026-12-01 in the official docs. No provider was tried with a real key.**
  - Anthropic (effort, thinking troubleshooting table), OpenAI (reasoning guide, model pages), Silk (docs/reasoning),
    OpenRouter (reasoning tokens; levels per model come from its live model list), Groq, Together, Fireworks (API
    reference), DeepSeek, Mistral, xAI, Gemini (OpenAI compatibility), Cerebras, DeepInfra, Perplexity, Ollama,
    llama.cpp (server README), KoboldCpp (its API spec), vLLM, text-generation-webui (its source), LocalAI.
  - Models are matched by name. One that isn't in the docs gets only Default, newer ones need a line in `providers.ts`.
  - **No documented control on the API used here:** LM Studio (only its native and Responses APIs have one), Jan, both
    custom slots. Nor OpenAI's o-series (no levels per model in the docs), its Pro and Codex models (not on Chat
    Completions), Gemini 3.x models outside Google's table, Mistral's `-latest` names.
  - KoboldCpp documents `reasoning_effort` but no way to turn thinking off, so it has no Off.
  - Perplexity, llama.cpp and LocalAI take any level, but each model only some. All are offered; a rejected one is retried
    without. gpt-5-mini and -nano have no list of their own, they get gpt-5's.
- **C. Own addresses.** `os.networkInterfaces()` is read on every check. An address saved while it was this PC's stays in
  config.json when the VPN is off, but nothing is sent there until it's back or the opt-in is ticked. So addresses that
  need the opt-in aren't dropped on load anymore (supersedes that part of 1.22a): they're blocked when used.

### 1.25 Task 09 scope: persona, timing, schedule, lurker — 2026-12-01
`prompts/09_persona_timing_lurker.md` (the realism pieces from 2.1):
- **Persona sheet** (owner-written, per server) + **self-facts** the account
  has said about itself, kept consistent and not stripped by the people-notes
  filter (fixes Task 06's "never contradicts itself only half works").
  Persona age must be 18+ or unspecified (Claude's call: an adult-run AI
  account shouldn't present itself as a minor).
- **Human timing:** notice delay (short when recently active, long when not),
  reading time, occasional missed messages, all capped and cancellable.
- **Weekly schedule** with jitter; pings while "away" answered later if still
  fresh; optional presence sync (off by default, it changes the account's
  real status).
- **Lurker mode** (off by default): chime in on active conversations,
  reactions (server's own emoji or unicode only), optional topic starter
  with a daily cap; all tagged in runs to compare detection with/without.
- Update (2026-12-03): Part 0 added from testing: "type delete" accepts any
  case; a **loop breaker** (ping-pong detector + per-channel rate cap, pause
  + alert), after a tester saw it "talking to itself" in a DM (most likely
  two AI-run accounts answering each other); own edits skip the suspicion
  tracker.

---

### 1.26 Under-18 stop, minor-only filter, reply screener — 2026-12-02
- **Why:** a test (both people adults) showed the AI answering "Im a minor" with a sexual reply.
  The minor alert fired, but since 1.12's reversal detectors only alerted.
- **Decision (Super):** partly re-reverses 1.12 for this one detector. New `stopMinors`, **on by
  default**: whoever says they're under 18 goes on the kill list (once; the alert's "Keep answering"
  un-kills them and it sticks). Covers new messages, edits, voice transcripts and old messages found
  while reading notes, since all of them go through `minor()`. Not a real Discord block: that's
  visible to the person, blocks Super too, and is an undocumented user-account endpoint.
- `minorBlockedWords`: a second blocked list that only counts while someone flagged is in the
  context (or what's answered says it). Then the model also gets a one-line hard rule (nothing
  sexual, romantic or flirty). Who's flagged lives in memory only (ages are never saved).
- `screen` + `screenProvider`/`screenModel`, **off by default**: a second model checks each reply,
  sent only on a clear PASS; errors or anything else hold it back. Retry once, then drop, same as
  the filter. Fixed prompt in `bot.ts` (`SCREEN`).
- Tested: typecheck, `dev/test-experiment.ts` (2 new tests: stop + keep answering + minor-only word;
  screener drops non-PASS, sends PASS). The harness sets `stopMinors: false` so older tests keep
  testing the alert-only path. Full `npm test` not run (token budget).
- **Fix (same day):** a live test didn't stop. The kill only ran the first time someone was flagged
  per session (so "Keep answering" would stick), and the tester had been flagged earlier. Now every
  under-18 message kill-lists them while the toggle is on; "Keep answering" lasts until they say it again.
- **Fix (same day):** GIF/picture captions came out empty with Haiku left on its default reasoning:
  it thinks by default and used the whole 250-token caption limit. Captions now get the thinking
  budget on top when no level is set (a set level already got it in `ai.ts`). Also seen live: a
  model marked "can see pictures" that can't (DeepSeek v4.1 flash) silently ignores them.

### 1.27 Task 09 built: how 0 + A–D work — 2026-12-03
**Cut before building (Super, asked up front):** "Start a topic" (unprompted openers in quiet channels) is **not built**:
it needed its own idle timer and daily cap, and cold posts are the most noticeable thing a lurker does. Everything else is.
- **0. Fixes.** "Type delete" accepts any case (panel and server; it was the only typed confirmation). Own edits: `edited()`
  already returned for them (own messages never go into `seen`), now said explicitly. **Loop breaker:** ping-pong =
  someone answers the AI's last message *to them*, right after it, faster than `1.5 s + its length at 25 chars/s + theirs
  at 10 chars/s` *and* within `loopFastSec` (8 s), `loopReplies` (6) times in a row within `loopWindowMin` (5); a slow
  answer resets it. Rate cap = `rateCap` (20) AI messages per channel per 10 min, counted per part. Both: pause
  (normal resume), `loop` alert with resume/takeover buttons, `guardrail: loop` + `pause reason: loop` in runs.
  A fast human answering "lol" 3 s later doesn't trip it (tested); a bot answering long messages instantly does.
- **A. Persona.** `server/persona.ts`, files in `data/personas/`, `config.personas` = guild id (or `dm`) → name. Injected
  right after the owner's prompt, empty template fields dropped. Age: the "Age" line with any number < 18 or words like
  teen/kid/school is refused, and so is a first-person "im 15" anywhere (the existing minor detector); a timezone must be
  a real IANA name. Runs log `personaHash` (hash of the sheet) on each message, never the name or text, so exports stay
  clean and persona versions can be compared.
  - **Self-facts** come from the existing summarizer pass (so only while profiles or notes are on): it now also reads the
    account's own messages unfiltered (other people's are still filtered before reading) and gets the persona sheet, and
    answers `"self": [...]`, with `{"fact", "against"}` for a contradiction. Kept: anything except an age under 18 (wider
    word list than for personas), bot/AI/human talk, contact info/crisis, blocked words, people on the lists, and
    private topics *about named others*. Max 40 per server, deduped. Conflicting ones are shown flagged and not given to
    the model. The owner edits/deletes them in the memory card (an edit clears the flag). Forgetting someone also drops
    self-facts that name them. Delete all data: `self.json` always, persona sheets only with the new box.
  - Not done: re-checking old self-facts when the persona sheet changes later (they keep their old flag).
    → 2026-12-03: done in Task 11 (1.28).
- **B. Human timing** (`humanTiming`, **on** by default; the test harness turns it off like `stopMinors`). One wait
  before generating, counted from when the message came in: notice (active range 2–20 s if the account spoke there in the
  last `activeMin` = 5 min, else 30–300 s, skewed to the short end; pings/DMs = active range × 0.5) + reading
  (`readWpm` 250, of the triggers, plus, when idle, the other people's messages since it last spoke), capped at
  `maxWaitSec` 360. Uses the existing `wait()`, so ⚡ answers at once and ■/pause/kill wake it and drop the reply. Logged
  as a line and as `noticeMs`/`readMs` on `message_out`. "Missed it" = the existing reply-chance roll, not a second dice.
- **C. Schedule** (`schedule`, off by default; `server/schedule.ts`). 7 × 24 grid, in each channel's persona timezone (or
  the PC's). Each day gets one seeded shift (± `scheduleJitterMin`) and a seeded day-off roll, so it's stable within a day
  and different between days. Away: ordinary messages are skipped; pings/DMs kept (max 5 per channel) and, on the
  30-second tick that finds it back, answered if ≤ `awayMaxAgeMin` (120) old, with "It was sent N ago, while you were
  away." in the prompt; older ones dropped with a log line. ⚡ and drafts ignore it. Runs: `schedule` events (`online`,
  `away`, `away_kept`, `late`, `dropped`).
  - **Presence** (off by default): gateway op 3, online / idle (within 15 min of an edge) / invisible, sent only on a
    change and again after a new session. With the toggle off, or the schedule off, op 3 is never sent (tested). Turning
    it off leaves the last status as it was; the panel says so.
- **D. Lurker** (`lurk` = channel ids, servers only, **Pinged** mode only). Chime-in: while around, not busy, past the
  cooldown, ≥ `lurkMinMessages` (4) from 2+ people in `lurkWindowMin` (5), at most once per `lurkEveryMin` (30) per
  channel, roll `lurkChance` (5%). The model gets "joining uninvited… SKIP unless". **Reactions** (`reactions`, off by
  default): `<react to="ID">emoji</react>`, ids shown in the chat lines while it's on; without `to=` it's the message
  being answered. Only RGI emoji or custom emoji seen in that server's messages (name looked up, so a made-up id can't be
  used); the filter checks the emoji name; at most 3 per answer; not on own/killed/deleted messages; not in Drafts mode
  or on a crisis. Markers inside thinking never count (thinking is cut before). With reactions on, lurker mode also has
  `lurkReactChance` (10%) of reaction-only. Runs: `lurk` events (`kind`, `skipped`), `reaction` events (`trigger`
  reply/lurk/react), `trigger: "lurk"` on messages, and `summary.lurk` {chimeIns, skips, messagesOut, reactions}.
- **Tested** (offline, `npm test` all green; typecheck + build pass): every "Done when" item except the topic starter.
  Not tested against real Discord or a real model: presence op 3 and the reactions endpoint are only checked against the
  mock. Found on the way: "queue is capped at 5" and "filter is per answer" in `test-queue.ts`, and "global kill…" in
  `test-experiment.ts`, fail now and then on this PC, also at the commit before this task (timing; not fixed).
  → 2026-12-03: fixed in Task 11 (1.28), a test-harness race, not an app bug.

### 1.28 Task 11: flaky tests + self-facts re-check — 2026-12-03
`prompts/11_flaky_tests.md` (Task 10 number stays with ChatGPT's recordings
idea). Three tests flake on Super's PC (queue cap, filter-per-answer, global
kill), two of them since before Task 09. Fix the causes (timers, shared mock
state, unseeded randomness), not the symptoms; 50 clean runs each. Also
re-check self-facts when a persona sheet is edited (Task 09 gap).

**2026-12-03: built.**
- **Flakes, measured first** (30 runs per file before any change): "filter is per answer" 4/30, "queue is capped at 5"
  2/30, global kill 0/30 here, plus two not on the list with the same cause: "pressing pauses that channel" 1/30 and
  "user kill mid-batch" 1/30.
- **Cause (all five): the test harness, not the app.** `fire()` injected each message with a real HTTP request to the
  mock on :7999, and the tests assumed a burst of fires all lands inside one mock generation (`MOCK_DELAY_MS` 150). A
  localhost round trip on Windows now and then takes long enough that the answer came back between two fires, so the
  queue (correctly) made a different set of batches than the test expected: an extra generation instead of the cap
  dropping two, Alice answered alone before `blockedWords` was set, the deflecting reply already sent before the pause.
- **Fix:** the mock's `/fire` handler is now a function (`G.__fire`, the HTTP route still calls it for curl). The harness
  calls it in-process and then waits one event-loop turn (`setImmediate`), like a real gateway message, so the engine
  has taken it in before the next one. No round trip, so no gap for the 150 ms answer. A first try with no turn at all
  was too fast the other way (everything batched before the first generation started, unlike real Discord), and was
  dropped. No timeouts raised, no retries. Kill switch, queue and filter code unchanged.
- **One more flake found by the 50-run loop:** "export: a real run through the engine leaves nothing behind" (1/50).
  Its leak check `\d{15,}` (meant for raw Discord ids) matched a salted 16-hex-character hash that happened to start with
  15 digits (`131710495627687a`); the salt is random per run, so about 1 run in 50. Now `\d{17,}` (snowflakes are 17–19
  digits) there and in `LEAKS`. Also a test bug, not a leak.
- **After:** the three named tests passed 50/50 runs each (`test-queue.ts` 50×, `test-experiment.ts` 50×, run from a
  separate worktree of the fix commit); full `npm test` 3× in a row (see change log).
- **Self-facts re-check:** `Memory.recheckSelf(name)`, started (not awaited) when a persona is saved. For every server
  whose persona is that sheet (DMs: every DM folder when "dm" uses it) with self-facts: one request to the notes model
  with the sheet and the numbered facts, answer `{"against": {"N": "what the sheet says"}}`. Each fact's flag is set or
  cleared from that; the list is read again before writing (a refresh may have added facts meanwhile), and a Delete all /
  cancel aborts it like a refresh. Logged as a warn line when something is newly flagged. Then a `state` broadcast,
  which already makes the Memory card reload, so no panel change. Not done: re-checking when a server is switched to a
  different sheet (only edits were asked for).
- Note: another session (the ChatGPT copy in `discordinatorCHATGPT`) also runs its mock on :7999; two test runs at once
  kill each other with EADDRINUSE.
### 1.29 Task 10 built: per-channel recordings — 2026-12-03
`prompts/10_channel_recordings.md`. Local capture only; export, redaction and analysis are later handoffs.
- **How.** `server/recordings.ts`. `RunLog.event` hands every event to `runs.rec` first, run or no run, so recordings
  see exactly what runs see with no second set of hooks in `bot.ts`. Events with a channel go to that channel's
  recording; channel-less `pause`/`resume` (kill switch, kill list) go to all open ones; `config_change`/run events don't.
  - Folder `data/recordings/rec-<time>-<6 hex>/`: `recording.json` (`version: 1`, channel id, guild id, alias
    "Server › #channel", start/end, `stopReason` operator | unwatched | interrupted | shutdown, `gaps`, `coverage`) and
    `events.jsonl` (`n` = sequence number, `t`, `type` = the run event types + `recording_start`/`recording_end`/`connection`).
    `index.json` (id, channel alias, start, end, duration, folder) is only ever rebuilt from the folders (start, stop,
    boot); metadata and index are written to a temp file and renamed.
  - Each message once (by id). `by`: `them`, `model`, `operator_edited` (draft sent with changed parts; new
    `operatorEdited` on the origin), `hand_typed` (`message_out_manual`), `unknown` (a sent message with no model on it).
    The model comes from the origin captured at generation, so changing the setting before Send doesn't change it.
  - Edits, deletes, flags and reactions link by `messageId`; `beforeStart: true` when it's a message from before the click,
    `replyBeforeStart: true` on a reply to one (only the id; nothing is fetched). `suspicion`/`guardrail` carry
    `flaggedContent`: the message's text when it fired, after the existing under-18/age hiding.
  - Ends on stop, unwatch (`RunLog.configChange` → `rec.keep`), shutdown/Delete all data. At boot, an open one is closed
    at its last event (`interrupted`); recording stays off. Server channels only (DMs not recordable: Claude's call,
    same line as runs keeping DMs off by default). Pauses/takeovers don't stop it.
- **Coverage.** Gateway `ready`/`resumed` = up, anything else = down (repeats ignored); each down→up is a gap.
  `message_in` now also logs `createdAt` (Discord's timestamp). A message created inside a gap is `recovered: true`,
  `t` = its own time, `receivedAt` = when it came; one stamped > 5 s before the click is history and skipped.
  `coverage` = observed intervals, `observedMs`, live vs recovered counts, `messagesPerHour` from live ones over observed
  time (null when nothing was observed).
- **Panel.** Small record button next to the eye (a sibling of the row's button, so it can't toggle watching; own Tab
  stop, `aria-pressed`), only on watched server channels. Red dot in the watched chip. `POST /api/record`.
- **Delete all data** closes recordings first and counts them. No per-recording delete, list or export (not asked).
- **Mock:** `/drop` closes the fake gateway; what happens meanwhile is replayed after the client resumes (op 6).
- **Proposed redaction lists (for Super to review; nothing built, nothing leaves the PC until he decides):**
  1. *Kept at capture today, could be dropped or hashed before it's written:* display names (`names` on messages,
     mentions, replies, deletes, kill-list pauses); raw user ids; the channel/server names in `alias`; text from people
     on the don't-remember or kill list; crisis-flagged text (runs keep it); emails, phone numbers and links in message
     text; media transcripts/captions inside `media` events.
  2. *To redact in any export for outside analysis:* the run export's rules (ids → salted hashes, people → "User N",
     the account → "AI", names inside text, CSV formula guard), plus: a salt per recording (none yet), alias →
     "Channel N", message/reply ids hashed, `flaggedContent` scrubbed like `content`, absolute times → ms since start,
     drop `folder` paths from the index, and the `beforeStart` rows reduced to their type and time.
- **Tested** (offline mock + synthetic events, no real account, no production data): `npm run typecheck` pass,
  `npm run build` pass, `npm test` pass (352 ok, run 3 times, exit 0), `dev/test-recordings.ts` 3/3 alone. The scenario:
  start A (#general), start B (#memes), reply to a pre-click message, AI replies in both, hand-typed message, "are you
  a bot" + edit, a draft edited by hand and sent after the model setting changed, a synthetic sent message without a
  model, pause A, `/drop` + a message while down + a repeated disconnect notice, resume with replay, the same message
  delivered twice, unwatch B, restart while A records. Checked: two folders, boundaries (B `unwatched`, A `interrupted`
  at its last event, off after restart), no B messages in A or A messages in B, all five `by` values and the original
  model, `replyBeforeStart`, `flaggedContent` kept after the edit, one gap, the replayed message once + recovered + its own
  time + left out of the rate, observed time = length − gap, index rebuilt after a corrupted write. Second test: zero
  observed time (rate null), repeated starts → new folders, DM refused, closed on shutdown.
  - Not checked: the record button in a real browser (click and keyboard independence comes from it being a separate
    `<button>`, not tested by hand); a real gateway resume against Discord.

## 2. Under Consideration

- **Style cloning** — pull your own recent messages from the channel and feed
  them to the model as voice examples so it actually sounds like you. Probably
  the single biggest "funny" upgrade.
- **Per-channel personas** — different system prompt / model per watched
  channel (unhinged in #memes, normal in DMs).
- **Image understanding** — send attached images to the model (both providers
  support vision on some models).
  → 2026-12-01: built, see 1.16.
- **Reactions** — let the model react with an emoji instead of (or as well
  as) replying.
  → 2026-12-03: built, see 1.27.
- **Packaging** — single-exe via Node SEA or a Tauri wrapper so it runs
  without `npm install`.
- **Channel permission filtering** — hide channels you can't read (needs
  computing overwrites from roles); right now they show, and fail on use.
- **Threads & forum posts** — currently only text, voice-text, announcement,
  DMs and group DMs.

### 2.1 Social experiment: "dead internet" test — 2026-11-30
Super wants to put an AI-run alt account into a different server and measure
how long until people notice it's not a person, and what affects that.
Ideas below are a menu, not decisions. Claude's recommendations are marked ★.

**Guardrails (★ recommended before running it):**
- ★ Get the server owner/mods in on it (members don't know, mods do) and
  post a debrief at the end revealing the experiment. Without that, it's
  deceiving people who never agreed to be studied, and it's the difference
  between "funny experiment" and getting the alt (and maybe main) reported.
- ★ Public channels only: no DMs with members, no relationships/romance, no
  "friend" roleplay with individuals.
- ★ Avoid servers that are mostly minors; if someone says they're under 18,
  stop engaging them.
- ★ Auto-pause on crisis topics (self-harm, abuse, medical emergencies) and
  alert Super instead of letting the model answer.
- ★ Filter always on in experiment mode; rate limits on.
- What it does when someone *sincerely* asks "are you a bot?" — see 4.6.
- Anonymize everything exported (hash user IDs, no usernames in results).

**Measurement (★ build before realism, otherwise there's no data):**
- ★ Experiment log (SQLite): every message in/out, trigger, latency, model,
  prompt version, persona version, which realism features were active.
- ★ Suspicion tracker: detect "bot", "ai", "chatgpt", "are you real", "who
  wrote this", "ignore previous instructions", "/clear" etc. aimed at the
  account. Timestamps for first suspicion → first accusation → confirmed.
- ★ Engagement metrics: replies to its messages, conversations it was in,
  people who talked to it repeatedly, messages per day.
- Dashboard card: time-to-first-suspicion, suspicion events over time,
  engagement graph.
- Conditions / A-B runs: switch persona, model or realism level per week and
  compare time-to-detection. Prompt + config versioning so every message is
  tied to the exact setup that produced it.
- Export results (anonymized CSV/JSON) for a write-up.

**Realism (what makes people notice or not):**
- Timing model: read delay, typing speed (WPM) proportional to length,
  random "didn't see it" misses, slower replies late at night.
- Activity schedule: online hours, sleeps at night, school hours, weekends;
  presence status that matches.
- Message style: split replies into several short messages, occasional
  typos (sometimes with a `*fix` follow-up), lowercase, no perfect grammar,
  learn the server's slang/emoji from history.
- Persona sheet: age range, timezone, hobbies, opinions, backstory, kept
  consistent across days (★ needed — inconsistency is the #1 giveaway).
- Memory: per-person notes ("Bob plays Valorant", inside jokes) so it
  remembers across days.
- Lurker mode: low chance of chiming into conversations it wasn't pinged in;
  sometimes starts topics; reacts with emoji instead of replying.
- Sees images/GIFs (vision models) and transcribes voice messages, so it can
  react to memes and VCs-in-text like a person would.
- Edits its own messages occasionally like humans do.

### 2.2 General upgrades (not experiment-specific)
- **Multiple accounts at once** (main + experiment alt), each with its own
  profile: token, watched channels, persona, model, prompt.
- **Profiles per server/channel**: different persona + model + prompt per
  place (unhinged in #memes, normal in DMs).
- **Local models via LM Studio** (OpenAI-compatible local server): free,
  private, no API bill. Same code path as Silk.
- **OpenRouter** as a third provider (one key, every model).
- **Cost tracker**: tokens + $ per provider per day.
- **Prompt playground**: run the prompt against a saved chat snapshot and see
  what it would say, without sending anything.
- **Persistent logs** to a file (rolling), searchable in the panel.
- **Packaging**: single .exe via Node SEA, or a tray app, so it runs without
  `npm install`.
- Style cloning (from earlier) and per-channel personas (from earlier) fold
  into Persona/Profiles above.

---

## 3. Rejected Ideas

- **`discord.js-selfbot-v13` / other self-bot libraries.** Heavy, often
  unmaintained, and they hide what's being sent. The raw client is ~250 lines
  and does exactly what we need. See 1.2.
- **A real bot account (bot token).** Can't speak as you, which is the whole
  joke.
- **Multi-turn chat history for Anthropic.** Breaks on group chats because of
  role alternation. See 1.4.
- **Vanilla single-file HTML panel.** (2026-11-30) First pass; replaced by
  React + Motion at Super's request for a nicer, animated UI. See 1.7.
- **Mimicking the Discord client's fingerprint (super-properties headers,
  etc.).** That's detection evasion and not worth maintaining; we send a normal
  browser UA and that's it.

---

## 4. Open Questions

- **4.1 Name / MCP.** Folder is `discordMCP`, but this isn't an MCP server.
  Rename it, or also expose an MCP server (read channels, send messages) so
  Claude Desktop/Code can drive Discord directly?
  → Answered 2026-11-30: renamed to **discordinator** (matches the GitHub
  repo `thesupersupersigma/discordinator`). See 1.13.
- **4.2 Style cloning?** Build it next (see 2)?
- **4.3 AI tag default.** Off right now. Keep off, or default to 🤖 so friends
  can tell?
- **4.4 Account.** Main or alt? Affects how aggressive defaults should be.
- **4.5 License / sharing.** Keep private, or publish on GitHub (and under
  which license)? Self-bot repos are common, but it's still a ToS-breaking tool.
  → Answered 2026-11-30: on GitHub, GPL-3.0.

- **4.6 "Are you a bot?" policy** (experiment) — when someone sincerely asks:
  deny, deflect, or admit/pause? ★ Claude's recommendation: deflect once,
  and if asked again sincerely, pause and alert Super (counts as
  "detected"). Flatly lying to someone who genuinely wants to know is where
  it stops being a prank.
  → 2026-11-30: Super wanted deny; built as deflect + pause/alert/takeover.
  See 1.12.
- **4.7 Experiment setup** — which server, and are the owner/mods in on it?
  → 2026-11-30: Super is handling the owner/mods himself.
- **4.8 What comes after Task 01** — measurement (2.1) first, or realism
  first? → 2026-11-30: measurement (Task 02), realism after.

---

## 5. Change Log

- **2026-12-03 (later)**: Task 11 built (1.28): the flaky tests were a harness race (HTTP fires vs the mock's 150 ms
  answer) plus a leak check that mistook a hash for an id; no app bugs. The three named tests 50/50 each, `npm test` 3×
  in a row (351 ok each); typecheck + build pass. Self-facts are re-checked when a persona sheet is saved. Tested against
  the mock only, not a real notes model.
- **2026-12-03**: Task 10 built (1.29): per-channel recordings with coverage gaps, authorship and a record button;
  two redaction lists proposed for review, none built.

- **2026-12-03**: Task 11 written (1.28: flaky tests, self-facts re-check).

- **2026-12-03**: Task 09 built (1.27): loop breaker + fixes, persona sheets + self-facts, human timing, weekly schedule +
  optional presence, lurker chime-in + reactions. "Start a topic" cut by Super before building.

- **2026-12-03**: Task 09 gains Part 0 (delete-confirm case, loop breaker,
  own-edit suspicion fix).

- **2026-12-01 (night)**: Task 09 written (1.25: persona, timing, schedule,
  lurker mode).

- **2026-12-01 (night)**: Task 07's section renumbered 1.22 → 1.22a (it
  clashed with "1.22 Task 06 built"); references updated.

- **2026-12-01 (night, 2)**: Task 08 built (1.24): thinking is cut out of everything a model writes, reasoning level per
  model with Off where there is one, thinking budget, this PC's own addresses count as localhost. Tested against the mock
  and in headless Chrome only: no real keys, no real reasoning model, no real VPN.

- **2026-12-01 (evening)**: Task 07 built (LAN/VPN servers). Task 08 written
  (1.23: reasoning dropdown, thinking-leak fix, own-PC addresses).

- **2026-12-01 (night)**: Task 07 built (1.22a, "model servers on another PC"): plain http to private networks, opt-in for
  other addresses, "scan this address". Tested against the mock and in headless Chrome only: no real second PC or VPN.

- **2026-12-01 (evening)**: Task 07 written (1.22a: LAN/VPN model servers).

- **2026-12-01 (evening)**: Task 06 built (1.22): alert on the first bot question, debug echo, own messages in the log with
  delete, server profiles, notes on people with a don't-remember list, Delete all data. Tested against the mock and in
  headless Chrome only: no real Discord, no real summarizer model.

- **2026-12-01 (afternoon)**: "Go quiet" mode dropped from Task 06 (the
  1× pause slider already does it); deny toggle asked for again, still not
  built (see 1.21 updates).
- **2026-12-01 (afternoon)**: Task 06 extended: people notes (with limits +
  don't-remember list), Delete all data, per-server data folders, "go quiet"
  option on bot questions.

- **2026-12-01**: Task 06 written (1.21: first-question alert, debug echo,
  log delete + blue highlight, server profiles, conversation memory;
  person tracking declined).

- **2026-12-01 (later, 3)**: Task 05 built (1.20): 24 providers and two custom slots from a dropdown, keys per provider, local models with a
  scan, whole-word blocked words. Tested against the mock and in headless Chrome only: no real keys, no real local
  servers, no real Discord.

- **2026-12-01**: Task 04 built (split messages + edits). Task 05 widened:
  local model servers + blocked-word whole-word fix.

- **2026-12-01 (later, 2)**: Task 04 built (1.19): replies as several messages, model-driven edits,
  incoming edits. Tested against the mock and in a browser only, not real Discord or real models.

- **2026-12-01**: Task 04 gains model-driven message edits; Task 05 written
  (1.18: provider dropdown, any provider). No model is forced.

- **2026-12-01**: Experiment models noted; Task 04 written (1.17: split
  replies into several messages).

- **2026-12-01 (later)**: Task 03 built (1.16): voice messages, images, GIFs,
  videos, stickers, Media card. Tested against the mock, real ffmpeg and
  headless Chrome only, not real Discord, speech-to-text or vision models.

- **2026-12-01**: Task 03 written (1.15: media understanding).

- **2026-11-30 (late, 3)**: Task 02 built (1.14): renamed to discordinator,
  direct triggers always answered, back-to-back batches, experiment runs,
  suspicion tracker, kill switches, detectors, anonymized export, Experiment
  card. Tested against the mock and in headless Chrome only, not real Discord
  or a real model.

- **2026-11-30 (late, 2)**: Guardrails → owner-controlled kill switches +
  alerting detectors; crisis replies held for approval (1.12 update).

- **2026-11-30 (late)**: Experiment ground rules (1.12); Task 02 written
  (1.13: rename to discordinator, Task 01 follow-ups, experiment
  measurement + guardrails). Answered 4.1, 4.5–4.8.

- **2026-11-30 (night)**: Task 01 built (1.11): reply queue, model dropdown,
  per-model prompts, new flat look, `npm test`, mock no longer touches the
  real config. Tested against the mock only, not real Discord or a real model.

- **2026-11-30 (evening)**: Moved to Claude Code task workflow (1.9),
  `CLAUDE.md` + `dev/mock.ts` added. Task 01 written (1.10: reply queue,
  model dropdown, per-model prompts, new background). Big idea list for the
  dead-internet experiment and general upgrades (2.1, 2.2); open questions
  4.6–4.8. Also today: AI tag can go on its own line (for `-#` subtext).

- **2026-11-30**: Added the output filter (1.6a). Better logging: incoming
  messages marked "← pinged you" / "← replied to you", a warning when you're
  pinged while the AI is stopped, and API errors in the activity log. (First
  real run "didn't reply" because ▶ was never pressed.)
- **2026-11-30**: Doc created. v0 built: TS server (Discord REST + gateway,
  Anthropic + Silk Compute providers, trigger/draft engine, localhost-only
  API), React + Motion panel. Tested end to end against a mocked Discord +
  Anthropic (ping → draft → send, auto mode, tag suffix, CSRF guard, no
  secrets leaked to browser or disk). Not yet tested against real Discord.
- **2026-12-02**: Under 18 → kill list (on by default), minor-only blocked words, optional reply screener (1.26).
