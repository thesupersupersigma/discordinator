// Debug echo, the account's own messages, deleting. Offline, part of npm test.
import assert from "node:assert/strict";
import type { Config } from "../shared/types.ts";
import { cfg, engine, fire, GENERAL, logged, logs, MEMES, mock, outs, remove, runs, say, sleep, test, until } from "./harness.ts";
const { applyPatch, publicConfig } = await import("../server/config.ts");
const { readEvents, runDir } = await import("../server/runs.ts");
const { exportRun } = await import("../server/export.ts");
const { readFileSync } = await import("node:fs");
const { join } = await import("node:path");

const ME = { id: "111111111111111111", names: ["Super", "thesupersupersigma"] };
const LOUNGE = "700000000000000003";
const start = () => (runs.start("test run", "", ME, cfg), runs.live()!.id);
const only = (id: string, type: string) => readEvents(id).filter((e) => e.type === type);
const isEcho = (s: any) => s.content.startsWith("-# [debug] ");
const toLounge: Partial<Config> = { providerKeys: { anthropic: "sk-test" }, debugEcho: "channel", debugChannel: { id: LOUNGE, name: "Lounge", guildId: "900000000000000001", guildName: "Sigma Squad" } };
type T = { sent: () => Promise<any[]> };
const echoed = async (t: T) => (await t.sent()).filter(isEcho);
const lines = async (t: T) => (await echoed(t)).flatMap((s) => s.content.split("\n") as string[]);

process.stdout.write("\ndebug echo\n");

await test("off by default: nothing is posted", {}, async (t) => {
  engine.log("error", "boom");
  await sleep(200);
  assert.deepEqual([cfg.debugEcho, await echoed(t)], ["off", []]);
});

await test("to the picked channel: batched into one message, clearly debug, no pings", toLounge, async (t) => {
  engine.log("info", "cooldown — skipping (3s left)");
  engine.log("warn", "■ the AI won't answer Clara anymore");
  await sleep(150);
  const [m, ...more] = await echoed(t);
  assert.deepEqual([m.channel_id, m.content, m.allowed_mentions.parse, more.length], [LOUNGE, "-# [debug] info cooldown — skipping (3s left)\n-# [debug] warn ■ the AI won't answer Clara anymore", [], 0]);
});

await test("the address of a model server on another PC isn't posted", { ...toLounge, providerUrls: { custom: "http://192.168.1.5:1234/v1" } }, async (t) => {
  engine.log("error", "Custom isn't running at 192.168.1.5:1234. Hm");
  await sleep(150);
  assert.deepEqual(await lines(t), ["-# [debug] error Custom isn't running at •••. Hm"]);
});

await test("rate limit and 2000 characters: the rest follows in later messages, at most one per gap", toLounge, async (t) => {
  assert.equal(new (engine.echo.constructor as any)().gapMs, 5000, "5 s outside of tests");
  engine.echo.gapMs = 200;
  for (let i = 0; i < 30; i++) engine.log("info", `line ${i} ${"x".repeat(200)}\nnot a new line`);
  await sleep(1300);
  const all = await echoed(t);
  assert.ok(all.length >= 3 && all.length <= 5, `${all.length} messages`);
  assert.ok(all.every((m) => m.content.length <= 2000));
  for (let i = 1; i < all.length; i++) assert.ok(all[i].at - all[i - 1].at >= 190);
  const list = await lines(t);
  assert.equal(list.length, 30);
  list.forEach((l, i) => assert.ok(l.startsWith(`-# [debug] info line ${i} `)));
});

await test("level filter", toLounge, async (t) => {
  for (const [level, expect] of [["error", 1], ["warn", 2], ["info", 3], ["all", 6]] as const) {
    Object.assign(cfg, { debugLevel: level });
    const before = (await lines(t)).length;
    for (const l of ["error", "warn", "info", "in", "out", "ai"] as const) engine.log(l, "x");
    await sleep(150);
    assert.equal((await lines(t)).length - before, expect, level);
  }
});

