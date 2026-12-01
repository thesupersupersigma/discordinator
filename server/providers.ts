// Every AI provider the app can talk to. Adding one = one entry here, nothing else.
// Addresses, paths and key pages checked against the official docs (or source) on 2026-12-01, see brainstorm.md 1.20.

import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import type { Config, ProviderId, ProviderInfo, ReasoningLevel } from "../shared/types.ts";

const STT = "/audio/transcriptions";
const NEW_LIMIT = "max_completion_tokens"; // these call max_tokens deprecated, and OpenAI's reasoning models refuse it

// What each provider takes as a reasoning setting, per model: the first pattern that fits counts, none = no setting. Only what
// its docs say (checked on 2026-12-01, see brainstorm.md 1.24). A level is sent as the request fields it maps to; max = the top one above high.
type Levels = NonNullable<ProviderInfo["reasoning"]>[number][1];
const effort = (...levels: ReasoningLevel[]): Levels => Object.fromEntries(levels.map((l) => [l, { reasoning_effort: l === "off" ? "none" : l }]));
const XHIGH: Levels = { max: { reasoning_effort: "xhigh" } };
const ANY: [RegExp, Levels][] = [[/./, effort("off", "minimal", "low", "medium", "high", "max")]]; // which of them depends on the model
const ADAPTIVE: Levels = Object.fromEntries((["low", "medium", "high", "max"] as const).map((l) => [l, { thinking: { type: "adaptive" }, output_config: { effort: l } }]));
const NO_THINKING: Levels = { off: { thinking: { type: "disabled" } } };
const CLAUDE: [RegExp, Levels][] = [
  [/fable-5|mythos|opus-5-5/, ADAPTIVE], // always think
  [/sonnet-5-5/, { off: { thinking: { type: "between_tools" } }, ...ADAPTIVE }], // without tools that's off
  [/(?:haiku-5-5|opus-5|sonnet-5|opus-4-[678]|sonnet-4-6)(?!-\d\b)/, { ...NO_THINKING, ...ADAPTIVE }],
  [/(?:opus|sonnet|haiku)-4-5|opus-4-1|(?:opus|sonnet)-4-(?:0|20\d{6})/, { ...NO_THINKING, high: (budget) => ({ thinking: { type: "enabled", budget_tokens: budget } }) }],
];
const GPT: [RegExp, Levels][] = [ // without the ones that aren't on Chat Completions; the o-series has no per-model docs
  [/-pro\b|codex|chat|search|audio|realtime|image/, {}],
  [/^gpt-(?:6-astra|6\.1-sol|6\.2-(?:astra|sol))/, effort("low", "medium", "high", "max")],
  [/^gpt-(?:6-(?:sol|luna)|6\.1-terra|5\.6)/, effort("off", "low", "medium", "high", "max")],
  [/^gpt-5\.[245](?!\d)/, { ...effort("off", "low", "medium", "high"), ...XHIGH }],
  [/^gpt-5\.1(?!\d)/, effort("off", "low", "medium", "high")],
  [/^gpt-5(?![.\d])/, effort("minimal", "low", "medium", "high")],
];
const OPENROUTER: Levels = Object.fromEntries((["off", "minimal", "low", "medium", "high", "max"] as const).map((l) => [l, { reasoning: { effort: l === "off" ? "none" : l } }]));
const GROQ: [RegExp, Levels][] = [
  [/qwen3\.8-27b/, effort("off", "low", "medium", "high")],
  [/gpt-oss-(?:20b|120b)/, effort("low", "medium", "high")],
  [/muse-spark-open/, { ...effort("low", "medium", "high"), ...XHIGH }],
];
const TOGETHER_OFF: Levels = { off: { reasoning: { enabled: false } } };
const TOGETHER: [RegExp, Levels][] = [
  [/gpt-oss/i, effort("low", "medium", "high")],
  [/DeepSeek-V4-Pro/i, { ...TOGETHER_OFF, ...effort("high", "max") }],
  [/MiniMax-M3\.1|GLM-5\.2|Kimi-K3|Qwen3\.[56]/i, TOGETHER_OFF],
];
const FIREWORKS: [RegExp, Levels][] = [
  [/gpt-oss|minimax-m2/, effort("low", "medium", "high")],
  [/deepseek-v4|kimi-k3(?!p)/, effort("off", "low", "high", "max")],
  [/glm-5p2/, effort("off", "high", "max")],
  [/deepseek-v3p[12]|glm-(?:4p[567]|5p1)/, effort("off", "high")], // on or off, no levels
  [/qwen3/, effort("off", "low", "medium", "high")],
];
const MISTRAL: [RegExp, Levels][] = [
  [/mistral-small-2603|mistral-medium-3-5/, effort("off", "high")],
  [/mistral-large-4/, effort("low", "medium", "high")],
  [/zai-glm-5-3/, effort("low", "high", "max")],
];
const GROK: [RegExp, Levels][] = [
  [/grok-4\.[67]/, { ...effort("low", "medium", "high"), ...XHIGH }],
  [/grok-4\.5/, effort("low", "medium", "high")],
  [/grok-4\.3/, effort("off", "low", "medium")],
];
const GEMINI: [RegExp, Levels][] = [
  [/gemini-4-(?:neon|hydrogen)/, { ...effort("low", "medium", "high"), ...XHIGH }],
  [/gemini-4/, effort("low", "medium", "high")],
  [/gemini-3-flash|gemini-3\.1-flash-lite/, effort("minimal", "low", "medium", "high")],
  [/gemini-2\.5/, effort("off", "minimal", "low", "medium", "high")],
];
const CEREBRAS: [RegExp, Levels][] = [
  [/qwen-3\.8-27b/, effort("off", "low", "medium", "high")],
  [/kimi-k3\.1-pro/, effort("low", "medium", "high", "max")],
  [/kimi-k3(?!\.)|glm-5\.3-flash/, effort("low", "high", "max")],
  [/gpt-oss-120b/, effort("low", "medium", "high")],
  [/gemma-4-31b/, effort("off", "high")], // low, medium and high are the same
];

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: { label: "Anthropic (Claude)", group: "cloud", api: "anthropic", url: "https://api.anthropic.com/v1", docs: "https://platform.claude.com/settings/keys", model: "claude-haiku-5-5", models: "/models?limit=100", reasoning: CLAUDE },
  openai: { label: "OpenAI", group: "cloud", url: "https://api.openai.com/v1", docs: "https://platform.openai.com/api-keys", stt: STT, sttModel: "whisper-1", limit: NEW_LIMIT, reasoning: GPT },
  silk: { label: "Silk Compute", group: "cloud", url: "https://api.silkcompute.com", docs: "https://silkcompute.com/docs/quickstart", model: "deepseek-v4.1-flash-1017-uncensored", reasoning: [[/./, effort("off", "low", "high", "max")]] },
  openrouter: { label: "OpenRouter", group: "cloud", url: "https://openrouter.ai/api/v1", docs: "https://openrouter.ai/settings/keys", stt: STT, sttModels: "/models?output_modalities=transcription", reasoning: [[/./, OPENROUTER]], listsReasoning: true },
  groq: { label: "Groq", group: "cloud", url: "https://api.groq.com/openai/v1", docs: "https://console.groq.com/keys", stt: STT, sttModel: "whisper-large-v3", limit: NEW_LIMIT, reasoning: GROQ },
  together: { label: "Together AI", group: "cloud", url: "https://api.together.ai/v1", docs: "https://api.together.ai/settings/api-keys", stt: STT, sttModel: "openai/whisper-large-v3", reasoning: TOGETHER },
  fireworks: { label: "Fireworks", group: "cloud", url: "https://api.fireworks.ai/inference/v1", docs: "https://app.fireworks.ai/settings/users/api-keys", reasoning: FIREWORKS },
  deepseek: { label: "DeepSeek", group: "cloud", url: "https://api.deepseek.com", docs: "https://platform.deepseek.com/api_keys", reasoning: [[/./, { off: { thinking: { type: "disabled" } }, ...effort("low", "high", "max") }]] },
  mistral: { label: "Mistral", group: "cloud", url: "https://api.mistral.ai/v1", docs: "https://console.mistral.ai/api-keys", stt: STT, sttModel: "voxtral-mini-latest", reasoning: MISTRAL },
  xai: { label: "xAI (Grok)", group: "cloud", url: "https://api.x.ai/v1", docs: "https://console.x.ai", limit: NEW_LIMIT, reasoning: GROK },
  gemini: { label: "Google Gemini", group: "cloud", url: "https://generativelanguage.googleapis.com/v1beta/openai", docs: "https://aistudio.google.com/apikey", reasoning: GEMINI },
  cerebras: { label: "Cerebras", group: "cloud", url: "https://api.cerebras.ai/v1", docs: "https://cloud.cerebras.ai", limit: NEW_LIMIT, reasoning: CEREBRAS },
  deepinfra: { label: "DeepInfra", group: "cloud", url: "https://api.deepinfra.com/v1/openai", docs: "https://deepinfra.com/dash/api_keys", stt: STT, sttModel: "openai/whisper-large-v3", reasoning: [[/./, effort("off", "low", "medium", "high")]] },
  perplexity: { label: "Perplexity", group: "cloud", url: "https://api.perplexity.ai/orchestrator/v1", docs: "https://console.perplexity.ai/project/keys", reasoning: ANY },

  lmstudio: { label: "LM Studio", group: "local", url: "http://localhost:1234/v1", docs: "https://lmstudio.ai/docs/developer/openai-compat", hint: "Open LM Studio, load a model and start the server in its Developer tab.", lan: "turn on “Serve on Local Network” in LM Studio's server settings there" },
  ollama: { label: "Ollama", group: "local", url: "http://localhost:11434/v1", docs: "https://docs.ollama.com/api/openai-compatibility", hint: "Start the Ollama app, or run “ollama serve”.", lan: "set the environment variable OLLAMA_HOST=0.0.0.0 there and restart Ollama", modelsFallback: "/../api/tags", stt: STT, reasoning: [[/gpt-oss/i, effort("low", "medium", "high")], [/./, effort("off", "low", "medium", "high", "max")]] },
  llamacpp: { label: "llama.cpp server", group: "local", url: "http://localhost:9931/v1", docs: "https://github.com/ggml-org/llama.cpp/tree/master/tools/server", hint: "Run “llama-server -m model.gguf”. Older builds listen on :8080.", stt: STT, reasoning: ANY },
  koboldcpp: { label: "KoboldCpp", group: "local", url: "http://localhost:5001/v1", docs: "https://github.com/LostRuins/koboldcpp/wiki", hint: "Start KoboldCpp with a model loaded.", stt: STT, sttModel: "whisper", reasoning: [[/./, effort("low", "medium", "high")]] },
  jan: { label: "Jan", group: "local", url: "http://localhost:1337/v1", docs: "https://docs.jan.ai/desktop/api-server", hint: "Start the Local API Server in Jan's settings." },
  vllm: { label: "vLLM", group: "local", url: "http://localhost:8000/v1", docs: "https://docs.vllm.ai/en/latest/serving/online_serving/", hint: "Run “vllm serve <model>”.", stt: STT, reasoning: [[/./, effort("off", "low", "medium", "high")]] },
  textgen: { label: "text-generation-webui", group: "local", url: "http://localhost:5000/v1", docs: "https://github.com/oobabooga/textgen", hint: "Start it with --api.", stt: STT, sttModel: "whisper-1", reasoning: [[/./, { off: { enable_thinking: false }, ...effort("low", "medium", "high") }]] },
  localai: { label: "LocalAI", group: "local", url: "http://localhost:8080/v1", docs: "https://localai.io", hint: "Start the LocalAI container.", stt: STT, sttModel: "whisper-1", reasoning: ANY },
  // has no model list, it runs the one it was started with
  whispercpp: { label: "whisper.cpp server", group: "local", url: "http://localhost:8080", docs: "https://github.com/ggml-org/whisper.cpp/tree/master/examples/server", hint: "Run “whisper-server -m model.bin”.", sttOnly: true, stt: "/inference", sttModel: "whisper-1", models: "/health" },
  speaches: { label: "Speaches (faster-whisper)", group: "local", url: "http://localhost:8000/v1", docs: "https://speaches.ai", hint: "Start the speaches container.", sttOnly: true, stt: STT, sttModel: "Systran/faster-whisper-small" },

  custom: { label: "Custom", group: "custom", url: "", docs: "", stt: STT },
  custom2: { label: "Custom 2", group: "custom", url: "", docs: "", stt: STT },
};

