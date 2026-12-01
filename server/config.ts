import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Config, PublicConfig, SecretKey } from "../shared/types.ts";

export type { Config, WatchedChannel, TriggerMode, SendMode } from "../shared/types.ts";

export const SECRET_KEYS: SecretKey[] = ["discordToken", "anthropicKey", "silkKey", "sttKey"];

export const DEFAULT_SYSTEM_PROMPT = `You are {username}, chatting on Discord in {where}.
Write the next message exactly like {username} would: casual, short, match the tone and slang of the chat. Lowercase is fine. One message only, usually one line.
Output ONLY the message text: no name prefix, no quotes, no explanations.
If there's nothing worth saying, output exactly SKIP.`;

export const DEFAULTS: Config = {
  discordToken: "",
  anthropicKey: "",
  silkKey: "",
  provider: "anthropic",
  model: "claude-haiku-5-5",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  systemPrompts: {},
  trigger: "mention",
  sendMode: "draft",
  cooldownSec: 20,
  replyChance: 100,
  contextMessages: 25,
  maxTokens: 300,
  typingSim: true,
  replyAsReply: true,
  aiTag: "",
  aiTagNewline: false,
  splitMessages: true,
  maxParts: 4,
  autoSplit: false,
  typingWpm: 70,
  typingJitter: 30,
  allowEdits: true,
  ignoreBots: true,
  saveSecrets: false,
  slurFilter: true,
  blockedWords: "",
  suspicionKeywords: "",
  pressRepeat: 2,
  pressPeople: 2,
  pressWindowMin: 10,
  detectMinors: true,
  dmsInRuns: true,
  killAll: false,
  killedUsers: [],
  stoppedChannels: {},
  watched: [],
  media: true,
  mediaImages: true,
  mediaGifs: true,
  mediaVideos: true,
  mediaVoice: true,
  mediaStickers: true,
  mediaCap: 4,
  mediaMaxMB: 25,
  mediaMaxSec: 180,
  listenDelay: true,
  sttUrl: "https://api.groq.com/openai/v1",
  sttKey: "",
  sttModel: "whisper-large-v3",
  visionProvider: "anthropic",
  visionModel: "claude-haiku-5-5",
  visionCapable: {},
};

const FILE = process.env.DMCP_CONFIG || new URL("../config.json", import.meta.url); // the mock points this at a temp file

export function loadConfig(): Config {
  // Env vars win over the file so you never have to save keys to disk.
  const env: Partial<Config> = {};
  if (process.env.DISCORD_TOKEN) env.discordToken = process.env.DISCORD_TOKEN;
  if (process.env.ANTHROPIC_API_KEY) env.anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (process.env.SILK_API_KEY) env.silkKey = process.env.SILK_API_KEY;
  if (process.env.STT_API_KEY) env.sttKey = process.env.STT_API_KEY;

  let file: Partial<Config> = {};
  if (existsSync(FILE)) {
    try {
      file = JSON.parse(readFileSync(FILE, "utf8")) as Partial<Config>;
    } catch (e) {
      console.warn(`[config] couldn't parse config.json, using defaults: ${(e as Error).message}`);
    }
  }
  if (!cleanUrl(file.sttUrl)) delete file.sttUrl; // hand-edited
  return { ...DEFAULTS, ...file, ...env };
}

export function saveConfig(cfg: Config): void {
  const out: Partial<Config> = { ...cfg };
  if (!cfg.saveSecrets) for (const k of SECRET_KEYS) delete out[k];
  writeFileSync(FILE, JSON.stringify(out, null, 2));
}

/** Config safe to hand to the browser: secrets replaced with "is it set" booleans. */
export function publicConfig(cfg: Config): PublicConfig {
  const { discordToken, anthropicKey, silkKey, sttKey, ...rest } = cfg;
  return {
    ...rest,
    has: { discordToken: !!discordToken, anthropicKey: !!anthropicKey, silkKey: !!silkKey, sttKey: !!sttKey },
  };
}

const isLocal = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
/** A key is sent there, so https only unless it's on this PC. Nothing but host and path: the url is shown and logged. */
function cleanUrl(v: unknown): string | null {
  if (typeof v !== "string" || !URL.canParse(v.trim())) return null;
  const u = new URL(v.trim());
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal(u))) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.href.replace(/\/+$/, "");
}
/** Local servers usually need no key; Silk falls back to the Silk key. */
export const sttKeyFor = (cfg: Config) => cfg.sttKey || (new URL(cfg.sttUrl).host === "api.silkcompute.com" ? cfg.silkKey : "");
export const sttReady = (cfg: Config) => !!cfg.sttModel && (!!sttKeyFor(cfg) || isLocal(new URL(cfg.sttUrl)));

