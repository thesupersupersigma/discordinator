// Debug echo: posts activity-log lines into Discord, so the owner can follow along there. Off unless he turns it on.
import type { Config, LogLevel } from "../shared/types.ts";
import type { DiscordClient, DMessage, DUser } from "./discord.ts";
import { inCrisis, minorSignal } from "./detectors.ts";
import { maskForLog, parseBlockedWords } from "./filter.ts";
import { leaksPrompt } from "./suspicion.ts";

/** How every line starts, and how the engine knows its own debug messages (also after a restart, or if the gateway is faster than the REST answer). */
const MARK = "-# [debug] ";
export const isDebug = (m: Pick<DMessage, "author" | "content"> | null | undefined, me: DUser) => m?.author?.id === me.id && !!m.content?.startsWith(MARK.trim());

const LEVELS: Record<Config["debugLevel"], LogLevel[]> = { error: ["error"], warn: ["error", "warn"], info: ["error", "warn", "info"], all: ["error", "warn", "info", "in", "out", "ai"] };
const MAX_WAITING = 200;
interface Line {
  channelId: string | null; // where it happened
  line: string;
}

export class Echo {
  gapMs = 5000; // never more than one message per gap; tests shorten it
  private waiting: Line[] = [];
  private skipped = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private getCfg: () => Config;
  private getDc: () => DiscordClient | null;
  private onError: (text: string) => void; // must not come back here

  constructor(getCfg: () => Config, getDc: () => DiscordClient | null, onError: (text: string) => void) {
    this.getCfg = getCfg;
    this.getDc = getDc;
    this.onError = onError;
  }

  /** Where a line goes, or null. The kill switch also silences it in the channels people talk in. */
  private target(channelId: string | null): string | null {
    const { debugEcho, debugChannel, killAll, watched } = this.getCfg();
    if (debugEcho === "channel") return debugChannel?.id ?? null;
    return debugEcho === "same" && !killAll && watched.some((w) => w.id === channelId) ? channelId : null;
  }

  /** `hush` = it comes from the under-18 or crisis detector: nothing but the fact that one fired gets out. */
  push(level: LogLevel, text: string, channelId: string | null, hush: boolean) {
    if (!LEVELS[this.getCfg().debugLevel].includes(level) || !this.target(channelId)) return;
    this.waiting.push({ channelId, line: `${MARK}${level} ${hush || minorSignal(text) || inCrisis(text) ? "a guardrail fired" : this.safe(text)}` });
    if (this.waiting.length > MAX_WAITING) this.skipped += this.waiting.splice(0, 1).length;
    this.timer ??= setTimeout(() => void this.flush(), this.gapMs);
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting = [];
    this.skipped = 0;
  }

  /** No keys, no server addresses, no prompt text, nothing the filter would stop, one line. */
  private safe(text: string) {
    const cfg = this.getCfg();
    for (const s of [cfg.discordToken, ...Object.values(cfg.providerKeys)]) if (s) text = text.replaceAll(s, "•••");
    for (const url of Object.values(cfg.providerUrls)) text = text.replaceAll(new URL(url).host, "•••");
    if ([cfg.systemPrompt, ...Object.values(cfg.systemPrompts)].some((p) => leaksPrompt(text, p))) return "(hidden: it has prompt text in it)";
    return maskForLog(text.replace(/\s+/g, " ").trim(), { nword: cfg.slurFilter, extra: parseBlockedWords(cfg.blockedWords) }).slice(0, 400);
  }

  private async flush() {
    const dc = this.getDc();
    this.waiting = this.waiting.filter((l) => this.target(l.channelId)); // turned off or moved meanwhile
    if (dc?.user && this.waiting.length) {
      const to = this.target(this.waiting[0].channelId)!;
      const skipped = this.skipped ? `${MARK}${this.skipped} older lines skipped` : "";
      this.skipped = 0;
      let body = skipped;
      const rest: Line[] = [];
      for (const l of this.waiting) {
        const longer = body ? `${body}\n${l.line}` : l.line;
        if (this.target(l.channelId) === to && !rest.some((r) => this.target(r.channelId) === to) && longer.length <= 2000) body = longer;
        else rest.push(l);
      }
      this.waiting = rest;
      await dc.send(to, body, undefined, () => this.getDc() === dc && this.target(to) === to).catch((e: Error) => this.onError(`couldn't echo to Discord: ${e.message}`));
    } else this.waiting = [];
    this.timer = this.waiting.length ? setTimeout(() => void this.flush(), this.gapMs) : undefined;
  }
}
