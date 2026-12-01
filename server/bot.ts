// The auto-reply engine: decides when to reply, builds the prompt, and sends (or drafts) the message.
import { complete, PROVIDERS } from "./ai.ts";
import type { Alert, Config, Draft, Live, LogLevel, StopReason, WatchedChannel } from "../shared/types.ts";
import { allNames, displayName, type DiscordClient, type DMessage } from "./discord.ts";
import { checkText, maskForLog, parseBlockedWords } from "./filter.ts";
import { classify, DEFLECT, leaksPrompt, pressing, type Suspect } from "./suspicion.ts";
import { effectivePrompt, type RunLog } from "./runs.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const QUEUE_CAP = 5; // direct triggers waiting per channel; a raid can't make it answer more than this

export function channelLabel(w: WatchedChannel) {
  return w.guildId ? `${w.guildName} › #${w.name}` : w.name;
}

function cleanContent(m: DMessage): string {
  let c = m.content ?? "";
  for (const u of m.mentions ?? []) {
    c = c.replaceAll(`<@${u.id}>`, `@${displayName(u)}`).replaceAll(`<@!${u.id}>`, `@${displayName(u)}`);
  }
  c = c.replace(/<a?:(\w+):\d+>/g, ":$1:"); // custom emoji → :name:
  const extras: string[] = [];
  if (m.attachments?.length) extras.push(`[attached: ${m.attachments.map((a) => a.filename).join(", ")}]`);
  if (m.sticker_items?.length) extras.push(`[sticker: ${m.sticker_items.map((s) => s.name).join(", ")}]`);
  if (!c.trim() && m.embeds?.length) extras.push("[embed]");
  return [c.trim(), ...extras].filter(Boolean).join(" ");
}

/** Strip common model mistakes: "Name: msg", wrapping quotes, code fences. Enforce Discord's 2000 char cap. */
function tidyOutput(raw: string, username: string, tag: string, tagNewline: boolean): string {
  let s = raw.trim();
  s = s.replace(/^```[a-z]*\n?|```$/g, "").trim();
  const prefix = new RegExp(`^\\[?${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: \\(you\\))?\\]?:\\s*`, "i");
  s = s.replace(prefix, "");
  if (/^".*"$/s.test(s)) s = s.slice(1, -1);
  const suffix = tag ? (tagNewline ? `\n${tag}` : ` ${tag}`) : "";
  return (s.slice(0, 2000 - suffix.length) + suffix).trim();
}

/** Pull `<reply to="id">text</reply>` blocks out of a multi-answer. Forgives missing closers (cut off by max tokens) and ignores unknown ids. */
export function parseReplies(raw: string, ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, id, body] of raw.matchAll(/<reply\s+to=["']?(\d+)["']?\s*>(.*?)(?=<\/reply|<reply\s+to=|$)/gis)) {
    if (ids.includes(id) && !out.has(id)) out.set(id, body.replace(/<\/\w*$/, "").trim());
  }
  return out;
}

const isSkip = (s: string) => !s.trim() || /^SKIP\.?$/i.test(s.trim());

/** How a message came to be; logged with it when it's finally sent. */
interface Origin {
  prompt: string;
  provider: string;
  model: string;
  triggeredAt: number;
  genMs: number;
  batch: number;
}

const namesIt = (text: string, names: string[]) => names.some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text));

export class Engine {
  drafts = new Map<string, Draft>();
  batchGapMs = () => 1500 + Math.random() * 2500; // tests shorten it
  private on = false;
  private lastSend = new Map<string, number>(); // a new draft counts as a send
  private busy = new Set<string>(); // channels being handled: generating, sending or waiting out the cooldown
  private queue = new Map<string, DMessage[]>(); // direct triggers waiting, per channel, oldest first
  private waiting = new Map<string, () => void>(); // channel → cut its cooldown wait short
  private origins = new Map<string, Origin>(); // draft id → origin
  private receivedAt = new WeakMap<DMessage, number>();
  private inflight = new Set<{ channelId: string; ctrl: AbortController }>(); // generations and sends; aborted ones never reach Discord
  private suspects = new Map<string, Suspect[]>(); // per channel, since the last resume
  private lastAuthor = new Map<string, string>(); // per channel
  private alerts = new Map<string, Alert>();
  private runs: RunLog;
  private setCfg: (c: Config) => void;
  private getCfg: () => Config;
  private getDc: () => DiscordClient | null;
  private emit: (event: string, data: unknown) => void;

