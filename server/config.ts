import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Config, ProviderId, PublicConfig, ReasoningLevel, SecretKey, WatchedChannel } from "../shared/types.ts";
import { DEFAULT_GRID } from "./schedule.ts";
import { cleanUrl, isModelKey, isProvider, optInHost, pickPlainHttp, PROVIDERS, urlOf } from "./providers.ts";

export type { Config, WatchedChannel, TriggerMode, SendMode } from "../shared/types.ts";

export const SECRET_KEYS: SecretKey[] = ["discordToken", "providerKeys"];

export const DEFAULT_SYSTEM_PROMPT = `You are {username}, chatting on Discord in {where}.
Write the next message exactly like {username} would: casual, short, match the tone and slang of the chat. Lowercase is fine. One message only, usually one line.
Output ONLY the message text: no name prefix, no quotes, no explanations.
If there's nothing worth saying, output exactly SKIP.`;

const LEVELS: ReasoningLevel[] = ["off", "minimal", "low", "medium", "high", "max"];

export const DEFAULTS: Config = {
  discordToken: "",
  providerKeys: {},
  providerUrls: {},
  plainHttp: {},
  providerLabels: {},
  localTimeoutSec: 240,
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
  humanTiming: true,
  noticeActive: [2, 20],
  noticeIdle: [30, 300],
  activeMin: 5,
  readWpm: 250,
  maxWaitSec: 360,
  schedule: false,
  scheduleGrid: DEFAULT_GRID,
  scheduleJitterMin: 20,
  dayOffChance: 0,
  awayMaxAgeMin: 120,
  presence: false,
  lurk: [],
  lurkChance: 5,
  lurkReactChance: 10,
  lurkMinMessages: 4,
  lurkWindowMin: 5,
  lurkEveryMin: 30,
  reactions: false,
  allowEdits: true,
  ignoreBots: true,
  saveSecrets: false,
  debugEcho: "off",
  debugChannel: null,
  debugLevel: "info",
  showThinking: false,
  slurFilter: true,
  blockedWords: "",
  suspicionKeywords: "",
  alertFirst: true,
  pressRepeat: 2,
  pressPeople: 2,
  pressWindowMin: 10,
  loopReplies: 6,
  loopWindowMin: 5,
  loopFastSec: 8,
  rateCap: 20,
  detectMinors: true,
  stopMinors: true,
  minorBlockedWords: "",
  screen: false,
  screenProvider: "anthropic",
  screenModel: "claude-haiku-5-5",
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
  sttProvider: "groq",
  sttModel: "whisper-large-v3",
  visionProvider: "anthropic",
  visionModel: "claude-haiku-5-5",
  visionCapable: {},
  reasoning: {},
  noReasoning: {},
  thinkingBudget: 4000,
  profiles: false,
  profilesOff: [],
  notes: false,
  dontRemember: [],
  refreshHours: 3,
  wipeNotes: false,
  personas: {},
  memProvider: "anthropic",
  memModel: "claude-haiku-5-5",
};

const FILE = process.env.DMCP_CONFIG || new URL("../config.json", import.meta.url); // the mock points this at a temp file

/** Env vars win over the file so you never have to save keys to disk. Cloud providers only: an editable address isn't tied to a key in the environment. */
function envKeys(sttProvider: ProviderId): Record<ProviderId, string> {
  const keys: Record<ProviderId, string> = {};
  if (process.env.STT_API_KEY) keys[sttProvider] = process.env.STT_API_KEY; // from before there were per-provider names
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const v = process.env[`${id.toUpperCase()}_API_KEY`];
    if (v && p.group === "cloud") keys[id] = v;
  }
  return keys;
}
let env: { discordToken?: string; keys: Record<ProviderId, string> } = { keys: {} };

function readFile(): Partial<Config> {
  if (!existsSync(FILE)) return {};
  try {
    return migrate(JSON.parse(readFileSync(FILE, "utf8")));
  } catch (e) {
    console.warn(`[config] couldn't parse config.json, using defaults: ${(e as Error).message}`);
    return {};
  }
}

