// Every AI provider the app can talk to. Adding one = one entry here, nothing else.
// Addresses, paths and key pages checked against the official docs (or source) on 2026-12-01, see brainstorm.md 1.20.

import type { Config, ProviderId, ProviderInfo } from "../shared/types.ts";

const STT = "/audio/transcriptions";
const NEW_LIMIT = "max_completion_tokens"; // these call max_tokens deprecated, and OpenAI's reasoning models refuse it

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: { label: "Anthropic (Claude)", group: "cloud", api: "anthropic", url: "https://api.anthropic.com/v1", docs: "https://platform.claude.com/settings/keys", model: "claude-haiku-5-5", models: "/models?limit=100" },
  openai: { label: "OpenAI", group: "cloud", url: "https://api.openai.com/v1", docs: "https://platform.openai.com/api-keys", stt: STT, sttModel: "whisper-1", limit: NEW_LIMIT },
  silk: { label: "Silk Compute", group: "cloud", url: "https://api.silkcompute.com", docs: "https://silkcompute.com/docs/quickstart", model: "deepseek-v4.1-flash-1017-uncensored" },
  openrouter: { label: "OpenRouter", group: "cloud", url: "https://openrouter.ai/api/v1", docs: "https://openrouter.ai/settings/keys", stt: STT, sttModels: "/models?output_modalities=transcription" },
  groq: { label: "Groq", group: "cloud", url: "https://api.groq.com/openai/v1", docs: "https://console.groq.com/keys", stt: STT, sttModel: "whisper-large-v3", limit: NEW_LIMIT },
  together: { label: "Together AI", group: "cloud", url: "https://api.together.ai/v1", docs: "https://api.together.ai/settings/api-keys", stt: STT, sttModel: "openai/whisper-large-v3" },
  fireworks: { label: "Fireworks", group: "cloud", url: "https://api.fireworks.ai/inference/v1", docs: "https://app.fireworks.ai/settings/users/api-keys" },
  deepseek: { label: "DeepSeek", group: "cloud", url: "https://api.deepseek.com", docs: "https://platform.deepseek.com/api_keys" },
  mistral: { label: "Mistral", group: "cloud", url: "https://api.mistral.ai/v1", docs: "https://console.mistral.ai/api-keys", stt: STT, sttModel: "voxtral-mini-latest" },
  xai: { label: "xAI (Grok)", group: "cloud", url: "https://api.x.ai/v1", docs: "https://console.x.ai", limit: NEW_LIMIT },
  gemini: { label: "Google Gemini", group: "cloud", url: "https://generativelanguage.googleapis.com/v1beta/openai", docs: "https://aistudio.google.com/apikey" },
  cerebras: { label: "Cerebras", group: "cloud", url: "https://api.cerebras.ai/v1", docs: "https://cloud.cerebras.ai", limit: NEW_LIMIT },
  deepinfra: { label: "DeepInfra", group: "cloud", url: "https://api.deepinfra.com/v1/openai", docs: "https://deepinfra.com/dash/api_keys", stt: STT, sttModel: "openai/whisper-large-v3" },
  perplexity: { label: "Perplexity", group: "cloud", url: "https://api.perplexity.ai/orchestrator/v1", docs: "https://console.perplexity.ai/project/keys" },

  lmstudio: { label: "LM Studio", group: "local", url: "http://localhost:1234/v1", docs: "https://lmstudio.ai/docs/developer/openai-compat", hint: "Open LM Studio, load a model and start the server in its Developer tab." },
  ollama: { label: "Ollama", group: "local", url: "http://localhost:11434/v1", docs: "https://docs.ollama.com/api/openai-compatibility", hint: "Start the Ollama app, or run “ollama serve”.", modelsFallback: "/../api/tags", stt: STT },
  llamacpp: { label: "llama.cpp server", group: "local", url: "http://localhost:9931/v1", docs: "https://github.com/ggml-org/llama.cpp/tree/master/tools/server", hint: "Run “llama-server -m model.gguf”. Older builds listen on :8080.", stt: STT },
  koboldcpp: { label: "KoboldCpp", group: "local", url: "http://localhost:5001/v1", docs: "https://github.com/LostRuins/koboldcpp/wiki", hint: "Start KoboldCpp with a model loaded.", stt: STT, sttModel: "whisper" },
  jan: { label: "Jan", group: "local", url: "http://localhost:1337/v1", docs: "https://docs.jan.ai/desktop/api-server", hint: "Start the Local API Server in Jan's settings." },
  vllm: { label: "vLLM", group: "local", url: "http://localhost:8000/v1", docs: "https://docs.vllm.ai/en/latest/serving/online_serving/", hint: "Run “vllm serve <model>”.", stt: STT },
  textgen: { label: "text-generation-webui", group: "local", url: "http://localhost:5000/v1", docs: "https://github.com/oobabooga/textgen", hint: "Start it with --api.", stt: STT, sttModel: "whisper-1" },
  localai: { label: "LocalAI", group: "local", url: "http://localhost:8080/v1", docs: "https://localai.io", hint: "Start the LocalAI container.", stt: STT, sttModel: "whisper-1" },
  // has no model list, it runs the one it was started with
  whispercpp: { label: "whisper.cpp server", group: "local", url: "http://localhost:8080", docs: "https://github.com/ggml-org/whisper.cpp/tree/master/examples/server", hint: "Run “whisper-server -m model.bin”.", sttOnly: true, stt: "/inference", sttModel: "whisper-1", models: "/health" },
  speaches: { label: "Speaches (faster-whisper)", group: "local", url: "http://localhost:8000/v1", docs: "https://speaches.ai", hint: "Start the speaches container.", sttOnly: true, stt: STT, sttModel: "Systran/faster-whisper-small" },

  custom: { label: "Custom", group: "custom", url: "", docs: "", stt: STT },
  custom2: { label: "Custom 2", group: "custom", url: "", docs: "", stt: STT },
};

