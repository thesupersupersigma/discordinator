// Talks to the providers in providers.ts. They all get the same shape: one system prompt + one user message (the chat
// transcript), which sidesteps Anthropic's strict user/assistant alternation rule.

import type { Config, LocalServer, ProviderId, ReasoningLevel } from "../shared/types.ts";
import { LOOKS_VISION } from "../shared/models.ts";
import { isIPv6 } from "node:net";
import { splitThinking } from "./thinking.ts";
import { cleanUrl, isLocal, labelOf, levelFor, missing, optInHost, PROVIDERS, reasoningOf, startHint, timeoutMs, urlOf } from "./providers.ts";

/** Does the selected model get the pictures themselves? */
export const seesPictures = (c: Config) => c.visionCapable[`${c.provider}:${c.model}`] ?? LOOKS_VISION.test(c.model);

export interface Picture {
  mime: string;
  data: Buffer;
}

export interface CompleteOpts {
  provider: ProviderId;
  model: string;
  maxTokens: number;
  system: string;
  user: string;
  pictures?: Picture[]; // the text calls them "picture 1", "picture 2", …
  signal?: AbortSignal;
  cloudMs?: number; // how long a cloud provider may take
}

/** What a model answered. `text` is the only thing that may get anywhere; the thinking is for the owner's eyes. */
export interface Answer {
  text: string;
  thinking: string;
  onlyThought: boolean;
  reasoning: ReasoningLevel | "default"; // what it was really asked for
  reasoningTokens: number | null; // null = not reported
  refused: boolean; // it doesn't take the reasoning setting, and answered without it
}

export class ProviderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function errorText(text: string, fallback: string): string {
  try {
    const body = JSON.parse(text);
    const j = (Array.isArray(body) ? body[0] : body) as { error?: { message?: string } | string; message?: string; detail?: string }; // Gemini wraps it in a list
    const why = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message ?? j.detail);
    return typeof why === "string" ? why : text;
  } catch {
    return text || fallback;
  }
}

const UNREACHABLE = ["ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND"]; // not started, behind a firewall, switched off, or a wrong name

/** One request to a provider, and the only place a key is put in one. Redirects are refused, so it can't end up anywhere else. */
export async function ask(cfg: Config, id: ProviderId, path: string, init: { method?: string; headers?: Record<string, string>; body?: string | FormData }, ms: number, signal?: AbortSignal): Promise<any> {
  const why = missing(cfg, id);
  if (why) throw new Error(why);
  const p = PROVIDERS[id];
  const label = labelOf(cfg, id);
  const local = isLocal(cfg, id);
  const url = urlOf(cfg, id);
  const key = cfg.providerKeys[id];
  const auth: Record<string, string> = p.api === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : key ? { Authorization: `Bearer ${key}` } : {};
  const timeout = AbortSignal.timeout(ms);
  const hide = (s: string) => (key ? s.replaceAll(key, "•••") : s).slice(0, 300);
  let res: Response;
  let text: string;
  try {
    res = await fetch(url + path, { ...init, headers: { ...auth, ...init.headers }, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) throw e;
    const { code } = ((e as Error).cause ?? {}) as { code?: string };
    if (timeout.aborted) throw new Error(`${label} didn't answer within ${ms / 1000}s${local ? " (the limit for local models is in the Brain card)" : ""}`);
    if (local && UNREACHABLE.includes(code ?? "")) throw new Error(`${label} isn't running at ${new URL(url).host}${code === "ECONNREFUSED" ? "" : ", or can't be reached"}. ${startHint(cfg, id)}`.trim());
    throw new Error(`Couldn't reach ${label}: ${hide(code ?? (e as Error).message)}`); // fetch quotes a header it can't send, and that's the key
  }
  if (!res.ok) {
    const what = hide(errorText(text, res.statusText));
    const badKey = res.status === 401 || ([400, 403].includes(res.status) && /api.?key|authenticat/i.test(what)); // Gemini and xAI answer 400
    const about = p.group === "cloud" ? `. Get one at ${p.docs}` : p.docs && `. See ${p.docs}`;
    throw new ProviderError(badKey ? `${label} ${key ? "rejected the key" : "needs an API key"} (${res.status}: ${what})${about}` : `${label} → ${res.status}: ${what}`, res.status);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} answered something that isn't JSON. Is ${url} the right address?`);
  }
}

