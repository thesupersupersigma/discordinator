// Thinking never leaks, the Reasoning setting. Offline, part of npm test.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Config, ReasoningLevel } from "../shared/types.ts";
import { cfg, DEFAULTS, engine, fire, logged, logs, mock, outs, runs, sleep, test, until } from "./harness.ts";
const { DATA } = await import("../server/data.ts");
const { complete, levelsOf, listModels } = await import("../server/ai.ts");
const { applyPatch } = await import("../server/config.ts");
const { PROVIDERS, providerList, reasoningOf } = await import("../server/providers.ts");
const { readEvents } = await import("../server/runs.ts");
const { exportRun } = await import("../server/export.ts");
const { splitThinking } = await import("../server/thinking.ts");

const ME = { id: "111111111111111111", names: ["Super"] };
const SERVER = "900000000000000001";
const SILK = "deepseek-v4.1-flash-1017-uncensored";
const onSilk: Partial<Config> = { provider: "silk", model: SILK, providerKeys: { silk: "sk-silk", anthropic: "sk-ant" } };
const SECRET = "ZEBRA";
/** Everything under data/, as one text. */
const allData = (dir = DATA): string => readdirSync(dir).map((f) => join(dir, f)).map((f) => (statSync(f).isDirectory() ? allData(f) : readFileSync(f, "utf8"))).join("\n");

process.stdout.write("\nthinking: taken out of the text\n");

await test("what's cut and what's left", {}, () => {
  const cases: [string, string][] = [
    ["<think>\nOkay, the user wants ZEBRA.\n</think>\n\nlmao no way", "lmao no way"], // DeepSeek, Qwen
    ["<think>\n\n</think>\n\nyo", "yo"], // Qwen with thinking off
    ["The user is asking ZEBRA\n</think>\nyo", "yo"], // DeepSeek R1, vLLM: the opener was in the prompt
    ["<think>ZEBRA and then it was cut o", ""],
    ["yo<think>ZEBRA", "yo"],
    ["<thinking>ZEBRA</thinking>yo", "yo"],
    ["<reasoning>ZEBRA</reasoning>yo", "yo"],
    ["<thought>ZEBRA</thought>yo", "yo"], // Gemini with thoughts included
    ["<THINK>ZEBRA</Think>yo", "yo"],
    ['< think time="3" >ZEBRA</ think >yo', "yo"],
    ["<seed:think>ZEBRA</seed:think>yo", "yo"], // Seed-OSS
    ["◁think▷ZEBRA◁/think▷yo", "yo"], // Kimi
    ["◁think▷ZEBRA", ""],
    ["ZEBRA◁/think▷yo", "yo"],
    ["[THINK]ZEBRA[/THINK]yo", "yo"], // Magistral
    ["<|channel|>analysis<|message|>ZEBRA<|end|><|start|>assistant<|channel|>final<|message|>yo", "yo"], // gpt-oss
    ["<|channel|>analysis<|message|>ZEBRA", ""],
    ["<|channel>thought\nZEBRA<channel|>yo", "yo"], // Gemma
    ["<think>ZEBRA</think>a<think>ZEBRA</think>b", "ab"],
    ["<think>ZEBRA <think>ZEBRA</think> ZEBRA</think>yo", "yo"],
    ["<think>I'll write </think> when done ZEBRA</think>yo", "yo"],
    ["<think>ZEBRA</thinking>yo", "yo"],
    ["ZEBRA</think>yo<think>ZEBRA", "yo"],
    ["<think>a\n|||\nZEBRA <reply to=\"1\">ZEBRA</reply> <edit>ZEBRA</edit></think>yo\n|||\nok <edit>okay</edit>", "yo\n|||\nok <edit>okay</edit>"],
    ["<reply to=\"1\"><think>ZEBRA</think>yo</reply>", "<reply to=\"1\">yo</reply>"],
  ];
  for (const [raw, text] of cases) {
    const got = splitThinking(raw);
    assert.equal(got.text, text, raw);
    assert.equal(got.thinking.includes(SECRET), raw.includes(SECRET), raw);
  }
  for (const plain of ["i think so", "  yo\n", "a < b > c", "thinking... </3", "<3 think", "**reasoning**", "what's </thing>"])
    assert.deepEqual(splitThinking(plain), { text: plain, thinking: "" });
  const t = Date.now();
  splitThinking("<think ".repeat(20_000) + "<".repeat(50_000));
  assert.ok(Date.now() - t < 2000, "no runaway regex");
});

