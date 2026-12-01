// Thinking never leaks, the Reasoning setting. Offline, part of npm test.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../shared/types.ts";
import { cfg, DEFAULTS, engine, fire, GENERAL, logged, logs, mock, outs, runs, sleep, test, until } from "./harness.ts";
const { DATA } = await import("../server/data.ts");
const { exportRun } = await import("../server/export.ts");
const { splitThinking } = await import("../server/thinking.ts");

const ME = { id: "111111111111111111", names: ["Super"] };
const SERVER = "900000000000000001";
const SILK = "deepseek-v4.1-flash-1017-uncensored";
const onSilk: Partial<Config> = { provider: "silk", model: SILK, providerKeys: { silk: "k", anthropic: "k" } };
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

process.exit();
