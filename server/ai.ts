// Talks to the providers in providers.ts. They all get the same shape: one system prompt + one user message (the chat
// transcript), which sidesteps Anthropic's strict user/assistant alternation rule.

import type { Config, LocalServer, ProviderId } from "../shared/types.ts";
import { LOOKS_VISION } from "../shared/models.ts";
import { isLocal, labelOf, missing, PROVIDERS, timeoutMs, urlOf } from "./providers.ts";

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
    if (local && code === "ECONNREFUSED") throw new Error(`${label} isn't running on :${new URL(url).port || "80"}.${p.hint ? ` ${p.hint}` : ""}`);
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

export async function listModels(cfg: Config, id: ProviderId, stt: boolean): Promise<string[]> {
  const p = PROVIDERS[id];
  const list = (path: string) => ask(cfg, id, path, {}, 20_000).then(idsIn);
  return list((stt && p.sttModels) || p.models || "/models").catch((e: Error) => {
    if (p.modelsFallback && e instanceof ProviderError && e.status === 404) return list(p.modelsFallback);
    throw e;
  });
}

/** Looks for AI servers on the presets' ports, on this PC only. Sends no key. */
export async function scanLocal(): Promise<LocalServer[]> {
  const presets = Object.entries(PROVIDERS).filter(([, p]) => p.group === "local" && !p.sttOnly);
  const portOf = (url: string) => new URL(url).port;
  const look = async (host: string, port: string): Promise<LocalServer> => {
    const res = await fetch(`http://${host}:${port}/v1/models`, { redirect: "error", signal: AbortSignal.timeout(1500) });
    const locked = res.status === 401 || res.status === 403;
    const body: unknown = locked ? [] : await res.json();
    if (!locked && !(res.ok && Array.isArray(listIn(body)))) throw new Error("something else lives there");
    return { url: `http://${host}:${port}/v1`, providers: presets.filter(([, p]) => portOf(p.url) === port).map(([id]) => id), models: idsIn(body), locked };
  };
  const ports = [...new Set(presets.map(([, p]) => portOf(p.url)))];
  const found = await Promise.all(ports.map(async (port) => {
    const tries = await Promise.allSettled(["localhost", "127.0.0.1"].map((host) => look(host, port)));
    return tries.find((t) => t.status === "fulfilled")?.value;
  }));
  return found.filter((s) => s !== undefined);
}

export async function complete(cfg: Config, o: CompleteOpts): Promise<string> {
  const p = PROVIDERS[o.provider];
  if (!o.model) throw new Error(`Pick a model for ${labelOf(cfg, o.provider)} first`);
  const pictures = (o.pictures ?? []).map((p) => ({ mime: p.mime, base64: p.data.toString("base64") }));
  /** Plain text, or every picture with its number in front of it. */
  const content = (block: (p: { mime: string; base64: string }) => object) =>
    pictures.length ? [...pictures.flatMap((p, i) => [{ type: "text", text: `Picture ${i + 1}:` }, block(p)]), { type: "text", text: o.user }] : o.user;
  const post = (path: string, body: object) =>
    ask(cfg, o.provider, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, timeoutMs(cfg, o.provider, o.cloudMs ?? 120_000), o.signal);

  if (p.api === "anthropic") {
    const j = (await post("/messages", {
      model: o.model,
      max_tokens: o.maxTokens,
      system: o.system,
      messages: [{ role: "user", content: content((p) => ({ type: "image", source: { type: "base64", media_type: p.mime, data: p.base64 } })) }],
    })) as { content?: { type: string; text?: string }[] };
    return (j.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  }

  const j = (await post("/chat/completions", {
    model: o.model,
    [p.limit ?? "max_tokens"]: o.maxTokens,
    messages: [
      { role: "system", content: o.system },
      { role: "user", content: content((p) => ({ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.base64}` } })) },
    ],
  })) as { choices?: { message?: { content?: string | { type: string; text?: string }[] | null } }[] };
  const c = j.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => p.text ?? "").join("");
  return "";
}