process.stdout.write("\nthinking: never gets anywhere\n");

const FAKE = `ZEBRA what if\n|||\nZEBRA <reply to="1">ZEBRA</reply> <edit>ZEBRA</edit> SKIP POSSIBLE CRISIS`;
for (const [name, text, patch] of [
  ["DeepSeek through Silk", `<think>\n${FAKE}\n</think>\n\nbruh\n|||\nno way`, onSilk],
  ["GLM, opener already gone", `${FAKE}\n</think>\nbruh\n|||\nno way`, { ...onSilk, model: "glm-5.3-uncensored" }],
  ["Qwen in LM Studio", `<think>\n${FAKE}\n</think>\n\nbruh\n|||\nno way`, { provider: "lmstudio", model: "qwen3-8b", providerKeys: {} }],
  ["Claude", `<thinking>${FAKE}</thinking>bruh\n|||\nno way`, {}],
] as [string, string, Partial<Config>][]) {
  await test(`${name}: only the answer is sent, fake markers in the thinking do nothing`, patch, async (t) => {
    process.env.MOCK_TEXT = text;
    process.env.MOCK_THINKING = FAKE;
    await fire("bob", "yo");
    await until("2 sends", () => outs().length === 2);
    await sleep(400); // a fake edit would come now
    assert.deepEqual((await t.sent()).map((s) => s.content), ["bruh", "no way"]);
    assert.equal((await mock()).patched.filter((p) => p.content.includes(SECRET)).length, 0);
    assert.ok(!JSON.stringify(logs).includes(SECRET) && engine.live().alerts.length === 0);
  });
}

await test("several people: thinking with fake reply blocks, around and inside the real ones", onSilk, async (t) => {
  await fire("carl", "first");
  const a = await fire("alice", "one");
  const b = await fire("bob", "two");
  process.env.MOCK_TEXT = `<think>\n<reply to="${a}">ZEBRA</reply><reply to="${b}">ZEBRA</reply>\n</think>\n<reply to="${a}"><think>ZEBRA</think>to alice</reply>\n<reply to="${b}">to bob</reply>`;
  await until("batch", () => outs().length >= 3);
  const last = (await t.sent()).slice(-2).map((s) => [s.message_reference?.message_id, s.content]);
  assert.deepEqual(last, [[a, "to alice"], [b, "to bob"]]);
  assert.ok(!JSON.stringify(await t.sent()).includes(SECRET));
});

await test("thinking that's cut off, or nothing but thinking: nothing is sent, the log says why", onSilk, async (t) => {
  process.env.MOCK_TEXT = `<think>\n${FAKE}`;
  await fire("bob", "yo");
  await until("said so", () => logged("model only thought, no answer"));
  assert.ok(logged("Raise “Max reply tokens”") && !logged("chose to stay quiet"));
  delete process.env.MOCK_TEXT;
  process.env.MOCK_BODY = "";
  process.env.MOCK_THINKING = FAKE;
  logs.length = 0;
  await fire("bob", "yo");
  await until("said so", () => logged("model only thought, no answer"));
  await sleep(50);
  assert.deepEqual([(await t.sent()).length, engine.drafts.size], [0, 0]);
});

