// Debug echo, the account's own messages, deleting. Offline, part of npm test.
import assert from "node:assert/strict";
import type { Config } from "../shared/types.ts";
import { cfg, engine, fire, GENERAL, logged, MEMES, mock, outs, runs, sleep, test, until } from "./harness.ts";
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

process.exit();
