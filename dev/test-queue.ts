// Reply-queue and prompt tests, offline.
//   npm test        (stop "npm run mock" first, both use port 7999)
import assert from "node:assert/strict";
import type { Draft } from "../shared/types.ts";
import { cfg, client, DEFAULTS, engine, Engine, fire, GENERAL, logged, logs, mock, outs, ref, runs, sleep, test, until } from "./harness.ts";
const { applyPatch } = await import("../server/config.ts");
const { parseReplies } = await import("../server/bot.ts");

await test("everyone who pings during a generation gets their own reply, in one generation", {}, async (t) => {
  const a = await fire("bob", "yo what game");
  const b = await fire("alice", "whats ur fav food", "reply=1");
  const c = await fire("carl", "u there");
  await until("3 sends", () => outs().length === 3);
  const sent = await t.sent();
  assert.deepEqual(sent.map(ref), [a, b, c]);
  assert.ok(sent.every((s) => !/<\/?reply/.test(s.content)), "block tags must never reach Discord");
  assert.ok(sent.every((s) => s.allowed_mentions.parse.length === 0));
  assert.equal(await t.prompts(), 2);
  assert.ok(logged("queued (2 waiting)") && logged("answering Alice + Carl together"));
});

await test("cooldown is the gap between generations; a batch goes out back to back", { cooldownSec: 0.5 }, async (t) => {
  const a = await fire("bob", "one");
  const b = await fire("alice", "two");
  const c = await fire("carl", "three");
  await until("3 sends", () => outs().length === 3);
  assert.deepEqual((await t.sent()).map(ref), [a, b, c]);
  const at = outs().map((l) => l.t);
  assert.ok(at[1] - at[0] >= 490, `gap between generations: ${at[1] - at[0]}`);
  assert.ok(at[2] - at[1] >= 50 && at[2] - at[1] < 400, `gap inside the batch: ${at[2] - at[1]}`);
});

await test("direct triggers ignore reply chance, in both modes; other messages roll it", { replyChance: 0, trigger: "all" }, async (t) => {
  await fire("bob", "chatter", "");
  const a = await fire("bob", "pinged");
  await until("1 send", () => outs().length === 1);
  cfg.trigger = "mention";
  const b = await fire("alice", "replied", "reply=1");
  await until("2 sends", () => outs().length === 2);
  assert.deepEqual((await t.sent()).map(ref), [a, b]);
  assert.ok(logged("rolled the dice (0% chance)"));
});

await test("the default batch gap looks human", {}, async () => {
  const gaps = Array.from({ length: 200 }, () => new Engine(() => cfg, () => client, () => {}, runs, () => {}).batchGapMs());
  assert.ok(gaps.every((g) => g >= 1500 && g <= 4000));
});

await test("queue is capped at 5 and drops the oldest", {}, async (t) => {
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) ids.push(await fire("bob", `spam ${i}`));
  await until("6 sends", () => outs().length === 6);
  await sleep(300);
  assert.deepEqual((await t.sent()).map(ref), [ids[0], ...ids.slice(3)]);
  assert.equal(logs.filter((l) => l.text.includes("queue full")).length, 2);
});

await test("unparseable output falls back to one plain reply to the newest trigger", {}, async (t) => {
  process.env.MOCK_BAD_FORMAT = "1";
  await fire("bob", "one");
  await fire("alice", "two");
  const c = await fire("carl", "three");
  await until("2 sends", () => outs().length === 2);
  await sleep(250);
  const sent = await t.sent();
  assert.equal(sent.length, 2);
  assert.equal(ref(sent[1]), c);
});

await test("draft mode queues too, and drafts instead of sending", { sendMode: "draft" }, async (t) => {
  const a = await fire("bob", "one");
  const b = await fire("alice", "two");
  const c = await fire("carl", "three");
  await until("3 drafts", () => engine.drafts.size === 3);
  assert.deepEqual([...engine.drafts.values()].map((d: Draft) => d.replyTo), [a, b, c]);
  assert.equal((await t.sent()).length, 0);
});

await test("anything mode: direct triggers queue, other messages don't", { trigger: "all" }, async (t) => {
  const a = await fire("bob", "chatter", "");
  await fire("alice", "more chatter", "");
  const c = await fire("carl", "hey");
  await until("2 sends", () => outs().length === 2);
  await sleep(250);
  assert.deepEqual((await t.sent()).map(ref), [a, c]);
});

await test("anything mode: non-direct messages respect the cooldown", { trigger: "all", cooldownSec: 60 }, async (t) => {
  await fire("bob", "chatter", "");
  await until("1 send", () => outs().length === 1);
  await fire("alice", "more chatter", "");
  await until("cooldown log", () => logged("cooldown — skipping"));
  assert.equal((await t.sent()).length, 1);
});

