// Provider registry, keys, migration, local servers. Offline, part of npm test.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.DMCP_CONFIG = join(mkdtempSync(join(tmpdir(), "dmcp-test-config-")), "config.json"); // before server/config.ts loads
const { DEFAULTS, fire, GENERAL, logged, mock, outs, sleep, test: testOn, until } = await import("./harness.ts");
const harness = await import("./harness.ts"); // live bindings: cfg and engine are replaced per test
const { applyPatch, loadConfig, publicConfig, saveConfig } = await import("../server/config.ts");
const { complete, listModels, scanLocal } = await import("../server/ai.ts");
const { cleanUrl, isLocal, isModelKey, missing, PROVIDERS, providerList, sttReady, urlOf } = await import("../server/providers.ts");
const { readEvents } = await import("../server/runs.ts");

const G = globalThis as any;
const UP = new Set(G.__up);
const test: typeof testOn = (name, patch, fn) =>
  testOn(name, patch, async (t) => {
    G.__history.splice(0);
    G.__up = new Set(UP);
    G.__answer = {};
    G.__clouds = [];
    await fn(t);
  });
const FILE = process.env.DMCP_CONFIG;
const onDisk = () => JSON.parse(readFileSync(FILE, "utf8"));
const load = (file: object) => (writeFileSync(FILE, JSON.stringify(file)), loadConfig());
/** What went out to providers while `f` ran. */
const during = async (f: () => unknown) => {
  const before = (await mock()).requests.length;
  await f();
  return (await mock()).requests.slice(before);
};
const ask = (c: typeof DEFAULTS, provider: string, model = "m") => complete(c, { provider, model, maxTokens: 50, system: "s", user: "u" });
const withKey = (id: string, key = `${id}-SECRET`) => ({ ...DEFAULTS, providerKeys: { [id]: key } });
const STT_PROVIDERS = ["openai", "openrouter", "groq", "together", "mistral", "deepinfra", "ollama", "llamacpp", "koboldcpp", "vllm", "textgen", "localai", "whispercpp", "speaches", "custom", "custom2"];

process.stdout.write("\nproviders: registry\n");

await test("shape: every entry is usable as it is", {}, () => {
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.ok(/^[a-z0-9]+$/.test(id) && p.label, id);
    if (p.group === "custom") assert.equal(p.url, "");
    else assert.equal(cleanUrl(p.url), p.url, id);
    if (p.group === "cloud") assert.ok(p.url.startsWith("https://") && p.docs.startsWith("https://"), id);
    if (p.group === "local") assert.ok(new URL(p.url).hostname === "localhost" && p.hint, id);
    if (p.sttOnly) assert.ok(p.stt, id);
  }
  assert.deepEqual(Object.keys(PROVIDERS).filter((id) => PROVIDERS[id].stt), STT_PROVIDERS);
  assert.ok(isModelKey("ollama:llama3.2:latest") && isModelKey("silk:a"));
  for (const bad of ["silk", "silk:", ":a", "evil:a", "__proto__:a", "constructor:a", ""]) assert.ok(!isModelKey(bad), bad);
});