await test("drafts, debug echo, runs and exports only ever see the answer, also with it shown in the log", { ...onSilk, sendMode: "draft", showThinking: true, debugEcho: "channel", debugLevel: "all", debugChannel: { id: "700000000000000003", name: "Lounge", guildId: SERVER, guildName: "Sigma Squad" } }, async (t) => {
  runs.start("r", "", ME, cfg);
  const id = runs.live()!.id;
  process.env.MOCK_TEXT = `<think>${FAKE}</think>bruh`;
  process.env.MOCK_THINKING = "ZEBRA aside";
  await fire("bob", "yo");
  await until("draft", () => engine.drafts.size === 1);
  const [d] = engine.drafts.values();
  assert.deepEqual(d.parts, [{ text: "bruh", edit: null }]);
  await engine.sendDraft(d.id);
  await sleep(250);
  const sent = JSON.stringify(await t.sent());
  assert.ok(sent.includes("[debug]") && sent.includes("bruh") && !sent.includes(SECRET) && !sent.includes("thinking"));
  exportRun(id, true);
  assert.ok(!allData().includes(SECRET));
  const shown = logs.filter((l) => l.thinking);
  assert.equal(shown.length, 1);
  assert.ok(shown[0].thinking!.includes("ZEBRA aside") && shown[0].thinking!.includes("ZEBRA what if") && !shown[0].text.includes(SECRET));
});

await test("captions and notes", { ...onSilk, visionCapable: { [`silk:${SILK}`]: false }, profiles: true, notes: true, memProvider: "silk", memModel: SILK }, async () => {
  process.env.MOCK_CAPTION = `<think>${FAKE}</think>a cat`;
  process.env.MOCK_NOTES = `<think>{"server":{"about":"ZEBRA."}}</think>{"server":{"about":"Frogs."},"people":{"P1":{"into":"Frogs. <think>ZEBRA</think>"}}}`;
  process.env.MOCK_THINKING = FAKE;
  await fire("bob", "look at this frog", "mention=1&image=1");
  await until("caption", () => logged("captioned image from Bob: [image: a cat]"));
  await until("sent", () => outs().length === 1);
  await engine.memory.refresh("servers", SERVER);
  assert.equal(engine.memory.list().find((s) => s.id === SERVER)!.auto.about, "Frogs.");
  assert.ok(!allData().includes(SECRET) && !JSON.stringify(logs).includes(SECRET));
  assert.ok(!JSON.stringify((await mock()).lastPrompt).includes(SECRET));
  engine.memory.forgetEveryone();
});

await test("a caption that's only thinking isn't one", { ...onSilk, visionCapable: { [`silk:${SILK}`]: false } }, async () => {
  process.env.MOCK_CAPTION = `<think>${FAKE}`;
  await fire("bob", "", "mention=1&image=1");
  await until("failed", () => logged("couldn't make out the image from Bob: the vision model answered nothing"));
  assert.ok(logged("model only thought, no answer") && !JSON.stringify(logs).includes(SECRET));
});

process.stdout.write("\nreasoning: what's sent\n");

const ALL = ["off", "minimal", "low", "medium", "high", "max"] as const;
const G = globalThis as any;
const keys = Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, "k"]));
/** The fields a level adds to the request, and its token limit. */
async function sentFor(id: string, model: string, level: ReasoningLevel | null) {
  const before = (await mock()).requests.length;
  const c: Config = { ...DEFAULTS, providerKeys: keys, thinkingBudget: 2000, reasoning: level ? { [`${id}:${model}`]: level } : {} };
  const a = await complete(c, { provider: id, model, maxTokens: 50, system: "s", user: "u" });
  const { model: _m, messages: _ms, system: _s, max_tokens, max_completion_tokens, ...fields } = (await mock()).requests[before].body;
  return { fields, limit: max_tokens ?? max_completion_tokens, got: a.reasoning };
}