await test("DMs are direct triggers", {}, async (t) => {
  await fire("bob", "one");
  const dm = { id: "9001", channel_id: GENERAL, author: { id: "222222222222222222", username: "bob", global_name: "Bob" }, content: "psst", type: 0 };
  await sleep(50);
  void engine.onMessage(dm);
  await until("2 sends", () => outs().length === 2);
  assert.equal(ref((await t.sent())[1]), "9001");
});

await test("⚡ skips the cooldown, with and without people waiting", { cooldownSec: 60 }, async (t) => {
  await fire("bob", "one");
  await until("1 send", () => outs().length === 1);
  await engine.replyNow(GENERAL);
  assert.equal(outs().length, 2);
  const b = await fire("alice", "two");
  await until("queued", () => logged("queued (1 waiting)"));
  await engine.replyNow(GENERAL);
  await until("3 sends", () => outs().length === 3);
  const sent = await t.sent();
  assert.equal(ref(sent[1]), undefined); // ⚡ on its own isn't a reply to anyone
  assert.equal(ref(sent[2]), b);
});

await test("stop drops the queue and anything not sent yet", { cooldownSec: 0.3 }, async (t) => {
  await fire("bob", "one");
  await until("1 send", () => outs().length === 1);
  await fire("alice", "two");
  await until("queued", () => logged("queued (1 waiting)"));
  engine.running = false;
  engine.running = true;
  await sleep(700);
  assert.equal((await t.sent()).length, 1);
  await fire("carl", "three");
  await sleep(50);
  engine.running = false; // mid-generation
  await sleep(400);
  assert.equal((await t.sent()).length, 1);
  cfg.typingSim = true;
  await fire("carl", "four");
  await sleep(400);
  engine.running = false; // mid-typing
  await sleep(2200);
  assert.equal((await t.sent()).length, 1);
});

await test("a draft that fails to send comes back with the owner's edits", { sendMode: "draft" }, async () => {
  await fire("bob", "one");
  await until("draft", () => engine.drafts.size === 1);
  process.env.MOCK_429 = "1";
  const [id] = engine.drafts.keys();
  await assert.rejects(engine.sendDraft(id, [{ text: "my own words", edit: null }]));
  assert.equal(engine.drafts.get(id)!.parts[0].text, "my own words");
});

await test("a blocked reply never leaves, even in the multi-reply path", {}, async (t) => {
  process.env.MOCK_BAD = "2";
  await fire("bob", "one");
  await fire("alice", "two");
  await fire("carl", "three");
  await sleep(1200);
  assert.equal((await t.sent()).length, 0);
  assert.equal(await t.prompts(), 4); // each generation retried once
});

await test("filter is per answer: the clean ones still go out", {}, async (t) => {
  await fire("bob", "one");
  await sleep(50);
  const b = await fire("alice", "two");
  const c = await fire("carl", "three");
  cfg.blockedWords = `to ${b}`; // the mock answers "mock reply #n to <id>"
  await until("2 sends", () => outs().length === 2);
  await sleep(200);
  assert.deepEqual((await t.sent()).map(ref).slice(1), [c]);
});

await test("per-model prompt wins over the default, only for its own model", { systemPrompts: { "anthropic:claude-haiku-5-5": "custom for {username}" } }, async () => {
  await fire("bob", "one");
  await until("1 send", () => outs().length === 1);
  assert.match((await mock()).lastPrompt.system, /^custom for Super/);
  cfg.model = "claude-opus-5-5";
  await fire("bob", "two");
  await until("2 sends", () => outs().length === 2);
  assert.match((await mock()).lastPrompt.system, /^You are Super, chatting/);
});

await test("systemPrompts patches merge, reset with null, and ignore junk", {}, async () => {
  let c = applyPatch(DEFAULTS, { systemPrompts: { "anthropic:a": "A", "silk:b": "B", junk: "x", __proto__: "x", "silk:c": 5 } });
  assert.deepEqual(c.systemPrompts, { "anthropic:a": "A", "silk:b": "B" });
  c = applyPatch(c, { systemPrompts: { "anthropic:a": null } });
  assert.deepEqual(c.systemPrompts, { "silk:b": "B" });
  assert.deepEqual(applyPatch(c, { systemPrompts: null }).systemPrompts, { "silk:b": "B" });
  assert.deepEqual(DEFAULTS.systemPrompts, {});
});

await test("parser: quotes, missing/truncated closers, unknown and duplicate ids, junk around blocks", {}, async () => {
  const p = (raw: string) => [...parseReplies(raw, ["10", "11"])];
  assert.deepEqual(p(`sure!\n<reply to="10">a</reply>\n<reply to='11'>b\nc</reply>`), [["10", "a"], ["11", "b\nc"]]);
  assert.deepEqual(p("```xml\n<reply to=10>a\n<reply to=11>i <3 u</rep"), [["10", "a"], ["11", "i <3 u"]]);
  assert.deepEqual(p('<reply to="10">a</reply><reply to="10">x</reply><reply to="99">y</reply>'), [["10", "a"]]);
  assert.deepEqual(p("just a message"), []);
});

process.exit();