await test("each cloud provider gets its own address, headers and limit name, and refuses redirects", {}, async () => {
  const expected: Record<string, [string, string?]> = {
    openai: ["https://api.openai.com/v1", "max_completion_tokens"],
    silk: ["https://api.silkcompute.com"],
    openrouter: ["https://openrouter.ai/api/v1"],
    groq: ["https://api.groq.com/openai/v1", "max_completion_tokens"],
    together: ["https://api.together.ai/v1"],
    fireworks: ["https://api.fireworks.ai/inference/v1"],
    deepseek: ["https://api.deepseek.com"],
    mistral: ["https://api.mistral.ai/v1"],
    xai: ["https://api.x.ai/v1", "max_completion_tokens"],
    gemini: ["https://generativelanguage.googleapis.com/v1beta/openai"],
    cerebras: ["https://api.cerebras.ai/v1", "max_completion_tokens"],
    deepinfra: ["https://api.deepinfra.com/v1/openai"],
    perplexity: ["https://api.perplexity.ai/orchestrator/v1"],
  };
  assert.deepEqual(Object.keys(PROVIDERS).filter((id) => PROVIDERS[id].group === "cloud").sort(), ["anthropic", ...Object.keys(expected)].sort());
  for (const [id, [url, limit = "max_tokens"]] of Object.entries(expected)) {
    const [chat, models] = await during(async () => {
      assert.match(await ask(withKey(id), id), /mock reply/);
      assert.ok((await listModels(withKey(id), id, false)).length, id);
    });
    assert.deepEqual([chat.url, chat.method, chat.redirect], [`${url}/chat/completions`, "POST", "error"]);
    assert.deepEqual(chat.headers, { Authorization: `Bearer ${id}-SECRET`, "content-type": "application/json" });
    assert.deepEqual(chat.body, { model: "m", [limit]: 50, messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }] });
    assert.deepEqual([models.url, models.headers, models.redirect], [`${url}/models`, { Authorization: `Bearer ${id}-SECRET` }, "error"]);
  }
});

await test("Anthropic keeps its native API", {}, async () => {
  const [chat, models] = await during(async () => {
    await ask(withKey("anthropic"), "anthropic");
    await listModels(withKey("anthropic"), "anthropic", false);
  });
  assert.deepEqual([chat.url, chat.headers], ["https://api.anthropic.com/v1/messages", { "x-api-key": "anthropic-SECRET", "anthropic-version": "2023-06-01", "content-type": "application/json" }]);
  assert.deepEqual(chat.body, { model: "m", max_tokens: 50, system: "s", messages: [{ role: "user", content: "u" }] });
  assert.equal(models.url, "https://api.anthropic.com/v1/models?limit=100");
});

await test("errors name the provider, link to its keys, and never contain the key", {}, async () => {
  await assert.rejects(ask(DEFAULTS, "openrouter"), /Add an API key for OpenRouter first.*openrouter\.ai\/settings\/keys/);
  for (const [id, link] of [["openrouter", "openrouter.ai/settings/keys"], ["gemini", "aistudio.google.com/apikey"], ["anthropic", "platform.claude.com/settings/keys"]]) {
    const e = (await ask(withKey(id, "bad-key-SECRET"), id).catch((e) => e)) as Error;
    assert.ok(e.message.startsWith(`${PROVIDERS[id].label} rejected the key (`) && e.message.includes(`Get one at https://${link}`), e.message);
    assert.ok(!e.message.includes("SECRET"), e.message);
  }
  await assert.rejects(ask(withKey("groq"), "groq", ""), /Pick a model for Groq first/);
  const odd = (await ask(withKey("groq", "line\nbreak-SECRET"), "groq").catch((e) => e)) as Error; // fetch quotes a header it can't send
  assert.ok(odd.message.startsWith("Couldn't reach Groq") && !odd.message.includes("SECRET"), odd.message);
});

await test("OpenRouter's and whisper.cpp's speech-to-text lists, bare arrays, old Ollama", {}, async () => {
  assert.deepEqual(await listModels(withKey("openrouter"), "openrouter", true), ["elevenlabs/scribe-v2", "mistralai/voxtral-mini-transcribe-3-0"]);
  assert.deepEqual(await listModels(withKey("together"), "together", false), ["meta-llama/Llama-3.3-70B"]);
  assert.deepEqual(await listModels(DEFAULTS, "whispercpp", true), []);
  assert.deepEqual(await listModels(DEFAULTS, "ollama", false), ["llama3.2:latest", "llava:7b"]);
  process.env.MOCK_OLLAMA_OLD = "1";
  try {
    const [first, second] = await during(async () => assert.deepEqual(await listModels(DEFAULTS, "ollama", false), ["llama3.2:latest", "llava:7b"]));
    assert.deepEqual([first.url, new URL(second.url).href], ["http://localhost:11434/v1/models", "http://localhost:11434/api/tags"]);
  } finally {
    delete process.env.MOCK_OLLAMA_OLD;
  }
});