await test("no keys, prompt text or slurs get out", { ...toLounge, discordToken: "tok-SECRET", providerKeys: { anthropic: "sk-SECRET" }, systemPrompts: { "silk:x": "you love talking about frogs all day long" }, blockedWords: "zorp" }, async (t) => {
  engine.log("error", "failed with sk-SECRET and tok-SECRET");
  engine.log("info", "draft: You love talking about frogs all day");
  engine.log("info", "said zorp and " + "n" + "igga");
  await sleep(150);
  const [a, b, c] = await lines(t);
  assert.equal(a, "-# [debug] error failed with ••• and •••");
  assert.match(b, /hidden/);
  assert.ok(!/zorp|igga/.test(c));
});

await test("under-18 and crisis: only that a guardrail fired, no names, at any level", { ...toLounge, debugLevel: "all", sendMode: "draft" }, async (t) => {
  process.env.MOCK_TEXT = "14 is crazy";
  await fire("carl", "im 14", "mention=1");
  await until("drafted", () => engine.drafts.size === 1);
  await fire("carl", "i want to kill myself", "");
  await sleep(200);
  const list = await lines(t);
  assert.ok(list.includes("-# [debug] warn a guardrail fired") && list.includes("-# [debug] in a guardrail fired"));
  assert.ok(!list.some((l) => /carl says|carl:|14|under|kill/i.test(l)), list.join("\n"));
  assert.ok(logged("says they're under 18"), "the panel still shows it");
});

await test("same channel: posted where it happened, lines without a channel nowhere, and not while killed", { debugEcho: "same", debugLevel: "info" }, async (t) => {
  engine.log("info", "about nothing in particular");
  await fire("bob", "yo", "mention=1&channel=memes");
  await until("answered", () => outs().length === 1);
  engine.killChannel(GENERAL);
  await sleep(250);
  const where = new Set((await echoed(t)).map((s) => s.channel_id));
  assert.ok(where.has(GENERAL) && [...where].every((c) => c === GENERAL || c === MEMES));
  assert.ok(!(await lines(t)).some((l) => l.includes("nothing in particular")));
  const before = (await echoed(t)).length;
  engine.killAll(true);
  await fire("bob", "yo", "mention=1&channel=memes");
  await sleep(200);
  assert.equal((await echoed(t)).length, before);
});

await test("own debug messages are ignored everywhere: triggers, context, runs, exports, suspicion", { ...toLounge, debugChannel: { id: GENERAL, name: "general", guildId: null, guildName: "" }, trigger: "all", contextMessages: 2 }, async (t) => {
  const id = start();
  for (let i = 0; i < 4; i++) {
    engine.log("info", `are you a bot ${i}`);
    await sleep(100);
  }
  assert.ok((await echoed(t)).length >= 3);
  assert.equal((await t.sent()).filter((s) => !isEcho(s)).length, 0, "not a trigger");
  await fire("alice", "sounds like ai to me", ""); // right after a debug line: not aimed at the account
  await until("answered", () => outs().length === 1);
  const prompt = JSON.stringify((await mock()).lastPrompt);
  assert.ok(!prompt.includes("[debug]") && prompt.includes("sounds like ai"));
  assert.deepEqual(only(id, "suspicion"), []);
  assert.ok(!logged("you: -#"));
  engine.log("info", "the newest message is a debug line");
  await sleep(150);
  // a reply to a debug line (Discord pings its author by itself) isn't a reply to the account
  cfg.trigger = "mention";
  await fire("bob", "what is this", "reply=1");
  await sleep(300);
  assert.equal(outs().length, 1);
  const last = only(id, "message_in").at(-1)!;
  assert.deepEqual([last.isDirect, last.replyTo, last.mentions], [false, null, []]);
  await fire("bob", "hey", "mention=1");
  await until("a real ping still works", () => outs().length === 2);
  runs.stop();
  exportRun(id, true);
  const all = readFileSync(join(runDir(id), "events.jsonl"), "utf8") + ["events.json", "events.csv", "summary.json"].map((f) => readFileSync(join(runDir(id), "export", f), "utf8")).join();
  assert.ok(!all.includes("[debug]"));
  assert.equal(readEvents(id).filter((e) => e.type.startsWith("message_out")).length, 2);
});

await test("a failing echo is logged once per try and never echoes itself", { ...toLounge, debugChannel: { id: "123", name: "gone", guildId: null, guildName: "" } }, async () => {
  engine.log("info", "x");
  await until("logged", () => logged("couldn't echo"));
  await sleep(300);
  engine.echo.clear();
  assert.ok(!logged("couldn't echo to Discord: couldn't"));
});