const effort = (e: string) => ({ reasoning_effort: e });
const adaptive = (e: string) => ({ thinking: { type: "adaptive" }, output_config: { effort: e } });
const disabled = { thinking: { type: "disabled" } };
const orouter = (e: string) => ({ reasoning: { effort: e } });
// per model: off, minimal, low, medium, high, max; null = not offered
const EXPECTED: [string, string, (object | null)[]][] = [
  ["anthropic", "claude-haiku-5-5", [disabled, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-opus-5", [disabled, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-opus-5-5", [null, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-fable-5-2", [null, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-sonnet-5-5", [{ thinking: { type: "between_tools" } }, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-sonnet-5", [disabled, null, adaptive("low"), adaptive("medium"), adaptive("high"), adaptive("max")]],
  ["anthropic", "claude-haiku-4-5-20251001", [disabled, null, null, null, { thinking: { type: "enabled", budget_tokens: 2000 } }, null]],
  ["anthropic", "claude-opus-5-9", [null, null, null, null, null, null]], // not out yet: nothing is guessed
  ["openai", "gpt-6.2-sol", [null, null, effort("low"), effort("medium"), effort("high"), effort("max")]],
  ["openai", "gpt-6-luna", [effort("none"), null, effort("low"), effort("medium"), effort("high"), effort("max")]],
  ["openai", "gpt-5.6-terra", [effort("none"), null, effort("low"), effort("medium"), effort("high"), effort("max")]],
  ["openai", "gpt-5.4-mini", [effort("none"), null, effort("low"), effort("medium"), effort("high"), effort("xhigh")]],
  ["openai", "gpt-5.1", [effort("none"), null, effort("low"), effort("medium"), effort("high"), null]],
  ["openai", "gpt-5-mini-2025-08-07", [null, effort("minimal"), effort("low"), effort("medium"), effort("high"), null]],
  ["openai", "gpt-4o", [null, null, null, null, null, null]],
  ["openai", "gpt-5.1-codex", [null, null, null, null, null, null]],
  ["silk", SILK, [effort("none"), null, effort("low"), null, effort("high"), effort("max")]],
  ["openrouter", "z-ai/glm-5.3", [orouter("none"), orouter("minimal"), orouter("low"), orouter("medium"), orouter("high"), orouter("max")]],
  ["groq", "qwen/qwen3.8-27b", [effort("none"), null, effort("low"), effort("medium"), effort("high"), null]],
  ["groq", "openai/gpt-oss-20b", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["groq", "meta-models/muse-spark-open", [null, null, effort("low"), effort("medium"), effort("high"), effort("xhigh")]],
  ["groq", "llama-3.3-70b", [null, null, null, null, null, null]],
  ["together", "openai/gpt-oss-120b", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["together", "zai-org/GLM-5.2", [{ reasoning: { enabled: false } }, null, null, null, null, null]],
  ["together", "deepseek-ai/DeepSeek-V4-Pro-0813", [{ reasoning: { enabled: false } }, null, null, null, effort("high"), effort("max")]],
  ["fireworks", "accounts/fireworks/models/gpt-oss-120b", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["fireworks", "accounts/fireworks/models/deepseek-v4p1-flash", [effort("none"), null, effort("low"), null, effort("high"), effort("max")]],
  ["fireworks", "accounts/fireworks/models/glm-5p2", [effort("none"), null, null, null, effort("high"), effort("max")]],
  ["fireworks", "accounts/fireworks/models/deepseek-v3p2", [effort("none"), null, null, null, effort("high"), null]],
  ["fireworks", "accounts/fireworks/models/qwen3p8", [effort("none"), null, effort("low"), effort("medium"), effort("high"), null]],
  ["deepseek", "deepseek-v4-flash", [disabled, null, effort("low"), null, effort("high"), effort("max")]],
  ["mistral", "mistral-medium-3-5", [effort("none"), null, null, null, effort("high"), null]],
  ["mistral", "mistral-large-4-0", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["mistral", "zai-glm-5-3-flash", [null, null, effort("low"), null, effort("high"), effort("max")]],
  ["xai", "grok-4.7", [null, null, effort("low"), effort("medium"), effort("high"), effort("xhigh")]],
  ["xai", "grok-4.5", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["xai", "grok-4.3", [effort("none"), null, effort("low"), effort("medium"), null, null]],
  ["gemini", "models/gemini-4-neon", [null, null, effort("low"), effort("medium"), effort("high"), effort("xhigh")]],
  ["gemini", "models/gemini-4-carbon", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["gemini", "models/gemini-3-flash-preview", [null, effort("minimal"), effort("low"), effort("medium"), effort("high"), null]],
  ["gemini", "models/gemini-2.5-flash", [effort("none"), effort("minimal"), effort("low"), effort("medium"), effort("high"), null]],
  ["cerebras", "gpt-oss-120b", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["cerebras", "kimi-k3", [null, null, effort("low"), null, effort("high"), effort("max")]],
  ["cerebras", "kimi-k3.1-pro", [null, null, effort("low"), effort("medium"), effort("high"), effort("max")]],
  ["cerebras", "gemma-4-31b", [effort("none"), null, null, null, effort("high"), null]],
  ["deepinfra", "zai-org/GLM-5.2", [effort("none"), null, effort("low"), effort("medium"), effort("high"), null]],
  ["perplexity", "perplexity/glm-5.3", ["none", "minimal", "low", "medium", "high", "max"].map(effort)],
  ["lmstudio", "qwen3-8b", [null, null, null, null, null, null]],
  ["ollama", "qwen3:8b", [effort("none"), null, effort("low"), effort("medium"), effort("high"), effort("max")]],
  ["ollama", "gpt-oss:20b", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["llamacpp", "m", ["none", "minimal", "low", "medium", "high", "max"].map(effort)],
  ["koboldcpp", "m", [null, null, effort("low"), effort("medium"), effort("high"), null]],
  ["jan", "m", [null, null, null, null, null, null]],
  ["vllm", "m", [effort("none"), null, effort("low"), effort("medium"), effort("high"), null]],
  ["textgen", "m", [{ enable_thinking: false }, null, effort("low"), effort("medium"), effort("high"), null]],
  ["localai", "m", ["none", "minimal", "low", "medium", "high", "max"].map(effort)],
];

await test("every provider: the right field for each level it offers, nothing for the others or for Default", {}, async () => {
  const missing = Object.keys(PROVIDERS).filter((id) => !PROVIDERS[id].sttOnly && PROVIDERS[id].group !== "custom" && !EXPECTED.some(([e]) => e === id));
  assert.deepEqual(missing, []);
  const up = G.__up;
  G.__up = new Set(Object.values(PROVIDERS).filter((p) => p.group === "local").map((p) => new URL(p.url).port));
  process.env.MOCK_DELAY_MS = "0";
  try {
    for (const [id, model, levels] of EXPECTED) {
      assert.deepEqual(Object.keys(reasoningOf(id, model)).sort(), ALL.filter((_, i) => levels[i]).sort(), `${id} ${model}`);
      assert.deepEqual(await sentFor(id, model, null), { fields: {}, limit: 50, got: "default" });
      for (const [i, level] of ALL.entries()) {
        const set = levels[i];
        assert.deepEqual(await sentFor(id, model, level), { fields: set ?? {}, limit: set && level !== "off" ? 2050 : 50, got: set ? level : "default" }, `${id} ${model} ${level}`);
      }
    }
  } finally {
    G.__up = up;
  }
  assert.ok(!("reasoning" in JSON.parse(JSON.stringify(providerList(DEFAULTS).openai))), "the table stays on the server");
});

await test("OpenRouter: only the levels its list gives for that model", {}, async () => {
  const c: Config = { ...DEFAULTS, providerKeys: keys };
  const levels = (m: string, more = {}) => levelsOf({ ...c, ...more }, "openrouter", m);
  assert.deepEqual(levels("a/some"), []);
  G.__openrouter = [
    { id: "a/some", reasoning: { supported_efforts: ["high", "low", "none"], mandatory: false } },
    { id: "a/always", reasoning: { supported_efforts: ["xhigh", "high"], mandatory: true } },
    { id: "a/any", reasoning: { supported_efforts: null, mandatory: false } },
    { id: "a/switch", reasoning: { mandatory: false } },
    { id: "a/none" },
  ];
  await listModels(c, "openrouter", false);
  delete G.__openrouter;
  assert.deepEqual(levels("a/some"), ["off", "low", "high"]);
  assert.deepEqual(levels("a/always"), ["high", "max"]);
  assert.deepEqual(levels("a/any"), [...ALL]);
  assert.deepEqual(levels("a/switch"), ["off"]);
  assert.deepEqual(levels("a/none"), []);
  assert.deepEqual(levels("a/none", { reasoning: { "openrouter:a/none": "low" } }), ["low"], "what's going to be sent is shown");
});

await test("the setting is per model and validated; picking a level again forgets that it was rejected", {}, () => {
  let c = applyPatch(DEFAULTS, { reasoning: { "silk:a": "low", "silk:b": "off", "evil:x": "low", "silk:c": "ultra", "silk:d": 5, "silk:e": "__proto__" }, thinkingBudget: 1 });
  assert.deepEqual([c.reasoning, c.thinkingBudget, DEFAULTS.reasoning], [{ "silk:a": "low", "silk:b": "off" }, 1024, {}]);
  c = applyPatch({ ...c, noReasoning: { "silk:a": true, "silk:b": true } }, { reasoning: { "silk:a": "high" } });
  assert.deepEqual([c.reasoning, c.noReasoning], [{ "silk:a": "high", "silk:b": "off" }, { "silk:b": true }]);
  assert.deepEqual(applyPatch(c, { reasoning: { "silk:a": null } }).reasoning, { "silk:b": "off" });
  assert.deepEqual(applyPatch(c, { reasoning: null }), c);
});

process.stdout.write("\nreasoning: in use\n");

const onLow: Partial<Config> = { ...onSilk, reasoning: { [`silk:${SILK}`]: "low" }, thinkingBudget: 2000 };
const today = () => engine.live().mediaUsage[new Date().toLocaleDateString("sv")];

await test("the level and the reasoning tokens are in the log, the run, its export and the usage per day", onLow, async () => {
  runs.start("r", "", ME, cfg);
  const id = runs.live()!.id;
  G.__history.splice(0); // no pictures from before: their captions would count too
  process.env.MOCK_THINKING = "hm";
  const before = today()?.reasoningTokens ?? 0;
  await fire("bob", "yo");
  await until("sent", () => outs().length === 1);
  assert.ok(logged(`(${SILK}, reasoning: low)`) && logged(`${SILK} thought for 77 tokens (reasoning: low)`));
  assert.equal((await mock()).lastPrompt.max_tokens, 2300);
  assert.equal(today().reasoningTokens, before + 77);
  Object.assign(cfg, { reasoning: {} });
  delete process.env.MOCK_THINKING;
  await fire("bob", "yo");
  await until("sent", () => outs().length === 2);
  assert.deepEqual(readEvents(id).filter((e) => e.type === "message_out").map((e) => [e.reasoning, e.reasoningTokens]), [["low", 77], ["default", null]]);
  const rows = JSON.parse(readFileSync(join(exportRun(id, false), "events.json"), "utf8"));
  assert.deepEqual(rows.filter((r: any) => r.type === "message_out").map((r: any) => [r.reasoning, r.reasoningTokens]), [["low", 77], ["default", null]]);
});

await test("a model that rejects the setting: asked again without it, remembered for that model only", onLow, async (t) => {
  process.env.MOCK_NO_REASONING = "1";
  const before = (await mock()).requests.length;
  await fire("bob", "yo");
  await until("sent", () => outs().length === 1);
  const [first, second, ...more] = (await mock()).requests.slice(before).map((r) => r.body);
  assert.deepEqual([first.reasoning_effort, first.max_tokens, "reasoning_effort" in second, second.max_tokens, more.length], ["low", 2300, false, 300, 0]);
  assert.ok(logged("this model doesn't take a reasoning setting") && (await t.sent()).length === 1);
  assert.deepEqual(cfg.noReasoning, { [`silk:${SILK}`]: true });
  await fire("bob", "again");
  await until("sent", () => outs().length === 2);
  assert.equal((await mock()).requests.length, before + 3);
  assert.equal(logs.filter((l) => l.text.includes("doesn't take a reasoning")).length, 1);
});

await test("other errors aren't blamed on the setting", onLow, async () => {
  const real = globalThis.fetch;
  for (const [status, message, tries] of [[400, "context too long", 1], [429, "slow down, thinking models are busy", 1], [500, "reasoning server died", 1], [400, "bad reasoning_effort", 2]] as const) {
    let n = 0;
    globalThis.fetch = (async () => (n++, new Response(JSON.stringify({ error: { message } }), { status }))) as typeof fetch;
    try {
      await assert.rejects(engine.complete(cfg, { provider: "silk", model: SILK, maxTokens: 50, system: "s", user: "u" }), new RegExp(message));
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(n, tries, message);
  }
  assert.deepEqual(cfg.noReasoning, {}, "also not if it fails without the setting too");
});

await test("the thinking used up everything: clear log, no send, points to the budget", onLow, async (t) => {
  process.env.MOCK_BODY = "";
  process.env.MOCK_THINKING = "hm";
  await fire("bob", "yo");
  await until("said so", () => logged("model only thought, no answer"));
  assert.ok(logged("Raise “Thinking budget”"));
  assert.equal((await t.sent()).length, 0);
});

await test("hidden thinking counts too: no text at all, but reasoning tokens", onLow, async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: null } }], usage: { completion_tokens_details: { reasoning_tokens: 50 } } }))) as typeof fetch;
  try {
    const a = await engine.complete(cfg, { provider: "silk", model: SILK, maxTokens: 50, system: "s", user: "u" });
    assert.deepEqual([a.text, a.thinking, a.onlyThought, a.reasoningTokens], ["", "", true, 50]);
  } finally {
    globalThis.fetch = real;
  }
});

await test("Mistral's thinking chunks are no text", onLow, async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: [{ type: "thinking", thinking: [{ type: "text", text: "ZEBRA" }] }, { type: "reasoning", text: "ZEBRA" }, { type: "text", text: "yo" }] } }] }))) as typeof fetch;
  try {
    const a = await engine.complete(cfg, { provider: "silk", model: SILK, maxTokens: 50, system: "s", user: "u" });
    assert.ok(a.text === "yo" && a.thinking.includes(SECRET) && !a.onlyThought);
  } finally {
    globalThis.fetch = real;
  }
});

await test("waiting for the model counts as typing, for the first message only", { ...onLow, typingSim: true, splitMessages: false }, async () => {
  const gap = async (ms: string, body: string) => {
    process.env.MOCK_DELAY_MS = ms;
    process.env.MOCK_BODY = body;
    const n = outs().length;
    const t = Date.now();
    await fire("bob", "yo");
    await until("sent", () => outs().length > n);
    return Date.now() - t;
  };
  const fast = await gap("0", "x".repeat(20)); // 1200 + 20 * 45 = 2100 ms of typing
  assert.ok(fast >= 2000 && fast < 2800, `${fast}`);
  const half = await gap("1000", "x".repeat(20));
  assert.ok(half >= 2000 && half < 2800, `${half}`);
  const slow = await gap("2600", "x".repeat(20));
  assert.ok(slow >= 2500 && slow < 3200, `${slow}`);
});

process.exit();