process.stdout.write("\nproviders: keys and settings\n");

await test("a key only goes to its own host; secrets never reach the browser or the run log", {}, async () => {
  let c = { ...DEFAULTS, providerKeys: Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, `${id}-SECRET`])) };
  c = applyPatch(c, { providerUrls: { custom: "https://one.example/v1" }, providerKeys: { custom: "custom-SECRET" }, provider: "openrouter" });
  G.__clouds = ["https://one.example/v1"];
  G.__up = new Set(Object.values(PROVIDERS).filter((p) => p.group === "local").map((p) => new URL(p.url).port));
  const reqs = await during(async () => {
    for (const id of Object.keys(PROVIDERS)) if (urlOf(c, id)) await ask(c, id).catch(() => {});
  });
  assert.ok(reqs.length >= 24);
  for (const r of reqs) {
    const key = r.headers["x-api-key"] ?? r.headers.Authorization;
    const id = key.match(/(\w+)-SECRET/)![1];
    assert.equal(new URL(r.url).origin, new URL(urlOf(c, id)).origin);
  }
  for (const shown of [publicConfig(c), providerList(c)]) assert.ok(!JSON.stringify(shown).includes("SECRET"));
  assert.equal(publicConfig(c).has.providerKeys.openrouter, true);
  const { runs } = harness;
  runs.start("r", "", { id: "111111111111111111", names: ["Super"] }, c);
  const id = runs.live()!.id;
  runs.configChange(c, applyPatch(c, { providerKeys: { groq: "new-SECRET" }, providerUrls: { custom: "http://localhost:9/v1" } }));
  assert.deepEqual(readEvents(id).find((e) => e.type === "config_change")!.changes, { providerKeys: "changed", providerUrls: "changed" });
});

await test("changing an editable address forgets its key, others keep theirs", {}, () => {
  let c = applyPatch(DEFAULTS, { providerKeys: { custom: "c", groq: "g", lmstudio: "l" } });
  c = applyPatch(c, { providerUrls: { custom: "https://one.example/v1/" } });
  assert.deepEqual([c.providerUrls, c.providerKeys], [{ custom: "https://one.example/v1" }, { custom: "c", groq: "g", lmstudio: "l" }]); // it had no address before
  c = applyPatch(c, { providerUrls: { custom: "https://one.example/v2" } });
  assert.equal(c.providerKeys.custom, "c", "same server");
  assert.deepEqual(applyPatch(c, { providerUrls: { custom: "https://two.example/v1" } }).providerKeys, { groq: "g", lmstudio: "l" });
  assert.equal(applyPatch(c, { providerUrls: { custom: "https://two.example/v1" }, providerKeys: { custom: "new" } }).providerKeys.custom, "new");
  assert.deepEqual(applyPatch(c, { providerUrls: { custom: null } }).providerKeys, { groq: "g", lmstudio: "l" });
  assert.deepEqual(applyPatch(c, { providerUrls: { lmstudio: "http://localhost:4321/v1" } }).providerKeys, { custom: "c", groq: "g" });
  assert.deepEqual(applyPatch(c, { providerUrls: { groq: "https://evil.example" } }), c, "a cloud address can't be changed");
  for (const bad of ["http://api.groq.com", "http://192.168.1.5:1234/v1", "file:///x", "https://u:p@x.com", "https://x.com/?key=1", "nope", 5, ""]) assert.throws(() => applyPatch(c, { providerUrls: { custom: bad } }), /https/, String(bad));
});