  constructor(getCfg: () => Config, getDc: () => DiscordClient | null, emit: (event: string, data: unknown) => void, runs: RunLog, setCfg: (c: Config) => void) {
    this.setCfg = setCfg;
    this.runs = runs;
    this.getCfg = getCfg;
    this.getDc = getDc;
    this.emit = emit;
  }

  get running() {
    return this.on;
  }
  set running(on: boolean) {
    this.on = on;
    if (on) return;
    this.queue.clear();
    for (const wake of this.waiting.values()) wake();
  }

  log(level: LogLevel, text: string) {
    this.emit("log", { t: Date.now(), level, text });
    const tag = level.toUpperCase().padEnd(5);
    console.log(`[${new Date().toLocaleTimeString()}] ${tag} ${text}`);
  }

  live(): Live {
    return { run: this.runs.live(), alerts: [...this.alerts.values()] };
  }
  private pushLive() {
    this.emit("live", this.live());
  }

  /** Why the AI must stay out of this channel, or null. */
  private blocked(channelId: string): string | null {
    const stop = this.getCfg().stoppedChannels[channelId];
    return stop === "takeover" ? "you took over here" : stop ? "the AI is paused here" : null;
  }

  /** Drops what's queued and makes sure nothing in the works (generating, typing, waiting) gets sent. */
  private halt(channelId: string) {
    this.queue.delete(channelId);
    for (const job of this.inflight) if (job.channelId === channelId) job.ctrl.abort();
    this.waiting.get(channelId)?.();
  }

  private stopChannel(channelId: string, why: StopReason) {
    const cfg = this.getCfg();
    this.setCfg({ ...cfg, stoppedChannels: { ...cfg.stoppedChannels, [channelId]: why } });
    this.halt(channelId);
  }

  resumeChannel(channelId: string) {
    const cfg = this.getCfg();
    const { [channelId]: was, ...rest } = cfg.stoppedChannels;
    if (!was) return;
    this.suspects.delete(channelId);
    for (const a of this.alerts.values()) if (a.kind === "pressing" && a.channelId === channelId) this.alerts.delete(a.id);
    this.setCfg({ ...cfg, stoppedChannels: rest });
    this.runs.event("resume", channelId, { scope: "channel" });
    this.log("info", `AI resumed in ${this.label(channelId)}`);
  }

  /** The alert banner's buttons. */
  handleAlert(id: string, action: "dismiss" | "takeover" | "resume") {
    const a = this.alerts.get(id);
    if (!a) return;
    if (action === "resume") return this.resumeChannel(a.channelId);
    this.alerts.delete(id);
    if (action === "takeover") {
      this.runs.event("takeover", a.channelId, {});
      this.log("info", `you took over in ${a.channelLabel}, the AI stays out until you resume it`);
      this.stopChannel(a.channelId, "takeover");
    } else this.pushLive();
  }

  private label(channelId: string) {
    const w = this.watched(channelId);
    return w ? channelLabel(w) : "a channel you no longer watch";
  }

  private alert(a: Omit<Alert, "id" | "t" | "channelLabel">, logAs: Record<string, unknown>) {
    const alert: Alert = { ...a, id: crypto.randomUUID(), t: Date.now(), channelLabel: this.label(a.channelId) };
    this.alerts.set(alert.id, alert);
    if (this.alerts.size > 50) this.alerts.delete(this.alerts.keys().next().value!);
    this.runs.event("alert", a.channelId, { kind: a.kind, ...logAs });
    this.log("warn", `⚠ ${alert.channelLabel}: ${a.reason}`);
    this.emit("alert", alert);
    this.pushLive();
  }