export const isProvider = (id: unknown): id is ProviderId => typeof id === "string" && Object.hasOwn(PROVIDERS, id);
/** "<provider>:<model>" */
export const isModelKey = (k: string) => isProvider(k.split(":")[0]) && /^[^:]+:./.test(k);

const PRIVATE = new BlockList(); // it also looks inside IPv4-mapped IPv6
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["169.254.0.0", 16], ["127.0.0.0", 8]] as const) PRIVATE.addSubnet(net, bits);
for (const [net, bits] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, "");
/** One of this PC's own addresses, so it's as good as localhost. Asked every time: a VPN's address comes and goes with it. */
export function isOwn(u: URL): boolean {
  const own = new BlockList();
  for (const a of Object.values(networkInterfaces()).flat()) if (a) own.addAddress(a.address, a.family === "IPv4" ? "ipv4" : "ipv6");
  const v = isIP(hostOf(u));
  return v !== 0 && own.check(hostOf(u), v === 4 ? "ipv4" : "ipv6");
}
/** This PC, the home network, or a VPN with private addresses. */
function isPrivate(u: URL): boolean {
  const host = hostOf(u);
  const v = isIP(host);
  return v ? PRIVATE.check(host, v === 4 ? "ipv4" : "ipv6") || isOwn(u) : /^[^.]+$|[^.]\.(local|lan|home\.arpa|internal|ts\.net)$/.test(host);
}