await test("patches are validated; switching provider picks its model", {}, () => {
  const c = applyPatch(DEFAULTS, { provider: "evil", visionProvider: "whispercpp", sttProvider: "silk", providerKeys: { evil: "x", __proto__: "x", silk: "  \"s\" ", groq: 5 }, providerLabels: { custom: " Mine ", groq: "x" }, localTimeoutSec: 9999 });
  assert.deepEqual([c.provider, c.visionProvider, c.sttProvider, c.providerKeys, c.providerLabels, c.localTimeoutSec], ["anthropic", "anthropic", "groq", { silk: "s" }, { custom: "Mine" }, 290]);
  assert.deepEqual(applyPatch(c, { providerKeys: { silk: "" } }).providerKeys, { silk: "s" });
  assert.deepEqual(applyPatch(c, { providerKeys: { silk: null } }).providerKeys, {});
  assert.deepEqual(applyPatch(c, { providerKeys: null, providerUrls: null }).providerKeys, { silk: "s" });
  assert.equal(applyPatch(c, { provider: "silk" }).model, "deepseek-v4.1-flash-1017-uncensored");
  assert.equal(applyPatch(c, { provider: "ollama" }).model, "");
  assert.equal(applyPatch(c, { provider: "ollama", model: "llama3" }).model, "llama3");
  assert.deepEqual([applyPatch(c, { sttProvider: "openai" }).sttModel, applyPatch(c, { visionProvider: "ollama" }).visionModel], ["whisper-1", ""]);
  assert.equal(providerList(c).custom.label, "Mine");
  assert.deepEqual(DEFAULTS.providerKeys, {}, "defaults aren't written to");
});

await test("what's missing: a cloud key, a custom address, nothing for local", {}, () => {
  assert.match(missing(DEFAULTS, "xai")!, /key for xAI/);
  assert.equal(missing(withKey("xai"), "xai"), null);
  assert.equal(missing(DEFAULTS, "lmstudio"), null);
  assert.match(missing(DEFAULTS, "custom")!, /address/);
  const c = applyPatch(DEFAULTS, { providerUrls: { custom: "http://localhost:5555/v1", custom2: "https://x.example" } });
  assert.deepEqual([missing(c, "custom"), isLocal(c, "custom"), isLocal(c, "custom2"), isLocal(c, "ollama"), isLocal(c, "groq")], [null, true, false, true, false]);
  assert.ok(!sttReady(DEFAULTS) && sttReady(withKey("groq")) && sttReady({ ...DEFAULTS, sttProvider: "speaches" }) && !sttReady({ ...withKey("groq"), sttModel: "" }));
});

process.stdout.write("\nproviders: config.json\n");

const OLD = {
  discordToken: "tok", anthropicKey: "a-key", silkKey: "s-key", provider: "silk", model: "glm-5.3-flash-uncensored", systemPrompt: "default",
  systemPrompts: { "silk:glm-5.3-flash-uncensored": "mine", "anthropic:claude-haiku-5-5": "other" }, saveSecrets: true, cooldownSec: 7, blockedWords: "x",
  sttUrl: "https://api.groq.com/openai/v1", sttKey: "g-key", sttModel: "whisper-large-v3-turbo", visionProvider: "anthropic", visionModel: "claude-haiku-5-5", visionCapable: { "silk:glm-5.3-flash-uncensored": false },
};

await test("an old config.json: keys, speech-to-text, prompts, models and everything else carry over", {}, () => {
  const c = load(OLD);
  assert.deepEqual(c.providerKeys, { anthropic: "a-key", silk: "s-key", groq: "g-key" });
  assert.deepEqual([c.provider, c.model, c.sttProvider, c.sttModel, c.visionProvider, c.visionModel], ["silk", "glm-5.3-flash-uncensored", "groq", "whisper-large-v3-turbo", "anthropic", "claude-haiku-5-5"]);
  assert.deepEqual([c.systemPrompts, c.visionCapable, c.cooldownSec, c.blockedWords, c.discordToken], [OLD.systemPrompts, OLD.visionCapable, 7, "x", "tok"]);
  assert.ok(sttReady(c));
  saveConfig(c);
  assert.ok(!["anthropicKey", "silkKey", "sttKey", "sttUrl"].some((k) => k in onDisk()));
  assert.deepEqual(loadConfig(), c, "saved and loaded again it's the same");
});