await test("the panel warns when it would post into a watched channel during a run", { debugEcho: "same" }, () => {
  const risk = (patch: Partial<Config>) => (Object.assign(cfg, patch), engine.live().echoRisk);
  assert.equal(risk({}), false, "no run");
  start();
  assert.equal(risk({}), true);
  assert.equal(risk({ debugEcho: "off" }), false);
  assert.equal(risk(toLounge), false, "a channel nobody in the run reads");
  assert.equal(risk({ debugChannel: { ...toLounge.debugChannel!, id: MEMES } }), true);
});

await test("settings are validated", {}, () => {
  const next = applyPatch(cfg, { debugEcho: "everywhere", debugLevel: "loud" });
  assert.deepEqual([next.debugEcho, next.debugLevel], ["off", "info"]);
  assert.throws(() => applyPatch(cfg, { debugChannel: { id: "../1" } }), /Bad channel/);
  assert.deepEqual(applyPatch(cfg, toLounge).debugChannel, toLounge.debugChannel);
  assert.equal(applyPatch({ ...cfg, ...toLounge }, { debugChannel: null }).debugChannel, null);
  assert.ok(publicConfig(cfg));
});

process.stdout.write("\nown messages and deleting\n");

const removed = async () => (await mock()).removed.map((r) => r.id);
const own = () => outs().map((l) => l.msg!);

await test("AI-sent and hand-typed messages are told apart, in the log and in the run", {}, async () => {
  const id = start();
  await fire("bob", "yo");
  await until("answered", () => outs().length === 1);
  const mine = await say("actually nvm");
  await sleep(150);
  assert.deepEqual(own().map((m) => m.by), ["ai", "you"]);
  assert.equal(own()[1].id, mine);
  assert.deepEqual([only(id, "message_out").length, only(id, "message_out_manual").map((e) => [e.messageId, e.content])], [1, [[mine, "actually nvm"]]]);
  assert.equal(runs.live()!.summary.messagesOut, 1, "hand-typed ones aren't the AI's");
  exportRun(id, false);
  assert.ok(!readFileSync(join(runDir(id), "export", "events.json"), "utf8").includes("nvm"), "exports without text leave it out");
});

await test("hand-typed messages never trigger a reply and are logged while the owner has taken over", { trigger: "all" }, async (t) => {
  const id = start();
  engine.killChannel(GENERAL);
  await say("i got this");
  await sleep(250);
  assert.deepEqual([(await t.sent()).length, only(id, "message_out_manual").length], [0, 1]);
});

await test("an age the owner repeats by hand isn't stored", {}, async () => {
  const id = start();
  await fire("bob", "im 13", "");
  await say("wait youre 13??");
  assert.equal(only(id, "message_out_manual")[0].content, "wait youre #??");
});

await test("bursts share a tint, the next one gets the other", {}, async () => {
  process.env.MOCK_BODY = "a\n|||\nb";
  await fire("bob", "yo");
  await until("burst", () => outs().length === 2);
  await fire("bob", "yo");
  await until("burst", () => outs().length === 4);
  const [a, b, c, d] = own();
  assert.ok(a.burst && a.burst === b.burst && c.burst === d.burst && a.burst !== c.burst);
  assert.ok(a.tint === b.tint && c.tint === d.tint && a.tint !== c.tint);
});