  /** Suspicion tracking; pauses the channel and alerts the owner when people press it. */
  private trackSuspicion(w: WatchedChannel, m: DMessage, aimed: boolean) {
    const cfg = this.getCfg();
    const names = allNames(this.getDc()!.user!);
    const hit = classify(cleanContent(m), names, cfg.suspicionKeywords);
    if (!hit || !(aimed || namesIt(cleanContent(m), names))) return;
    const { level, rule } = hit;
    this.log("info", `suspicion: ${level} (${rule}) from ${displayName(m.author)}`);
    this.runs.event("suspicion", w.id, { level, rule, authorId: m.author.id, names: allNames(m.author, m.member), messageId: m.id });
    if (level === "hint") return;
    const list = [...(this.suspects.get(w.id) ?? []).slice(-99), { t: Date.now(), level, authorId: m.author.id, author: displayName(m.author), text: cleanContent(m) }];
    this.suspects.set(w.id, list);
    const reason = pressing(list, cfg);
    if (!reason || this.blocked(w.id) || !(this.running || this.runs.active)) return;
    this.runs.event("pause", w.id, { scope: "channel", reason: "pressing" });
    this.alert({ kind: "pressing", channelId: w.id, reason: `paused: ${reason}`, messages: list.slice(-5).map(({ author, text }) => ({ author, text })) }, { authorId: m.author.id, names: allNames(m.author, m.member), messageId: m.id });
    this.stopChannel(w.id, "pause");
  }

  private watched(channelId: string) {
    return this.getCfg().watched.find((w) => w.id === channelId) ?? null;
  }

  /** Gateway MESSAGE_CREATE handler. */
  async onMessage(m: DMessage) {
    const cfg = this.getCfg();
    const dc = this.getDc();
    const w = this.watched(m.channel_id);
    if (!w || !dc?.user) return;
    const me = dc.user;
    const afterMe = this.lastAuthor.get(w.id) === me.id; // said right after the account spoke, so likely about it
    if (m.author.id === me.id) this.lastAuthor.set(w.id, me.id);
    if (m.author.id === me.id) return; // never reply to yourself (infinite loop guard)
    if (cfg.ignoreBots && m.author.bot) return;
    if (m.type !== undefined && m.type !== 0 && m.type !== 19) return; // only normal msgs + replies

    const isDM = !m.guild_id;
    const pinged = (m.mentions ?? []).some((u) => u.id === me.id);
    const repliedToMe = m.referenced_message?.author?.id === me.id;
    const mentioned = pinged || repliedToMe;
    const why = pinged ? "  ← pinged you" : repliedToMe ? "  ← replied to you" : "";
    this.log("in", `${channelLabel(w)} — ${displayName(m.author)}: ${cleanContent(m) || "(empty)"}${why}`);
    this.lastAuthor.set(w.id, m.author.id);
    this.receivedAt.set(m, Date.now());
    this.runs.event("message_in", w.id, {
      messageId: m.id,
      authorId: m.author.id,
      names: allNames(m.author, m.member),
      content: cleanContent(m),
      isDirect: mentioned || isDM,
      mentions: (m.mentions ?? []).map((u) => ({ userId: u.id, names: allNames(u, u.member) })),
      replyTo: m.referenced_message ? { messageId: m.referenced_message.id, userId: m.referenced_message.author.id, names: allNames(m.referenced_message.author) } : null,
    });
    this.trackSuspicion(w, m, mentioned || isDM || afterMe);
    this.pushLive();

    const wouldTrigger = cfg.trigger === "all" || (cfg.trigger === "mention" && (mentioned || isDM));
    if (!this.running) {
      if (wouldTrigger && (mentioned || isDM)) this.log("warn", "AI is stopped, so no reply. Hit the ▶ button to turn auto-replies on.");
      return;
    }
    const blocked = this.blocked(w.id);
    if (wouldTrigger && blocked) return this.log("info", `not replying: ${blocked}`);
    if (!wouldTrigger) {
      if (mentioned && cfg.trigger === "manual") this.log("info", "manual mode: not replying on its own (use ⚡)");
      return;
    }

    if (!mentioned && !isDM && Math.random() * 100 >= cfg.replyChance) {
      this.log("info", `rolled the dice (${cfg.replyChance}% chance) — staying quiet`);
      return;
    }
    const left = this.cooldownLeft(w.id);
    if (mentioned || isDM) {
      const q = this.queue.get(w.id) ?? [];
      this.queue.set(w.id, q);
      q.push(m);
      if (q.length > QUEUE_CAP) this.log("warn", `queue full in ${channelLabel(w)} — dropped ${displayName(q.shift()!.author)}'s message`);
      if (this.busy.has(w.id) || left > 0) this.log("info", `queued (${q.length} waiting)`);
      await this.work(w);
    } else if (this.busy.has(w.id)) {
      this.log("info", `already busy in ${channelLabel(w)} — skipping`);
    } else if (left > 0) {
      this.log("info", `cooldown — skipping (${Math.ceil(left / 1000)}s left)`);
    } else {
      await this.work(w, () => this.respond(w, [m]));
    }
  }