/** Apply a partial update from the UI with light validation. Empty secret strings are ignored (= keep current). */
export function applyPatch(cfg: Config, patch: Record<string, unknown>): Config {
  const next = { ...cfg };
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  for (const [k, v] of Object.entries(patch)) {
    switch (k) {
      case "discordToken":
      case "anthropicKey":
      case "silkKey":
      case "sttKey":
        if (typeof v === "string" && v.trim()) next[k] = v.trim().replace(/^"|"$/g, "");
        if (v === null) next[k] = ""; // explicit clear
        break;
      case "provider":
        if (v === "anthropic" || v === "silk") next.provider = v;
        break;
      case "model":
      case "systemPrompt":
      case "aiTag":
      case "blockedWords":
      case "suspicionKeywords":
        if (typeof v === "string") next[k] = v;
        break;
      case "systemPrompts": // merged: only the models in the patch change; null = back to the default
        next.systemPrompts = { ...cfg.systemPrompts };
        for (const [model, prompt] of Object.entries(v ?? {})) {
          if (!/^(anthropic|silk):./.test(model)) continue;
          if (typeof prompt === "string") next.systemPrompts[model] = prompt;
          else if (prompt === null) delete next.systemPrompts[model];
        }
        break;
      case "trigger":
        if (v === "mention" || v === "all" || v === "manual") next.trigger = v;
        break;
      case "sendMode":
        if (v === "auto" || v === "draft") next.sendMode = v;
        break;
      case "cooldownSec":
        next.cooldownSec = num(v, 0, 3600, cfg.cooldownSec);
        break;
      case "replyChance":
        next.replyChance = num(v, 0, 100, cfg.replyChance);
        break;
      case "contextMessages":
        next.contextMessages = num(v, 1, 100, cfg.contextMessages);
        break;
      case "maxTokens":
        next.maxTokens = num(v, 16, 8000, cfg.maxTokens);
        break;
      case "maxParts":
        next.maxParts = Math.round(num(v, 2, 8, cfg.maxParts));
        break;
      case "typingWpm":
        next.typingWpm = num(v, 20, 200, cfg.typingWpm);
        break;
      case "typingJitter":
        next.typingJitter = num(v, 0, 80, cfg.typingJitter);
        break;
      case "pressRepeat":
      case "pressPeople":
        next[k] = Math.round(num(v, 1, 20, cfg[k]));
        break;
      case "pressWindowMin":
        next.pressWindowMin = num(v, 1, 1440, cfg.pressWindowMin);
        break;
      case "sttUrl": {
        const url = cleanUrl(v);
        if (!url) throw new Error("The speech-to-text server must be an https:// address (http:// only for localhost)");
        next.sttUrl = url;
        break;
      }
      case "sttModel":
      case "visionModel":
        if (typeof v === "string") next[k] = v.trim();
        break;
      case "visionProvider":
        if (v === "anthropic" || v === "silk") next.visionProvider = v;
        break;
      case "visionCapable": // merged, like systemPrompts
        next.visionCapable = { ...cfg.visionCapable };
        for (const [model, on] of Object.entries(v ?? {})) if (/^(anthropic|silk):./.test(model)) next.visionCapable[model] = !!on;
        break;
      case "mediaCap":
        next.mediaCap = Math.round(num(v, 0, 10, cfg.mediaCap));
        break;
      case "mediaMaxMB":
        next.mediaMaxMB = num(v, 1, 100, cfg.mediaMaxMB);
        break;
      case "mediaMaxSec":
        next.mediaMaxSec = num(v, 5, 600, cfg.mediaMaxSec);
        break;
      case "media":
      case "mediaImages":
      case "mediaGifs":
      case "mediaVideos":
      case "mediaVoice":
      case "mediaStickers":
      case "listenDelay":
      case "detectMinors":
      case "dmsInRuns":
      case "splitMessages":
      case "autoSplit":
      case "allowEdits":
      case "typingSim":
      case "replyAsReply":
      case "ignoreBots":
      case "saveSecrets":
      case "slurFilter":
      case "aiTagNewline":
        next[k] = !!v;
        break;
    }
  }
  // a key belongs to the server it was entered for: never send it to another one
  if (new URL(next.sttUrl).origin !== new URL(cfg.sttUrl).origin && !patch.sttKey) next.sttKey = "";
  return next;
}