/** Lists come as {data: [{id}]}, a bare array, or Ollama's {models: [{name}]}. */
const listIn = (j: any): unknown => (Array.isArray(j) ? j : (j?.data ?? j?.models));
const idsIn = (j: any): string[] => {
  const list = listIn(j);
  return Array.isArray(list) ? list.map((m: any) => m?.id ?? m?.name).filter((m) => typeof m === "string") : [];
};

const listed = new Map<string, { supported_efforts?: string[] | null; mandatory?: boolean }>(); // from the model lists that say it

/** The levels to offer for a model. The one that's set is always among them, if it's one that gets sent. */
export function levelsOf(cfg: Config, id: ProviderId, model: string): ReasoningLevel[] {
  const all = Object.keys(reasoningOf(id, model)) as ReasoningLevel[];
  if (!PROVIDERS[id].listsReasoning) return all;
  const r = listed.get(`${id}:${model}`);
  const efforts = r?.supported_efforts; // null = all, missing = it can only be turned off
  const takes = (l: ReasoningLevel) => r && (l === "off" ? !r.mandatory : efforts === null || efforts?.includes(l) || (l === "max" && efforts?.includes("xhigh")));
  return all.filter((l) => takes(l) || l === cfg.reasoning[`${id}:${model}`]);
}

export async function listModels(cfg: Config, id: ProviderId, stt: boolean): Promise<string[]> {
  const p = PROVIDERS[id];
  const list = (path: string) =>
    ask(cfg, id, path, {}, 20_000).then((j) => {
      if (p.listsReasoning) for (const m of (listIn(j) as any[] | undefined) ?? []) if (m?.reasoning) listed.set(`${id}:${m.id}`, m.reasoning);
      return idsIn(j);
    });
  return list((stt && p.sttModels) || p.models || "/models").catch((e: Error) => {
    if (p.modelsFallback && e instanceof ProviderError && e.status === 404) return list(p.modelsFallback);
    throw e;
  });
}

/** The one host the owner typed. A whole address is fine too. */
function scanHost(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : "";
  const url = isIPv6(t) ? `http://[${t}]` : t.includes("://") ? t : `http://${t}`;
  if (!cleanUrl(url) && !optInHost(url)) throw new Error("Type one address, like 192.168.1.20 or desktop-pc");
  return new URL(url).hostname;
}

/** Looks for AI servers on the presets' ports: on this PC, or only on the host the owner typed. Sends no key. */
export async function scanLocal(typed: unknown = ""): Promise<LocalServer[]> {
  const here = typeof typed === "string" && !typed.trim();
  const hosts = here ? ["localhost", "127.0.0.1"] : [scanHost(typed)];
  const presets = Object.entries(PROVIDERS).filter(([, p]) => p.group === "local" && !p.sttOnly);
  const portOf = (url: string) => new URL(url).port;
  const look = async (host: string, port: string): Promise<LocalServer> => {
    const res = await fetch(`http://${host}:${port}/v1/models`, { redirect: "error", signal: AbortSignal.timeout(here ? 1500 : 5000) });
    const locked = res.status === 401 || res.status === 403;
    const body: unknown = locked ? [] : await res.json();
    if (!locked && !(res.ok && Array.isArray(listIn(body)))) throw new Error("something else lives there");
    return { url: `http://${host}:${port}/v1`, providers: presets.filter(([, p]) => portOf(p.url) === port).map(([id]) => id), models: idsIn(body), locked, plain: !!optInHost(`http://${host}:${port}`) };
  };
  const ports = [...new Set(presets.map(([, p]) => portOf(p.url)))];
  const found = await Promise.all(ports.map(async (port) => {
    const tries = await Promise.allSettled(hosts.map((host) => look(host, port)));
    return tries.find((t) => t.status === "fulfilled")?.value;
  }));
  return found.filter((s) => s !== undefined);
}

