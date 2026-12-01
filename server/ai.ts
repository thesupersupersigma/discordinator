// Model providers. Both get the same shape: one system prompt + one user message (the chat transcript),
// which sidesteps Anthropic's strict user/assistant alternation rule.

import type { ProviderId, ProviderInfo } from "../shared/types.ts";

export type { ProviderId };

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: { label: "Anthropic (Claude)", defaultModel: "claude-haiku-5-5", keyField: "anthropicKey" },
  silk: { label: "Silk Compute", defaultModel: "deepseek-v4.1-flash-1017-uncensored", keyField: "silkKey" },
};

const ANTHROPIC = "https://api.anthropic.com/v1";
const SILK = "https://api.silkcompute.com"; // OpenAI-compatible; /v1 prefix also works

export interface CompleteOpts {
  provider: ProviderId;
  apiKey: string;
  model: string;
  maxTokens: number;
  system: string;
  user: string;
  signal?: AbortSignal;
}

export async function readError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof j.error === "string") return j.error;
    return j.error?.message ?? j.message ?? text;
  } catch {
    return text || res.statusText;
  }
}

export async function listModels(provider: ProviderId, apiKey: string): Promise<string[]> {
  if (!apiKey) throw new Error(`No ${PROVIDERS[provider].label} API key set`);
  const res =
    provider === "anthropic"
      ? await fetch(`${ANTHROPIC}/models?limit=100`, { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } })
      : await fetch(`${SILK}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`${PROVIDERS[provider].label} /models → ${res.status}: ${await readError(res)}`);
  const j = (await res.json()) as { data?: { id: string }[] };
  return (j.data ?? []).map((m) => m.id);
}

export async function complete(o: CompleteOpts): Promise<string> {
  if (!o.apiKey) throw new Error(`No ${PROVIDERS[o.provider].label} API key set`);
  if (o.provider === "anthropic") {
    const res = await fetch(`${ANTHROPIC}/messages`, {
      method: "POST",
      signal: o.signal,
      headers: { "x-api-key": o.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: o.model,
        max_tokens: o.maxTokens,
        system: o.system,
        messages: [{ role: "user", content: o.user }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic → ${res.status}: ${await readError(res)}`);
    const j = (await res.json()) as { content?: { type: string; text?: string }[] };
    return (j.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  }

  const res = await fetch(`${SILK}/chat/completions`, {
    method: "POST",
    signal: o.signal,
    headers: { Authorization: `Bearer ${o.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: o.model,
      max_tokens: o.maxTokens,
      messages: [
        { role: "system", content: o.system },
        { role: "user", content: o.user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Silk Compute → ${res.status}: ${await readError(res)}`);
  const j = (await res.json()) as { choices?: { message?: { content?: string | { type: string; text?: string }[] | null } }[] };
  const c = j.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => p.text ?? "").join("");
  return "";
}
