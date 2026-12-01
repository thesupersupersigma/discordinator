import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Config, PublicConfig, SecretKey } from "../shared/types.ts";

export type { Config, WatchedChannel, TriggerMode, SendMode } from "../shared/types.ts";

export const SECRET_KEYS: SecretKey[] = ["discordToken", "anthropicKey", "silkKey"];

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
};

const FILE = process.env.DMCP_CONFIG || new URL("../config.json", import.meta.url); // the mock points this at a temp file

export function loadConfig(): Config {
  // Env vars win over the file so you never have to save keys to disk.
  const env: Partial<Config> = {};
  if (process.env.DISCORD_TOKEN) env.discordToken = process.env.DISCORD_TOKEN;
  if (process.env.ANTHROPIC_API_KEY) env.anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (process.env.SILK_API_KEY) env.silkKey = process.env.SILK_API_KEY;

  let file: Partial<Config> = {};
  if (existsSync(FILE)) {
    try {
      file = JSON.parse(readFileSync(FILE, "utf8")) as Partial<Config>;
    } catch (e) {
      console.warn(`[config] couldn't parse config.json, using defaults: ${(e as Error).message}`);
    }
  }
  return { ...DEFAULTS, ...file, ...env };
}

export function saveConfig(cfg: Config): void {
  const out: Partial<Config> = { ...cfg };
  if (!cfg.saveSecrets) for (const k of SECRET_KEYS) delete out[k];
  writeFileSync(FILE, JSON.stringify(out, null, 2));
}

/** Config safe to hand to the browser: secrets replaced with "is it set" booleans. */
export function publicConfig(cfg: Config): PublicConfig {
  const { discordToken, anthropicKey, silkKey, ...rest } = cfg;
  return {
    ...rest,
    has: { discordToken: !!discordToken, anthropicKey: !!anthropicKey, silkKey: !!silkKey },
  };
}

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
      case "pressRepeat":
      case "pressPeople":
        next[k] = Math.round(num(v, 1, 20, cfg[k]));
        break;
      case "pressWindowMin":
        next.pressWindowMin = num(v, 1, 1440, cfg.pressWindowMin);
        break;
      case "detectMinors":
      case "dmsInRuns":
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
  return next;
}