function answer(raw: string, aside: string, tokens: unknown): Pick<Answer, "text" | "thinking" | "onlyThought" | "reasoningTokens"> {
  const { text, thinking } = splitThinking(raw);
  const all = [aside, thinking].filter(Boolean).join("\n");
  const reasoningTokens = typeof tokens === "number" ? tokens : null;
  return { text, thinking: all, onlyThought: !text.trim() && (!!all || !!reasoningTokens), reasoningTokens };
}

const refusesReasoning = (e: unknown) => e instanceof ProviderError && [400, 404, 422].includes(e.status) && /reason|think|effort|output_config/i.test(e.message);

export async function complete(cfg: Config, o: CompleteOpts): Promise<Answer> {
  const p = PROVIDERS[o.provider];
  if (!o.model) throw new Error(`Pick a model for ${labelOf(cfg, o.provider)} first`);
  const pictures = (o.pictures ?? []).map((p) => ({ mime: p.mime, base64: p.data.toString("base64") }));
  /** Plain text, or every picture with its number in front of it. */
  const content = (block: (p: { mime: string; base64: string }) => object) =>
    pictures.length ? [...pictures.flatMap((p, i) => [{ type: "text", text: `Picture ${i + 1}:` }, block(p)]), { type: "text", text: o.user }] : o.user;
  const level = levelFor(cfg, o.provider, o.model);
  let reasoning: Answer["reasoning"] = level ?? "default";
  let refused = false;
  const post = async (path: string, limit: string, body: object) => {
    const send = (max: number, extra: object) =>
      ask(cfg, o.provider, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, [limit]: max, ...extra }) }, timeoutMs(cfg, o.provider, o.cloudMs ?? 120_000), o.signal);
    const set = level && reasoningOf(o.provider, o.model)[level];
    if (!set) return send(o.maxTokens, {});
    const extra = typeof set === "function" ? set(cfg.thinkingBudget) : set;
    return send(o.maxTokens + (level === "off" ? 0 : cfg.thinkingBudget), extra).catch(async (e) => {
      if (!refusesReasoning(e)) throw e;
      const j = await send(o.maxTokens, {}); // if this fails too, the setting may not have been the problem
      refused = true;
      reasoning = "default";
      return j;
    });
  };

  if (p.api === "anthropic") {
    const j = (await post("/messages", "max_tokens", {
      model: o.model,
      system: o.system,
      messages: [{ role: "user", content: content((p) => ({ type: "image", source: { type: "base64", media_type: p.mime, data: p.base64 } })) }],
    })) as { content?: { type: string; text?: string; thinking?: string }[]; usage?: { output_tokens_details?: { thinking_tokens?: unknown } } };
    const blocks = (type: string) => (j.content ?? []).filter((b) => b.type === type);
    return { ...answer(blocks("text").map((b) => b.text ?? "").join(""), blocks("thinking").map((b) => b.thinking ?? "").join("\n"), j.usage?.output_tokens_details?.thinking_tokens), reasoning, refused };
  }

  const j = (await post("/chat/completions", p.limit ?? "max_tokens", {
    model: o.model,
    messages: [
      { role: "system", content: o.system },
      { role: "user", content: content((p) => ({ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.base64}` } })) },
    ],
  })) as { choices?: { message?: { content?: string | { type: string; text?: string; thinking?: unknown }[] | null; reasoning_content?: unknown; reasoning?: unknown } }[]; usage?: { completion_tokens_details?: { reasoning_tokens?: unknown }; reasoning_tokens?: unknown } };
  const m = j.choices?.[0]?.message;
  const c = m?.content ?? "";
  const parts = Array.isArray(c) ? c : [{ type: "text", text: c, thinking: null }];
  const aside = [m?.reasoning_content || m?.reasoning, ...parts.map((p) => p.thinking)].filter(Boolean); // Mistral's comes in pieces
  const tokens = j.usage?.completion_tokens_details?.reasoning_tokens ?? j.usage?.reasoning_tokens;
  return { ...answer(parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join(""), aside.map((t) => (typeof t === "string" ? t : JSON.stringify(t))).join("\n"), tokens), reasoning, refused };
}