/** Before the provider registry there were two key fields and a speech-to-text server with its own key. */
function migrate({ anthropicKey, silkKey, sttKey, sttUrl, ...file }: Partial<Config> & Record<"anthropicKey" | "silkKey" | "sttKey" | "sttUrl", string | undefined>): Partial<Config> {
  const keys: Record<ProviderId, string> = {};
  if (anthropicKey) keys.anthropic = anthropicKey;
  if (silkKey) keys.silk = silkKey;
  if (sttUrl !== undefined || sttKey) {
    const url = cleanUrl(sttUrl ?? PROVIDERS.groq.url);
    const known = Object.keys(PROVIDERS).find((id) => PROVIDERS[id].group === "cloud" && PROVIDERS[id].stt && PROVIDERS[id].url === url);
    const id = known ?? (url ? "custom" : "groq");
    if (id === "custom") {
      file.providerUrls = { custom: url!, ...file.providerUrls };
      file.providerLabels = { custom: "Speech-to-text server", ...file.providerLabels };
    }
    file.sttProvider ??= id;
    const key = sttKey || (url && new URL(url).host === new URL(PROVIDERS.silk.url).host ? silkKey : "");
    if (key && url) keys[id] = key; // without a valid address nobody knows which server it was for
  }
  return { ...file, providerKeys: { ...keys, ...file.providerKeys } };
}

export function loadConfig(): Config {
  const cfg: Config = { ...DEFAULTS, ...readFile() };
  // hand-edited: keep only what makes sense
  const pick = (m: Record<string, unknown>, ok: (id: ProviderId, v: string) => boolean) =>
    Object.fromEntries(Object.entries(m ?? {}).filter((e): e is [string, string] => isProvider(e[0]) && typeof e[1] === "string" && ok(e[0], e[1])));
  cfg.providerKeys = pick(cfg.providerKeys, (_id, v) => !!v);
  cfg.plainHttp = pickPlainHttp(cfg.plainHttp);
  // one that needs the opt-in stays without it: it may be this PC's own, once its VPN is on. Until then nothing is sent there (missing())
  const tidy = (v: string) => cleanUrl(v, { [optInHost(v) ?? ""]: true });
  cfg.providerUrls = pick(cfg.providerUrls, (id, v) => PROVIDERS[id].group !== "cloud" && tidy(v) === v);
  cfg.providerLabels = pick(cfg.providerLabels, (id) => PROVIDERS[id].group === "custom");
  for (const k of ["provider", "visionProvider", "memProvider", "screenProvider"] as const) if (!isProvider(cfg[k]) || PROVIDERS[cfg[k]].sttOnly) cfg[k] = DEFAULTS[k];
  if (!isProvider(cfg.sttProvider) || !PROVIDERS[cfg.sttProvider].stt) cfg.sttProvider = DEFAULTS.sttProvider;
  env = { discordToken: process.env.DISCORD_TOKEN, keys: envKeys(cfg.sttProvider) };
  return { ...cfg, discordToken: env.discordToken || cfg.discordToken, providerKeys: { ...cfg.providerKeys, ...env.keys } };
}

export function saveConfig(cfg: Config): void {
  const out: Partial<Config> = { ...cfg };
  if (!cfg.saveSecrets) for (const k of SECRET_KEYS) delete out[k];
  else {
    // what came from an env var isn't written; what the file had in its place stays
    const before = readFile();
    if (env.discordToken && cfg.discordToken === env.discordToken) out.discordToken = before.discordToken;
    const keys = { ...cfg.providerKeys };
    for (const [id, key] of Object.entries(env.keys)) {
      if (keys[id] !== key) continue;
      delete keys[id];
      if (before.providerKeys?.[id]) keys[id] = before.providerKeys[id];
    }
    out.providerKeys = keys;
  }
  writeFileSync(FILE, JSON.stringify(out, null, 2));
}

/** Out of memory, and off the disk once this is saved. Keys in environment variables come back with the next start. */
export function forgetSecrets(cfg: Config): Config {
  env = { keys: {} };
  return { ...cfg, discordToken: "", providerKeys: {} };
}

/** Config safe to hand to the browser: secrets replaced with "is it set" booleans. */
export function publicConfig(cfg: Config): PublicConfig {
  const { discordToken, providerKeys, ...rest } = cfg;
  return { ...rest, has: { discordToken: !!discordToken, providerKeys: Object.fromEntries(Object.entries(providerKeys).map(([id, key]) => [id, !!key])) } };
}

const secret = (v: string) => v.trim().replace(/^"|"$/g, "");
const perProvider = (v: unknown) => Object.entries((v ?? {}) as Record<string, unknown>).filter(([id]) => isProvider(id));

/** A channel as the browser sends it. */
export function cleanChannel(v: unknown): WatchedChannel {
  const w = v as Partial<WatchedChannel> | null;
  if (!w?.id || !/^\d+$/.test(w.id) || (w.guildId && !/^\d+$/.test(w.guildId))) throw new Error("Bad channel");
  return { id: String(w.id), name: String(w.name ?? "?"), guildId: w.guildId ? String(w.guildId) : null, guildName: String(w.guildName ?? "") };
}