await test("old speech-to-text servers: known, custom, local, Silk, broken", {}, () => {
  const stt = (sttUrl: unknown, sttKey = "k", more = {}) => {
    const c = load({ ...OLD, sttUrl, sttKey, ...more });
    return [c.sttProvider, urlOf(c, c.sttProvider), c.providerKeys[c.sttProvider], c.sttModel];
  };
  const m = OLD.sttModel;
  assert.deepEqual(stt("https://api.openai.com/v1"), ["openai", "https://api.openai.com/v1", "k", m]);
  assert.deepEqual(stt("https://stt.example/v1"), ["custom", "https://stt.example/v1", "k", m]);
  assert.deepEqual(stt("http://localhost:8000/v1", ""), ["custom", "http://localhost:8000/v1", undefined, m]);
  assert.deepEqual(stt("https://api.silkcompute.com", ""), ["custom", "https://api.silkcompute.com", "s-key", m]);
  assert.deepEqual(stt("nonsense"), ["groq", PROVIDERS.groq.url, undefined, m]); // whose key it was can't be known
  assert.deepEqual(stt(undefined), ["groq", PROVIDERS.groq.url, "k", m]);
  assert.deepEqual(load({ anthropicKey: "a" }).providerKeys, { anthropic: "a" });
  assert.deepEqual(load({}), DEFAULTS);
});

await test("hand-edited nonsense doesn't break anything or send a key astray", {}, () => {
  const c = load({ provider: "evil", sttProvider: "silk", visionProvider: "speaches", providerKeys: { evil: "x", groq: 5, silk: "s" }, providerUrls: { groq: "https://evil.example", custom: "http://evil.example", lmstudio: "http://localhost:99/v1" }, providerLabels: { silk: "x", custom: "ok" } });
  assert.deepEqual([c.provider, c.sttProvider, c.visionProvider, c.providerKeys, c.providerUrls, c.providerLabels], ["anthropic", "groq", "anthropic", { silk: "s" }, { lmstudio: "http://localhost:99/v1" }, { custom: "ok" }]);
});

await test("keys are only written with Remember on; env keys work and are never written", {}, () => {
  const c = load({ ...OLD, saveSecrets: false });
  saveConfig(c);
  assert.ok(!readFileSync(FILE, "utf8").includes("-key"));
  const env = { ANTHROPIC_API_KEY: "env-a", SILK_API_KEY: "env-s", OPENAI_API_KEY: "env-o", OPENROUTER_API_KEY: "env-r", STT_API_KEY: "env-t", OLLAMA_API_KEY: "env-l", DISCORD_TOKEN: "env-d" };
  Object.assign(process.env, env);
  try {
    const e = load(OLD);
    assert.deepEqual([e.discordToken, e.providerKeys], ["env-d", { anthropic: "env-a", silk: "env-s", openai: "env-o", openrouter: "env-r", groq: "env-t" }]); // OLLAMA_API_KEY is for ollama.com
    saveConfig(applyPatch(e, { providerKeys: { silk: "typed", mistral: "m-key" } }));
    assert.deepEqual([onDisk().discordToken, onDisk().providerKeys], ["tok", { anthropic: "a-key", groq: "g-key", silk: "typed", mistral: "m-key" }]);
    assert.ok(!readFileSync(FILE, "utf8").includes("env-"));
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
  }
  assert.equal(loadConfig().providerKeys.anthropic, "a-key");
});

process.stdout.write("\nproviders: local models\n");