  /** "Reply now" button: answer whoever is waiting, or else the latest message, regardless of trigger rules and cooldown. */
  async replyNow(channelId: string) {
    const w = this.watched(channelId);
    if (!w) throw new Error("Channel isn't being watched");
    const blocked = this.blocked(w.id);
    if (blocked) throw new Error(`Not replying: ${blocked}`);
    const wake = this.waiting.get(w.id);
    if (wake) return wake();
    if (this.busy.has(w.id)) return this.log("info", `already writing a reply in ${channelLabel(w)} — skipping`);
    await this.work(w, () => this.respond(w, null));
  }

  private cooldownLeft(channelId: string) {
    return (this.lastSend.get(channelId) ?? 0) + this.getCfg().cooldownSec * 1000 - Date.now();
  }

  /** Wait until the channel may be sent to again; ⚡ and ■ cut it short. */
  private async cooldown(channelId: string) {
    for (let left; (left = this.cooldownLeft(channelId)) > 0; ) {
      const woken = await new Promise<boolean>((done) => {
        const timer = setTimeout(() => done(false), left);
        this.waiting.set(channelId, () => {
          clearTimeout(timer);
          done(true);
        });
      });
      this.waiting.delete(channelId);
      if (woken) return;
    }
  }

  /** One worker per channel: do `first` (if any), then keep answering whoever queued up meanwhile. */
  private async work(w: WatchedChannel, first?: () => Promise<void>) {
    if (this.busy.has(w.id)) return; // the running worker will get to the queue
    this.busy.add(w.id);
    try {
      await first?.();
      while (this.queue.get(w.id)?.length) {
        await this.cooldown(w.id);
        const batch = this.queue.get(w.id) ?? [];
        this.queue.delete(w.id);
        if (batch.length && this.mayAutoReply(w)) await this.respond(w, batch);
      }
    } finally {
      this.busy.delete(w.id);
    }
  }

  /** Checked again after every wait: the owner may have stopped it, gone manual or unwatched the channel meanwhile. */
  private mayAutoReply(w: WatchedChannel) {
    return this.running && this.getCfg().trigger !== "manual" && !!this.watched(w.id) && !this.blocked(w.id);
  }