/** Apply a partial update from the UI with light validation. Empty secret strings are ignored (= keep current). */
export function applyPatch(cfg: Config, patch: Record<string, unknown>): Config {
  const next = { ...cfg };
  if (patch.plainHttp) next.plainHttp = pickPlainHttp({ ...cfg.plainHttp, ...patch.plainHttp }); // merged, and before the addresses that need it
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  for (const [k, v] of Object.entries(patch)) {
    switch (k) {
      case "discordToken":
        if (typeof v === "string" && v.trim()) next[k] = secret(v);
        if (v === null) next[k] = ""; // explicit clear
        break;
      case "providerKeys": // these three are merged: only the providers in the patch change; null = remove
        next.providerKeys = { ...cfg.providerKeys };
        for (const [id, key] of perProvider(v)) {
          if (typeof key === "string" && key.trim()) next.providerKeys[id] = secret(key);
          else if (key === null) delete next.providerKeys[id];
        }
        break;
      case "providerUrls":
        next.providerUrls = { ...cfg.providerUrls };
        for (const [id, address] of perProvider(v)) {
          if (PROVIDERS[id].group === "cloud") continue;
          const url = cleanUrl(address, next.plainHttp);
          if (address === null) delete next.providerUrls[id];
          else if (url) next.providerUrls[id] = url;
          else if (optInHost(address)) throw new Error("This address isn't on a private network. Tick “Allow plain http:// to this address” under the address field if it's yours, or use https://");
          else throw new Error("The address must look like https://host/path or http://host:port/path, without a login or anything after a ? or #");
        }
        break;
      case "providerLabels":
        next.providerLabels = { ...cfg.providerLabels };
        for (const [id, label] of perProvider(v)) {
          if (PROVIDERS[id].group !== "custom") continue;
          if (typeof label === "string" && label.trim()) next.providerLabels[id] = label.trim().slice(0, 40);
          else delete next.providerLabels[id];
        }
        break;
      case "provider":
      case "visionProvider":
      case "memProvider":
      case "screenProvider":
        if (isProvider(v) && !PROVIDERS[v].sttOnly) next[k] = v;
        break;
      case "sttProvider":
        if (isProvider(v) && PROVIDERS[v].stt) next.sttProvider = v;
        break;
      case "localTimeoutSec":
        next.localTimeoutSec = num(v, 10, 290, cfg.localTimeoutSec); // shortcut: Node's fetch gives up at 300 s, stream the answer if someone needs longer
        break;
      case "model":
      case "systemPrompt":
      case "aiTag":
      case "blockedWords":
      case "minorBlockedWords":
      case "suspicionKeywords":
        if (typeof v === "string") next[k] = v;
        break;
      case "systemPrompts": // merged: only the models in the patch change; null = back to the default
        next.systemPrompts = { ...cfg.systemPrompts };
        for (const [model, prompt] of Object.entries(v ?? {})) {
          if (!isModelKey(model)) continue;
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
      case "debugEcho":
        if (v === "off" || v === "channel" || v === "same") next.debugEcho = v;
        break;
      case "debugChannel":
        next.debugChannel = v === null ? null : cleanChannel(v);
        break;
      case "debugLevel":
        if (v === "error" || v === "warn" || v === "info" || v === "all") next.debugLevel = v;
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
      case "noticeActive":
      case "noticeIdle": {
        const [lo, hi] = Array.isArray(v) ? v.map((x) => num(x, 0, 3600, NaN)) : [NaN, NaN];
        if (!Number.isNaN(lo) && !Number.isNaN(hi)) next[k] = [Math.min(lo, hi), Math.max(lo, hi)];
        break;
      }
      case "lurk":
        if (Array.isArray(v)) next.lurk = v.map(String).filter((id) => /^\d+$/.test(id));
        break;
      case "lurkChance":
      case "lurkReactChance":
        next[k] = num(v, 0, 100, cfg[k]);
        break;
      case "lurkMinMessages":
        next.lurkMinMessages = Math.round(num(v, 1, 100, cfg.lurkMinMessages));
        break;
      case "lurkWindowMin":
      case "lurkEveryMin":
        next[k] = num(v, 0, 1440, cfg[k]);
        break;
      case "scheduleGrid":
        if (Array.isArray(v) && v.length === 7 && v.every((d) => typeof d === "string" && /^[01]{24}$/.test(d))) next.scheduleGrid = v;
        break;
      case "scheduleJitterMin":
        next.scheduleJitterMin = num(v, 0, 180, cfg.scheduleJitterMin);
        break;
      case "dayOffChance":
        next.dayOffChance = num(v, 0, 100, cfg.dayOffChance);
        break;
      case "awayMaxAgeMin":
        next.awayMaxAgeMin = num(v, 0, 1440, cfg.awayMaxAgeMin);
        break;
      case "activeMin":
        next.activeMin = num(v, 0, 120, cfg.activeMin);
        break;
      case "readWpm":
        next.readWpm = num(v, 50, 2000, cfg.readWpm);
        break;
      case "maxWaitSec":
        next.maxWaitSec = num(v, 0, 3600, cfg.maxWaitSec);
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
      case "loopReplies":
        next.loopReplies = Math.round(num(v, 2, 50, cfg.loopReplies));
        break;
      case "loopWindowMin":
        next.loopWindowMin = num(v, 1, 60, cfg.loopWindowMin);
        break;
      case "loopFastSec":
        next.loopFastSec = num(v, 1, 60, cfg.loopFastSec);
        break;
      case "rateCap":
        next.rateCap = Math.round(num(v, 1, 200, cfg.rateCap));
        break;
      case "refreshHours":
        next.refreshHours = num(v, 1, 24, cfg.refreshHours);
        break;
      case "personas": // merged; null = none there
        next.personas = { ...cfg.personas };
        for (const [where, name] of Object.entries(v ?? {})) {
          if (!/^(?:\d+|dm)$/.test(where)) continue;
          if (typeof name === "string" && name) next.personas[where] = name;
          else if (name === null) delete next.personas[where];
        }
        break;
      case "profilesOff":
        if (Array.isArray(v)) next.profilesOff = v.map(String).filter((id) => /^\d+$/.test(id));
        break;
      case "sttModel":
      case "memModel":
      case "screenModel":
      case "visionModel":
        if (typeof v === "string") next[k] = v.trim();
        break;
      case "visionCapable": // merged, like systemPrompts
        next.visionCapable = { ...cfg.visionCapable };
        for (const [model, on] of Object.entries(v ?? {})) if (isModelKey(model)) next.visionCapable[model] = !!on;
        break;
      case "reasoning": // merged too; null = back to the model's default
        next.reasoning = { ...cfg.reasoning };
        next.noReasoning = { ...cfg.noReasoning };
        for (const [model, level] of Object.entries(v ?? {})) {
          if (!isModelKey(model)) continue;
          delete next.noReasoning[model];
          if (LEVELS.includes(level)) next.reasoning[model] = level;
          else if (level === null) delete next.reasoning[model];
        }
        break;
      case "thinkingBudget":
        next.thinkingBudget = Math.round(num(v, 1024, 32_000, cfg.thinkingBudget)); // Anthropic's minimum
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
      case "profiles":
      case "notes":
      case "wipeNotes":
      case "alertFirst":
      case "detectMinors":
      case "stopMinors":
      case "screen":
      case "dmsInRuns":
      case "splitMessages":
      case "autoSplit":
      case "allowEdits":
      case "typingSim":
      case "humanTiming":
      case "schedule":
      case "presence":
      case "reactions":
      case "replyAsReply":
      case "ignoreBots":
      case "saveSecrets":
      case "slurFilter":
      case "showThinking":
      case "aiTagNewline":
        next[k] = !!v;
        break;
    }
  }
  if (patch.plainHttp) next.providerUrls = Object.fromEntries(Object.entries(next.providerUrls).filter(([, url]) => cleanUrl(url, next.plainHttp) || !cleanUrl(url, cfg.plainHttp))); // the opt-in was taken back
  // a key belongs to the server it was entered for: never send it to another one
  for (const id of Object.keys(next.providerKeys)) {
    const [from, to] = [urlOf(cfg, id), urlOf(next, id)];
    const moved = from && (!to || new URL(from).origin !== new URL(to).origin);
    if (moved && next.providerKeys[id] === cfg.providerKeys[id]) {
      next.providerKeys = { ...next.providerKeys };
      delete next.providerKeys[id];
    }
  }
  // a model belongs to its provider
  if (next.provider !== cfg.provider && patch.model === undefined) next.model = PROVIDERS[next.provider].model ?? "";
  if (next.visionProvider !== cfg.visionProvider && patch.visionModel === undefined) next.visionModel = PROVIDERS[next.visionProvider].model ?? "";
  if (next.memProvider !== cfg.memProvider && patch.memModel === undefined) next.memModel = PROVIDERS[next.memProvider].model ?? "";
  if (next.screenProvider !== cfg.screenProvider && patch.screenModel === undefined) next.screenModel = PROVIDERS[next.screenProvider].model ?? "";
  if (next.sttProvider !== cfg.sttProvider && patch.sttModel === undefined) next.sttModel = PROVIDERS[next.sttProvider].sttModel ?? "";
  return next;
}