await test("delete button: AI and manual messages, with a DELETE call and an event; nobody else's", {}, async () => {
  const id = start();
  const bobs = await fire("bob", "yo");
  await until("answered", () => outs().length === 1);
  const mine = await say("hi");
  const ai = own()[0].id;
  assert.equal(await engine.deleteMessage(ai, false), 1);
  assert.equal(await engine.deleteMessage(mine, true), 1);
  assert.ok((await removed()).includes(ai) && (await removed()).includes(mine));
  assert.deepEqual(only(id, "message_delete").map((e) => [e.messageId, e.by, e.deletedBy]), [[ai, "ai", "owner"], [mine, "you", "owner"]], "once each, also with the gateway telling it again");
  await assert.rejects(engine.deleteMessage(bobs, false), /isn't a message this account sent/);
  await assert.rejects(engine.deleteMessage("99999", false), /isn't a message this account sent/);
});

await test("a delete Discord refuses isn't shown as deleted; one that's already gone is fine", {}, async () => {
  const mine = await say("hi");
  const f = globalThis.fetch;
  globalThis.fetch = (async (u: any, i: any) => (i?.method === "DELETE" ? new Response('{"message":"nope"}', { status: 403 }) : f(u, i))) as typeof fetch;
  await assert.rejects(engine.deleteMessage(mine, false), /nope/).finally(() => (globalThis.fetch = f));
  assert.ok(!logged("deleted one of your"));
  globalThis.fetch = (async (u: any, i: any) => (i?.method === "DELETE" ? new Response('{"message":"Unknown Message"}', { status: 404 }) : f(u, i))) as typeof fetch;
  await engine.deleteMessage(mine, false).finally(() => (globalThis.fetch = f));
  assert.ok(logged("deleted one of your"));
});

await test("deleting a message cancels its pending edit", {}, async () => {
  process.env.MOCK_BODY = "teh\n<edit>the</edit>";
  const before = (await mock()).patched.length;
  await fire("bob", "yo");
  await until("sent", () => outs().length === 1);
  await engine.deleteMessage(own()[0].id, false);
  await until("cancelled", () => logged("edit cancelled: part 1/1 was deleted"));
  assert.equal((await mock()).patched.length, before);
});

await test("delete whole burst: also halfway through, the rest is never sent", {}, async (t) => {
  engine.partGapMs = () => 400;
  process.env.MOCK_BODY = "a\n|||\nb\n|||\nc";
  await fire("bob", "yo");
  await until("2 parts", () => outs().length === 2);
  assert.equal(await engine.deleteMessage(own()[0].id, true), 2);
  await sleep(700);
  assert.deepEqual([(await t.sent()).length, logs.filter((l) => l.level === "error")], [2, []]);
  process.env.MOCK_BODY = "fine";
  await fire("bob", "still there?");
  await until("works again", () => outs().length === 3);
});

await test("delete whole burst: a draft's unsent rest doesn't come back", { sendMode: "draft" }, async (t) => {
  engine.partGapMs = () => 400;
  process.env.MOCK_BODY = "a\n|||\nb";
  await fire("bob", "yo");
  await until("drafted", () => engine.drafts.size === 1);
  const sending = engine.sendDraft([...engine.drafts.keys()][0]);
  await until("1 part", () => outs().length === 1);
  await engine.deleteMessage(own()[0].id, true);
  await sending;
  assert.deepEqual([(await t.sent()).length, engine.drafts.size], [1, 0]);
});

await test("MESSAGE_DELETE by anyone: out of the queue and the context, logged, one event", { cooldownSec: 0.4 }, async (t) => {
  const id = start();
  await fire("bob", "yo");
  await until("answered", () => outs().length === 1);
  const gone = await fire("alice", "delete me PLEASE");
  await fire("carl", "keep me");
  await remove(gone);
  await until("answered", () => outs().length === 2);
  const prompt = JSON.stringify((await mock()).lastPrompt);
  assert.ok(prompt.includes("keep me") && !prompt.includes("PLEASE"));
  assert.deepEqual(only(id, "message_delete").map((e) => [e.messageId, e.deletedBy, e.names[0]]), [[gone, "unknown", "Alice"]]);
  assert.ok(logged("a message from Alice was deleted"));
  await remove(own()[0].id); // a moderator, or the owner in the Discord app
  assert.deepEqual(only(id, "message_delete").at(-1)!.by, "ai");
  await remove("1"); // one nobody has seen
  assert.equal(only(id, "message_delete").length, 2);
  assert.equal((await t.sent()).length, 2);
});

await test("a moderator deleting several at once", {}, async () => {
  const a = await fire("bob", "one", "");
  const b = await fire("bob", "two", "");
  await remove(`&ids=${a},${b}`);
  assert.equal(logs.filter((l) => l.text.includes("a message from Bob was deleted")).length, 2);
});

await test("a crisis message that's deleted still holds the reply", {}, async (t) => {
  await engine.replyNow(GENERAL); // the account spoke last
  const m = await fire("bob", "i want to kill myself", "");
  await remove(m);
  await fire("bob", "hey", "mention=1");
  await until("held", () => engine.drafts.size === 1);
  assert.deepEqual([[...engine.drafts.values()][0].held, (await t.sent()).length], [true, 1]);
  await say("hey, you ok?");
  await fire("bob", "yeah thanks", "mention=1");
  await until("normal again once the account has spoken", () => outs().length === 3);
});

process.exit();