  /** Generate and send (or draft) one answer per trigger. null = ⚡, which answers the latest message. */
  private async respond(w: WatchedChannel, triggers: DMessage[] | null) {
    const startedAt = Date.now();
    const job = { channelId: w.id, ctrl: new AbortController() };
    const signal = job.ctrl.signal;
    this.inflight.add(job);
    try {
      const cfg = this.getCfg();
      const dc = this.getDc();
      if (!dc?.user) throw new Error("Not connected to Discord");
      const me = dc.user;
      const history = (await dc.messages(w.id, cfg.contextMessages)).reverse(); // oldest → newest
      signal.throwIfAborted();
      const target = triggers?.at(-1) ?? [...history].reverse().find((h) => h.author.id !== me.id) ?? null;

      const lines = history.map((h) => {
        const who = displayName(h.author) + (h.author.id === me.id ? " (you)" : "");
        const re = h.referenced_message ? ` (replying to ${displayName(h.referenced_message.author)})` : "";
        return `[${who}]${re}: ${cleanContent(h)}`;
      });
      const where = w.guildId ? `#${w.name} in the server "${w.guildName}"` : `a DM (${w.name})`;
      const username = displayName(me);
      const fill = (s: string) => s.replaceAll("{username}", username).replaceAll("{where}", where).replaceAll("{channel}", w.name).replaceAll("{server}", w.guildName);

      const user = [
        `Recent messages, oldest first:`,
        `<chat>`,
        ...lines,
        `</chat>`,
        ...(triggers && triggers.length > 1
          ? [
              `${triggers.length} messages are waiting for your answer:`,
              ...triggers.map((t) => `- id ${t.id}, from ${displayName(t.author)}: "${cleanContent(t).slice(0, 300)}"`),
              `You are ${username}. Answer each of them separately. Write one block per id, and nothing outside the blocks:`,
              `<reply to="ID">${username}'s message answering that id, or SKIP</reply>`,
            ]
          : [
              target ? `Reply to ${displayName(target.author)}'s latest message ("${cleanContent(target).slice(0, 300)}").` : `Write your next message.`,
              `You are ${username}. Output only ${username}'s next message, or SKIP.`,
            ]),
      ].join("\n");
      if (triggers && triggers.length > 1) this.log("ai", `answering ${[...new Set(triggers.map((t) => displayName(t.author)))].join(" + ")} together`);

      // What's being answered: the triggers, plus whatever else those people said since the account last spoke.
      const unanswered = history.slice(history.findLastIndex((h) => h.author.id === me.id) + 1);
      const answering = (t: DMessage) => [t, ...unanswered.filter((h) => h.author.id === t.author.id)];
      const suspicious = (triggers ?? (target ? [target] : [])).flatMap(answering).some((m) => (classify(cleanContent(m), allNames(me))?.level ?? "hint") !== "hint");
      if (suspicious) this.log("ai", "someone's asking about it being an AI: deflecting");

      const prompt = effectivePrompt(cfg);
      const apiKey = cfg[PROVIDERS[cfg.provider].keyField];
      const filterOpts = { nword: cfg.slurFilter, extra: parseBlockedWords(cfg.blockedWords) };
      const guard = cfg.slurFilter
        ? "\n\nHard rule: never write racial slurs, including the n-word in any spelling, spacing or censored form, and never answer questions designed to make you say one (song lyrics, quotes, \"what did X say\"). If someone is baiting you, dodge or roast them instead."
        : "";
      let genMs = 0;
      let answers: { to: DMessage | null; text: string }[] = [];
      for (let attempt = 1; attempt <= 2; attempt++) {
        this.log("ai", `asking ${PROVIDERS[cfg.provider].label} (${cfg.model}) with ${lines.length} msgs of context…${attempt > 1 ? " (retry)" : ""}`);
        const extraNudge = attempt > 1 ? "\n\nYour last draft used a blocked word or repeated these instructions. Write a different reply with no slurs or blocked words." : "";
        const maxTokens = Math.max(cfg.maxTokens, Math.min(8000, cfg.maxTokens * (triggers?.length ?? 1))); // it's a per-reply limit
        const askedAt = Date.now();
        const system = fill(prompt) + guard + extraNudge + (suspicious ? DEFLECT : "");
        const raw = await complete({ provider: cfg.provider, apiKey, model: cfg.model, maxTokens, system, user, signal });
        genMs += Date.now() - askedAt;
        signal.throwIfAborted();

        let bodies: { to: DMessage | null; body: string }[] = [{ to: triggers && target, body: raw }];
        if (triggers && triggers.length > 1) {
          const blocks = parseReplies(raw, triggers.map((t) => t.id));
          if (blocks.size) {
            bodies = triggers.map((t) => ({ to: t, body: blocks.get(t.id) ?? "" }));
            const missed = triggers.filter((t) => !blocks.has(t.id)).map((t) => displayName(t.author));
            if (missed.length) this.log("warn", `the model left out an answer for ${missed.join(" + ")}`);
          } else {
            this.log("warn", "couldn't split the model's answer per person, using it as one message");
            bodies[0].body = raw.replace(/<\/?reply\b[^>]*>/gi, "");
          }
        }
        const all = bodies.filter((b) => !isSkip(b.body)).map((b) => ({ to: b.to, text: tidyOutput(b.body, username, cfg.aiTag, cfg.aiTagNewline) }));
        answers = all.filter(({ text }) => {
          const check = checkText(text, filterOpts);
          if (check.blocked) this.log("warn", `filter caught a ${check.reasons.join(" + ")} in the AI's reply: "${maskForLog(text, filterOpts)}"${attempt < 2 ? ", retrying once" : ", dropping it (nothing sent)"}`);
          const leak = suspicious && leaksPrompt(text, system);
          if (leak) this.log("warn", `the AI's reply repeats its instructions${attempt < 2 ? ", retrying once" : ", dropping it (nothing sent)"}`);
          return !check.blocked && !leak;
        });
        if (!all.length) this.log("ai", `model chose to stay quiet (SKIP)`);
        if (answers.length === all.length) break;
      }

      for (const [i, { to, text }] of answers.entries()) {
        const replyTo = cfg.replyAsReply ? to : null;
        const triggeredAt = (to && this.receivedAt.get(to)) ?? startedAt;
        const origin: Origin = { prompt, provider: cfg.provider, model: cfg.model, triggeredAt, genMs, batch: triggers?.length ?? 1 };
        if (cfg.sendMode === "draft") {
          const draft: Draft = {
            id: crypto.randomUUID(),
            channelId: w.id,
            channelLabel: channelLabel(w),
            replyTo: replyTo?.id ?? null,
            replyToText: replyTo ? `${displayName(replyTo.author)}: ${cleanContent(replyTo).slice(0, 120)}` : null,
            content: text,
            createdAt: Date.now(),
          };
          this.drafts.set(draft.id, draft);
          this.origins.set(draft.id, origin);
          this.lastSend.set(w.id, Date.now());
          this.emit("drafts", [...this.drafts.values()]);
          this.log("ai", `draft ready for ${channelLabel(w)} (not sent yet, hit Send on the Drafts card): ${text}`);
          continue;
        }
        if (i > 0 && !cfg.typingSim) await sleep(this.batchGapMs()); // fake typing is already a gap
        const maySend = () => !signal.aborted && (!triggers || this.mayAutoReply(w));
        try {
          await this.deliver(w, text, replyTo?.id ?? null, origin, maySend);
        } catch (e) {
          if (!maySend()) return this.log("info", `stopped — not sending ${answers.length - i} finished repl${answers.length - i === 1 ? "y" : "ies"}`);
          this.log("error", (e as Error).message); // one failed send shouldn't cost the others their answer
        }
      }
    } catch (e) {
      if (signal.aborted) this.log("info", `stopped — dropped the reply being written in ${channelLabel(w)}`);
      else this.log("error", (e as Error).message);
    } finally {
      this.inflight.delete(job);
    }
  }