const LM = { provider: "lmstudio", model: "gemma-4-12b", providerKeys: {} };
await test("a local provider answers without a key, at an editable address, with one if it's set", LM, async () => {
  const [r] = await during(async () => {
    await fire("bob", "yo");
    await until("sent", () => outs().length === 1);
  });
  assert.deepEqual([r.url, r.headers.Authorization], ["http://localhost:1234/v1/chat/completions", undefined]);
  G.__up.add("4321");
  const [moved] = await during(() => ask(applyPatch(harness.cfg, { providerUrls: { lmstudio: "http://127.0.0.1:4321/v1" }, providerKeys: { lmstudio: "k" } }), "lmstudio"));
  assert.deepEqual([moved.url, moved.headers.Authorization], ["http://127.0.0.1:4321/v1/chat/completions", "Bearer k"]);
});

await test("a local server that's down: clear error, nothing sent, the next message works", LM, async (t) => {
  G.__up.delete("1234");
  await fire("bob", "yo");
  await until("error", () => logged("LM Studio isn't running on :1234. Open LM Studio"));
  assert.equal((await t.sent()).length, 0);
  await assert.rejects(listModels(harness.cfg, "lmstudio", false), /LM Studio isn't running on :1234/);
  G.__up.add("1234");
  await fire("bob", "still there?");
  await until("sent", () => outs().length === 1);
});

await test("a slow local model: its own limit, cloud keeps the default", { ...LM, localTimeoutSec: 0.3 }, async (t) => {
  process.env.MOCK_DELAY_MS = "700";
  await fire("bob", "yo");
  await until("gave up", () => logged("LM Studio didn't answer within 0.3s (the limit for local models is in the Brain card)"));
  assert.equal((await t.sent()).length, 0);
  assert.match(await ask({ ...withKey("groq"), localTimeoutSec: 0.3 }, "groq"), /mock reply/);
  harness.cfg.localTimeoutSec = 5;
  await fire("bob", "again");
  await until("sent", () => outs().length === 1);
});

await test("stopping doesn't wait for a slow local model", LM, async (t) => {
  process.env.MOCK_DELAY_MS = "3000";
  await fire("bob", "yo");
  await until("asking", () => logged("asking LM Studio"));
  await sleep(50);
  harness.engine.killAll(true);
  await until("dropped", () => logged("dropped the reply being written"));
  assert.equal((await t.sent()).length, 0);
});

const typed = async (f: () => Promise<unknown>) => {
  const before = (await mock()).typing.length;
  await f();
  return (await mock()).typing.length - before;
};
await test("“is typing…” is up while a local model writes, but not for drafts, cloud models or killed channels", { ...LM, typingSim: true }, async () => {
  process.env.MOCK_DELAY_MS = "400";
  const writing = (patch: object) => typed(async () => {
    harness.logs.length = 0;
    Object.assign(harness.cfg, patch);
    const done = harness.engine.replyNow(GENERAL); // ⚡
    await until("asking", () => logged("asking "));
    await sleep(150);
    harness.engine.running = false;
    harness.engine.killAll(true);
    await done;
    harness.engine.killAll(false);
    harness.engine.running = true;
  });
  await fire("bob", "hm", "");
  await sleep(100);
  assert.equal(await writing({}), 1);
  assert.equal(await writing({ sendMode: "draft" }), 0);
  assert.equal(await writing({ sendMode: "auto", typingSim: false }), 0);
  assert.equal(await writing({ typingSim: true, provider: "anthropic", model: "claude-haiku-5-5", providerKeys: { anthropic: "k" } }), 0);
});

await test("the scan only ever asks localhost, sends no key, and knows what answered", {}, async () => {
  G.__up = new Set(["1234", "11434", "8080", "8000", "1337", "5000"]);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  G.__answer = { 8000: () => json({ data: [{ id: "qwen" }] }), 1337: () => json({ error: "no" }, 401), 5000: () => json({ hello: "some other app" }) };
  let found: Awaited<ReturnType<typeof scanLocal>> = [];
  const reqs = await during(async () => (found = await scanLocal()));
  assert.ok(reqs.length >= 8);
  for (const r of reqs) {
    const u = new URL(r.url);
    assert.ok(["localhost", "127.0.0.1"].includes(u.hostname) && u.protocol === "http:" && u.pathname === "/v1/models" && r.method === "GET" && r.redirect === "error", r.url);
    assert.ok(["1234", "11434", "9931", "5001", "1337", "8000", "5000", "8080"].includes(u.port), r.url);
    assert.deepEqual(r.headers, {});
  }
  assert.deepEqual(found, [
    { url: "http://localhost:1234/v1", providers: ["lmstudio"], models: ["qwen3-vl-8b", "gemma-4-12b", "text-embedding-nomic"], locked: false },
    { url: "http://localhost:11434/v1", providers: ["ollama"], models: ["llama3.2:latest", "llava:7b"], locked: false },
    { url: "http://localhost:1337/v1", providers: ["jan"], models: [], locked: true },
    { url: "http://localhost:8000/v1", providers: ["vllm"], models: ["qwen"], locked: false },
  ]);
  G.__up = new Set();
  assert.deepEqual(await scanLocal(), []);
});

const WHISPER = { sttProvider: "whispercpp", sttModel: "whisper-1", listenDelay: false };
await test("local speech-to-text: whisper.cpp's path, no key", WHISPER, async () => {
  const [r] = await during(async () => {
    await fire("bob", "", "mention=1&voice=3");
    await until("sent", () => outs().length === 1);
  });
  assert.deepEqual([r.url, r.headers, r.redirect], ["http://localhost:8080/inference", {}, "error"]);
  assert.ok(logged("🎤 transcribed"));
  G.__up.delete("8080");
  await fire("bob", "", "mention=1&voice=4");
  await until("sent anyway", () => outs().length === 2);
  assert.ok(logged("whisper.cpp server isn't running on :8080"));
});

await test("other speech-to-text servers use /audio/transcriptions", { listenDelay: false }, async () => {
  G.__up.add("8000");
  for (const [id, key, url] of [["speaches", "", "http://localhost:8000/v1/audio/transcriptions"], ["openrouter", "r", "https://openrouter.ai/api/v1/audio/transcriptions"], ["mistral", "m", "https://api.mistral.ai/v1/audio/transcriptions"]]) {
    Object.assign(harness.cfg, { sttProvider: id, sttModel: "x", providerKeys: { anthropic: "k", ...(key ? { [id]: key } : {}) } });
    const n = outs().length;
    const [r] = await during(async () => {
      await fire("bob", "", "mention=1&voice=3");
      await until("sent", () => outs().length > n);
    });
    assert.deepEqual([r.url, r.headers.Authorization], [url, key ? `Bearer ${key}` : undefined]);
  }
});

await test("local vision: captions and pictures go the same way", { ...LM, visionProvider: "ollama", visionModel: "llava:7b", visionCapable: { "lmstudio:gemma-4-12b": false } }, async () => {
  const reqs = await during(async () => {
    await fire("bob", "look", "mention=1&image=1");
    await until("sent", () => outs().length === 1);
  });
  assert.deepEqual(reqs.map((r) => [r.url, r.body.model]), [["http://localhost:11434/v1/chat/completions", "llava:7b"], ["http://localhost:1234/v1/chat/completions", "gemma-4-12b"]]);
  harness.cfg.visionCapable = { "lmstudio:gemma-4-12b": true };
  const [direct] = await during(async () => {
    await fire("bob", "and this", "mention=1&image=1");
    await until("sent", () => outs().length === 2);
  });
  assert.equal(direct.body.messages[1].content[1].image_url.url.slice(0, 22), "data:image/png;base64,");
});

process.exit();
