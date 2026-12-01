// Media understanding: turns pictures, GIFs, videos, voice messages and stickers into a short text the model can read.
// Results (text only, never the media itself) are cached under data/media-cache/, so each item is processed once.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Config, MediaUsage } from "../shared/types.ts";
import { minorSignal } from "./detectors.ts";
import type { DMessage } from "./discord.ts";

const DIR = process.env.DMCP_MEDIA || fileURLToPath(new URL("../data/media-cache/", import.meta.url)); // the mock points this at a temp folder
const TMP = join(DIR, "tmp");

export type MediaKind = "image" | "gif" | "video" | "voice" | "audio" | "sticker" | "file";

export interface MediaItem {
  key: string; // what the result is cached under
  kind: MediaKind;
  name: string;
  from: "attachment" | "embed" | "sticker";
  urls: string[]; // the media itself
  stills: string[]; // pictures of it, best first
  sec: number | null;
  size: number;
}

// ---------- what's in a message ----------
const VOICE_FLAG = 1 << 13;
const MAX_EDGE = 1568; // more pixels than this only cost tokens
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32); // ids and urls come from outside and become file names

/** Asks Discord's media proxy for a resized still, so nothing has to be resized here. */
function still(m: { proxy_url?: string; width?: number | null; height?: number | null }): string[] {
  if (!m.proxy_url || !URL.canParse(m.proxy_url)) return [];
  const u = new URL(m.proxy_url);
  u.searchParams.set("format", "webp");
  if (m.width && m.height) {
    const scale = Math.min(1, MAX_EDGE / Math.max(m.width, m.height));
    u.searchParams.set("width", String(Math.max(1, Math.round(m.width * scale))));
    u.searchParams.set("height", String(Math.max(1, Math.round(m.height * scale))));
  }
  return [u.href];
}

/** Text from outside (names, transcripts, captions): can't break out of its brackets, quotes or line. */
export const plain = (s: string, max = 1500) =>
  s.replace(/\s+/g, " ").replaceAll("[", "(").replaceAll("]", ")").replaceAll("<", "‹").replaceAll(">", "›").replaceAll('"', "'").trim().slice(0, max);

export function itemsOf(m: DMessage): MediaItem[] {
  const items: MediaItem[] = [];
  for (const a of m.attachments ?? []) {
    const type = a.content_type ?? "";
    const kind: MediaKind = (m.flags ?? 0) & VOICE_FLAG ? "voice" : type.startsWith("image/gif") ? "gif" : type.startsWith("image/") ? "image" : type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "audio" : "file";
    const urls = a.url ? [a.url] : [];
    items.push({ key: hash(`attachment:${a.id}`), kind, name: plain(a.filename, 200), from: "attachment", urls, stills: kind === "video" ? still(a) : [...still(a), ...urls], sec: a.duration_secs ?? null, size: a.size ?? 0 });
  }
  for (const s of m.sticker_items ?? []) {
    const ext = ({ 1: "png", 2: "png", 4: "gif" } as Record<number, string>)[s.format_type]; // Lottie stickers have no picture
    const stills = ext && /^\d+$/.test(s.id) ? [`https://media.discordapp.net/stickers/${s.id}.${ext}?size=320`] : [];
    items.push({ key: hash(`sticker:${s.id}`), kind: stills.length ? "sticker" : "file", name: plain(s.name, 200), from: "sticker", urls: [], stills, sec: null, size: 0 });
  }
  for (const e of m.embeds ?? []) {
    const kind = ({ gifv: "gif", image: "image", video: "video" } as Record<string, MediaKind>)[e.type ?? ""];
    const id = e.url ?? e.thumbnail?.url;
    if (!kind || !id) continue;
    // only Discord's copies (proxy_url): the original host could be anything
    const stills = e.thumbnail ? [...still(e.thumbnail), ...(e.thumbnail.proxy_url ? [e.thumbnail.proxy_url] : [])] : [];
    items.push({ key: hash(`embed:${id}`), kind, name: kind, from: "embed", urls: e.video?.proxy_url ? [e.video.proxy_url] : [], stills, sec: null, size: 0 });
  }
  return items;
}