/** A key is sent there, so https only unless it's on a private network or the owner allowed plain http to it. Nothing but host and path: the url is shown and logged. */
export function cleanUrl(v: unknown, plainHttp: Config["plainHttp"] = {}): string | null {
  if (typeof v !== "string" || !URL.canParse(v.trim())) return null;
  const u = new URL(v.trim());
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (isPrivate(u) || plainHttp[u.host] === true))) return null;
  if (isIP(u.hostname) && !v.trim().toLowerCase().startsWith(`${u.protocol}//${u.hostname}`)) return null; // http://2130706433 is 127.0.0.1
  if (u.username || u.password || u.search || u.hash) return null;
  return u.href.replace(/\/+$/, "");
}
/** The host:port that plain http to this address needs the owner's OK for, or null if that isn't what's missing. */
export function optInHost(v: unknown): string | null {
  if (typeof v !== "string" || !URL.canParse(v.trim()) || cleanUrl(v)) return null;
  const { host } = new URL(v.trim());
  return cleanUrl(v, { [host]: true }) && host;
}
export const pickPlainHttp = (m: unknown) => Object.fromEntries(Object.entries(m ?? {}).filter(([host, on]) => on === true && optInHost(`http://${host}`) === host));

export const urlOf = (c: Config, id: ProviderId) => (PROVIDERS[id].group === "cloud" ? "" : c.providerUrls[id]) || PROVIDERS[id].url;
export const labelOf = (c: Config, id: ProviderId) => c.providerLabels[id] || PROVIDERS[id].label;
/** The levels this model can be set to, with what's sent for each. */
export const reasoningOf = (id: ProviderId, model: string): Levels => PROVIDERS[id].reasoning?.find(([re]) => re.test(model))?.[1] ?? {};
/** The level that's going to be asked for; null = the model's own default. */
export function levelFor(c: Config, id: ProviderId, model: string): ReasoningLevel | null {
  const level = c.reasoning[`${id}:${model}`];
  return level && !c.noReasoning[`${id}:${model}`] && Object.hasOwn(reasoningOf(id, model), level) ? level : null;
}
/** On this PC or another one of the owner's: slow to answer, and not always running. */
export function isLocal(c: Config, id: ProviderId): boolean {
  const { group } = PROVIDERS[id];
  if (group !== "custom" || !urlOf(c, id)) return group === "local";
  const u = new URL(urlOf(c, id));
  return u.protocol === "http:" || isPrivate(u); // plain http is only saved for private or allowed addresses
}
const lanHint = (p: ProviderInfo) => `On another PC: ${p.lan ?? "make it listen on the network there, not just on localhost"}, and allow its port through Windows Firewall on that PC.`;
/** What to check if a local server doesn't answer. */
export const startHint = (c: Config, id: ProviderId) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(urlOf(c, id)).hostname) || isOwn(new URL(urlOf(c, id))) ? (PROVIDERS[id].hint ?? "") : lanHint(PROVIDERS[id]);
/** What it needs before it can be asked anything, or null. */
export function missing(c: Config, id: ProviderId): string | null {
  if (!urlOf(c, id)) return `Enter the address of ${labelOf(c, id)} first`;
  if (!cleanUrl(urlOf(c, id), c.plainHttp)) return `The address of ${labelOf(c, id)} isn't this PC's own right now (is the VPN off?), so nothing is sent there over plain http. If it's another PC's, tick “Allow plain http:// to this address” under the address field`;
  if (PROVIDERS[id].group === "cloud" && !c.providerKeys[id]) return `Add an API key for ${labelOf(c, id)} first (get one at ${PROVIDERS[id].docs})`;
  return null;
}
export const sttReady = (c: Config) => !!c.sttModel && !missing(c, c.sttProvider);
export const timeoutMs = (c: Config, id: ProviderId, cloudMs: number) => (isLocal(c, id) ? c.localTimeoutSec * 1000 : cloudMs);
/** The registry as the panel shows it. */
export const providerList = (c: Config) =>
  Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { ...p, reasoning: undefined, lan: p.group === "cloud" ? undefined : lanHint(p), label: labelOf(c, id), url: urlOf(c, id), own: !!urlOf(c, id) && isOwn(new URL(urlOf(c, id))), ready: !missing(c, id) }]));