export const isProvider = (id: unknown): id is ProviderId => typeof id === "string" && Object.hasOwn(PROVIDERS, id);
/** "<provider>:<model>" */
export const isModelKey = (k: string) => isProvider(k.split(":")[0]) && /^[^:]+:./.test(k);

const isLocalhost = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
/** A key is sent there, so https only unless it's on this PC. Nothing but host and path: the url is shown and logged. */
export function cleanUrl(v: unknown): string | null {
  if (typeof v !== "string" || !URL.canParse(v.trim())) return null;
  const u = new URL(v.trim());
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocalhost(u))) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return u.href.replace(/\/+$/, "");
}

export const urlOf = (c: Config, id: ProviderId) => (PROVIDERS[id].group === "cloud" ? "" : c.providerUrls[id]) || PROVIDERS[id].url;
export const labelOf = (c: Config, id: ProviderId) => c.providerLabels[id] || PROVIDERS[id].label;
/** Slow to answer, and not always running. */
export const isLocal = (c: Config, id: ProviderId) => PROVIDERS[id].group === "local" || (PROVIDERS[id].group === "custom" && !!urlOf(c, id) && isLocalhost(new URL(urlOf(c, id))));
/** What it needs before it can be asked anything, or null. */
export function missing(c: Config, id: ProviderId): string | null {
  if (!urlOf(c, id)) return `Enter the address of ${labelOf(c, id)} first`;
  if (PROVIDERS[id].group === "cloud" && !c.providerKeys[id]) return `Add an API key for ${labelOf(c, id)} first (get one at ${PROVIDERS[id].docs})`;
  return null;
}
export const sttReady = (c: Config) => !!c.sttModel && !missing(c, c.sttProvider);
export const timeoutMs = (c: Config, id: ProviderId, cloudMs: number) => (isLocal(c, id) ? c.localTimeoutSec * 1000 : cloudMs);
/** The registry as the panel shows it. */
export const providerList = (c: Config) =>
  Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { ...p, label: labelOf(c, id), url: urlOf(c, id), ready: !missing(c, id) }]));