export const clock = (sec: number) => `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;

// ---------- downloading ----------
/** Trying again won't help. */
class Skip extends Error {}

const HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net", "images-ext-1.discordapp.net", "images-ext-2.discordapp.net"]);

/** The first url that works. Only ever talks to Discord: a message must not be able to make this PC fetch anything else. */
export async function download(urls: string[], maxBytes: number): Promise<Buffer> {
  let error: Error = new Skip("there's nothing to download");
  for (const url of urls) {
    try {
      if (!URL.canParse(url) || new URL(url).protocol !== "https:" || !HOSTS.has(new URL(url).host)) throw new Skip("it isn't hosted by Discord");
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
      if (!res.ok) throw new Error(`download failed (${res.status}${res.status === 403 || res.status === 404 ? ": the link expired or it was deleted" : ""})`);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body ?? []) {
        size += c.length;
        if (size > maxBytes) throw new Skip("it's too big"); // also ends the download
        chunks.push(c);
      }
      return Buffer.concat(chunks);
    } catch (e) {
      error = e as Error;
    }
  }
  throw error;
}

// ---------- the pipeline ----------
/** What became of an item; `text` null = not understood, the model sees the plain fallback. */
export interface Result {
  text: string | null;
  error: string | null;
  sec: number | null;
  bytes: number; // downloaded
  ms: number;
  provider: string; // who was asked, e.g. "anthropic:claude-haiku-5-5"
}

export class Media {
  ffmpeg = false; // set by server.ts once found
  usage: Record<string, MediaUsage> = {};
  private getCfg: () => Config;
  private known = new Map<string, string>(); // key → text
  private failed = new Map<string, number>(); // key → don't try again before
  private busy = new Map<string, Promise<void>>();

  constructor(getCfg: () => Config) {
    this.getCfg = getCfg;
    try {
      rmSync(TMP, { recursive: true, force: true }); // left behind by a crash
      mkdirSync(TMP, { recursive: true });
      this.usage = JSON.parse(readFileSync(join(DIR, "usage.json"), "utf8"));
    } catch {
      /* nothing there yet */
    }
  }

  private on(kind: MediaKind) {
    const c = this.getCfg();
    return c.media && { image: c.mediaImages, gif: c.mediaGifs, video: c.mediaVideos, voice: c.mediaVoice, audio: c.mediaVoice, sticker: c.mediaStickers, file: false }[kind];
  }

  /** The text for an item that was already understood, or null. */
  peek(item: MediaItem): string | null {
    if (!this.on(item.kind)) return null;
    const hit = this.known.get(item.key);
    if (hit) return hit;
    try {
      const file = join(DIR, `${item.key}.json`);
      if (!existsSync(file)) return null;
      const { text } = JSON.parse(readFileSync(file, "utf8")) as { text: string };
      this.remember(item, text, false);
      return text;
    } catch {
      return null; // half-written by a crash
    }
  }

  private remember(item: MediaItem, text: string, save: boolean) {
    this.known.set(item.key, text);
    if (this.known.size > 1000) this.known.delete(this.known.keys().next().value!);
    if (save && !minorSignal(text)) this.write(`${item.key}.json`, { text }); // ages are never written to disk
  }

  private write(file: string, data: unknown) {
    try {
      writeFileSync(join(DIR, file), JSON.stringify(data));
    } catch {
      /* a full disk must not stop the bot */
    }
  }

  count(what: keyof MediaUsage, n: number) {
    const day = new Date().toLocaleDateString("sv");
    (this.usage[day] ??= { visionCalls: 0, sttSec: 0 })[what] += n;
    this.usage = Object.fromEntries(Object.entries(this.usage).sort().slice(-7));
    this.write("usage.json", this.usage);
  }

  /** Turned on, and didn't just fail. */
  canTry(item: MediaItem) {
    return this.on(item.kind) && (this.failed.get(item.key) ?? 0) < Date.now();
  }

  /** Processes an item once, however many callers ask. Never throws. `done` runs for the call that started it. */
  understand(item: MediaItem, done: (r: Result) => void): Promise<void> {
    const running = this.busy.get(item.key);
    if (running) return running;
    const started = Date.now();
    const r: Result = { text: null, error: null, sec: item.sec, bytes: 0, ms: 0, provider: "" };
    const job = this.process(item, r)
      .then(({ text, keep }) => this.remember(item, (r.text = text), keep))
      .catch((e: Error) => {
        r.error = e.message;
        if (this.failed.size > 1000) this.failed.clear();
        this.failed.set(item.key, e instanceof Skip ? Infinity : Date.now() + 60_000);
      })
      .then(() => {
        r.ms = Date.now() - started;
        this.busy.delete(item.key);
        done(r);
      });
    this.busy.set(item.key, job);
    return job;
  }

  /** keep = false: incomplete, so it isn't cached on disk. Fills in the rest of `r` on the way. */
  private async process(item: MediaItem, _r: Result): Promise<{ text: string; keep: boolean }> {
    const cfg = this.getCfg();
    if (item.size > this.maxBytes()) throw new Skip(`it's bigger than ${cfg.mediaMaxMB} MB`);
    if ((item.sec ?? 0) > cfg.mediaMaxSec) throw new Skip(`it's longer than ${clock(cfg.mediaMaxSec)}`);
    throw new Skip(`nothing to read a ${item.kind} with`);
  }

  private maxBytes() {
    return this.getCfg().mediaMaxMB * 1024 * 1024;
  }
}