  private async deliver(w: WatchedChannel, text: string, replyTo: string | null, origin: Origin | undefined, maySend: () => boolean) {
    const cfg = this.getCfg();
    const dc = this.getDc();
    if (!dc) throw new Error("Not connected to Discord");
    if (!maySend()) throw new Error("Stopped before sending");
    if (cfg.typingSim) {
      await dc.typing(w.id).catch(() => {});
      await sleep(Math.min(1200 + text.length * 45, 8000));
    }
    const sent = await dc.send(w.id, text, replyTo ? { messageId: replyTo, guildId: w.guildId } : undefined, maySend);
    this.lastAuthor.set(w.id, dc.user!.id);
    this.lastSend.set(w.id, Date.now());
    this.log("out", `${channelLabel(w)} — you: ${text}`);
    const { prompt, triggeredAt, ...rest } = origin ?? {};
    this.runs.event("message_out", w.id, { messageId: sent?.id, content: text, replyToMessageId: replyTo, latencyMs: triggeredAt && Date.now() - triggeredAt, ...rest }, prompt);
    this.pushLive();
  }

  async sendDraft(id: string, content?: string) {
    const d = this.drafts.get(id);
    if (!d) throw new Error("Draft not found");
    const w = this.watched(d.channelId) ?? { id: d.channelId, name: d.channelLabel, guildId: null, guildName: "" };
    const text = (content ?? d.content).slice(0, 2000);
    const job = { channelId: d.channelId, ctrl: new AbortController() };
    this.drafts.delete(id);
    this.emit("drafts", [...this.drafts.values()]);
    this.inflight.add(job);
    try {
      await this.deliver(w, text, d.replyTo, this.origins.get(id), () => !job.ctrl.signal.aborted);
      this.origins.delete(id);
    } catch (e) {
      this.drafts.set(id, { ...d, content: text }); // never lose what the owner wrote
      this.emit("drafts", [...this.drafts.values()]);
      this.log("error", (e as Error).message);
      throw e;
    } finally {
      this.inflight.delete(job);
    }
  }

  discardDraft(id: string) {
    this.drafts.delete(id);
    this.origins.delete(id);
    this.emit("drafts", [...this.drafts.values()]);
  }
}
