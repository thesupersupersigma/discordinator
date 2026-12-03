// Reply-queue and prompt tests, offline.
//   npm test        (stop "npm run mock" first, both use port 7999)
import assert from "node:assert/strict";
import type { Draft } from "../shared/types.ts";
import { cfg, client, DEFAULTS, engine, Engine, fire, GENERAL, logged, logs, mock, outs, ref, runs, say, sleep, test, until } from "./harness.ts";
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

process.stdout.write("\nhuman timing\n");
const msg = (text: string, more: object = {}) => ({ id: String(Math.random()).slice(2), channel_id: GENERAL, guild_id: "900000000000000001", author: { id: "222222222222222222", username: "bob" }, content: text, mentions: [], ...more }) as any;
const W = () => cfg.watched[0];

await test("human timing: notice delay within its range, shorter when it was just around, shortest for a ping; reading time by length; capped", { humanTiming: true }, async () => {
  const sample = (m: any) => Array.from({ length: 300 }, () => engine.humanDelay(W(), [m]));
  const within = (xs: number[], lo: number, hi: number) => xs.every((x) => x >= lo && x <= hi) && Math.max(...xs) - Math.min(...xs) > (hi - lo) / 3;
  assert.ok(within(sample(msg("hi")).map((d) => d.notice), 30_000, 300_000), "idle");
  assert.ok(within(sample(msg("hi", { mentions: [{ id: "111111111111111111" }] })).map((d) => d.notice), 1000, 10_000), "a ping");
  assert.ok(within(sample(msg("hi", { guild_id: undefined })).map((d) => d.notice), 1000, 10_000), "a DM");
  await say("back");
  await sleep(100);
  assert.ok(within(sample(msg("hi")).map((d) => d.notice), 2000, 20_000), "just around");
  assert.equal(Math.round(engine.humanDelay(W(), [msg("x".repeat(1250))]).read), 60_000, "250 wpm");
  cfg.maxWaitSec = 10;
  const capped = engine.humanDelay(W(), [msg("x".repeat(5000))]);
  assert.ok(capped.capped && capped.wait <= 10_000);
});

await test("human timing: idle, it also reads what it missed since it last spoke", { humanTiming: true }, async () => {
  await fire("carl", "x".repeat(1250), "");
  await sleep(100);
  assert.ok(engine.humanDelay(W(), [msg("hi")]).read >= 60_000);
});

await test("human timing: waits, then answers; ⚡ answers now; logged with the reply", { humanTiming: true, noticeActive: [4, 4] }, async (t) => {
  const id = (runs.start("r", "", { id: "111111111111111111", names: ["Super"] }, cfg), runs.live()!.id);
  await fire("bob", "yo");
  await sleep(500);
  assert.equal((await t.sent()).length, 0);
  assert.ok(logged("human timing: a ping, noticed after 2 s"));
  await engine.replyNow(GENERAL);
  await until("answered", () => outs().length === 1);
  const out = (await import("../server/runs.ts")).readEvents(id).find((e) => e.type === "message_out")!;
  assert.deepEqual([out.noticeMs, out.readMs < 1000], [2000, true]);
  runs.stop();
});

await test("human timing: kill switches and pauses cancel the wait at once", { humanTiming: true, noticeActive: [20, 20] }, async (t) => {
  await fire("bob", "yo");
  await sleep(200);
  engine.killAll(true);
  await until("stopped", () => logged("stopped — not answering"));
  engine.killAll(false);
  await fire("alice", "hey");
  await sleep(200);
  engine.killChannel(GENERAL);
  await sleep(100);
  assert.equal(logs.filter((l) => l.text.includes("stopped — not answering")).length, 2);
  engine.resumeChannel(GENERAL);
  await sleep(300);
  assert.equal((await t.sent()).length, 0);
});

process.stdout.write("\nschedule\n");
const { around, DEFAULT_GRID } = await import("../server/schedule.ts");
const ALL = Array(7).fill("1".repeat(24));
const NONE = Array(7).fill("0".repeat(24));
const MON_EVENING = ["0".repeat(17) + "1".repeat(7), ...Array(6).fill("0".repeat(24))];
const utc = (s: string) => Date.parse(`${s}Z`);

await test("schedule: hours in a timezone, edges, daily jitter and days off", {}, () => {
  const base = { scheduleGrid: MON_EVENING, scheduleJitterMin: 0, dayOffChance: 0 };
  assert.deepEqual(["2026-11-30T16:50", "2026-11-30T17:05", "2026-11-30T18:00", "2026-11-30T23:50", "2026-12-01T00:10"].map((t) => around(base, "UTC", utc(t))), ["off", "edge", "on", "edge", "off"]);
  assert.equal(around(base, "America/Chicago", utc("2026-11-30T18:00")), "off", "noon in Chicago");
  assert.equal(around(base, "America/Chicago", utc("2026-11-30T23:30")), "on");
  assert.equal(around({ ...base, scheduleGrid: ALL }, null), "on");
  assert.equal(around({ ...base, scheduleGrid: NONE }, null), "off");
  // ±60 min: the start moves from day to day, within bounds, and stays put within a day
  const starts = Array.from({ length: 40 }, (_, w) => {
    const monday = utc("2026-11-30T15:30") + w * 7 * 86_400_000;
    for (let m = 0; m <= 210; m += 5) if (around({ ...base, scheduleJitterMin: 60 }, "UTC", monday + m * 60_000) !== "off") return m;
    return -1;
  });
  assert.ok(starts.every((m) => m >= 30 && m <= 150), `${starts}`);
  assert.ok(new Set(starts).size > 5, "it isn't the same every day");
  const days = (chance: number) => Array.from({ length: 300 }, (_, d) => around({ scheduleGrid: ALL, scheduleJitterMin: 0, dayOffChance: chance }, "UTC", utc("2026-01-01T12:00") + d * 86_400_000)).filter((x) => x === "off").length;
  assert.deepEqual([days(0), days(100)], [0, 300]);
  assert.ok(days(30) > 60 && days(30) < 120, `${days(30)}`);
  assert.equal(DEFAULT_GRID.length, 7);
});

await test("schedule: away, nothing is answered; a ping waits and is answered when back, told how long ago", { schedule: true, scheduleGrid: NONE, trigger: "all" }, async (t) => {
  runs.start("r", "", { id: "111111111111111111", names: ["Super"] }, cfg);
  const id = runs.live()!.id;
  await fire("carl", "chatter", "");
  const ping = await fire("bob", "u there?");
  await sleep(300);
  assert.equal((await t.sent()).length, 0);
  assert.ok(logged("away (schedule): not answering") && logged("Bob's message waits until it's back"));
  engine.scheduleTick();
  cfg.scheduleGrid = ALL;
  engine.scheduleTick();
  await until("answered when back", () => outs().length === 1);
  assert.deepEqual((await t.sent()).map(ref), [ping]);
  assert.match(JSON.stringify((await mock()).lastPrompt), /It was sent 1 min ago, while you were away/);
  const states = (await import("../server/runs.ts")).readEvents(id).filter((e) => e.type === "schedule" && e.channelId === GENERAL).map((e) => e.state);
  assert.deepEqual(states, ["away_kept", "away", "online", "late"]);
  runs.stop();
});

await test("schedule: pings too old when it's back are dropped; ⚡ ignores the schedule", { schedule: true, scheduleGrid: NONE, awayMaxAgeMin: 0 }, async (t) => {
  await fire("bob", "u there?");
  await sleep(50);
  cfg.scheduleGrid = ALL;
  engine.scheduleTick();
  await sleep(300);
  assert.equal((await t.sent()).length, 0);
  assert.ok(logged("back: dropped, too old,"));
  cfg.scheduleGrid = NONE;
  await engine.replyNow(GENERAL);
  await until("⚡ answered", () => outs().length === 1);
});

await test("presence: never touched while the toggle is off; follows the schedule when on, once per change", { schedule: true, scheduleGrid: ALL }, async () => {
  const G = globalThis as any;
  G.__presence = [];
  engine.scheduleTick();
  cfg.scheduleGrid = NONE;
  engine.scheduleTick();
  assert.deepEqual(G.__presence, []);
  cfg.presence = true;
  engine.scheduleTick();
  engine.scheduleTick();
  cfg.scheduleGrid = ALL;
  engine.scheduleTick();
  await sleep(50);
  assert.deepEqual(G.__presence, ["invisible", "online"]);
  cfg.presence = false;
  cfg.scheduleGrid = NONE;
  engine.scheduleTick();
  cfg.schedule = false;
  cfg.presence = true;
  engine.scheduleTick();
  await sleep(50);
  assert.deepEqual(G.__presence, ["invisible", "online"], "off, or no schedule to follow: untouched");
});

process.stdout.write("\nlurker mode + reactions\n");
const { takeReactions } = await import("../server/bot.ts");
const ME_ACC = { id: "111111111111111111", names: ["Super"] };
const reacted = async () => (await mock()).reactions;

await test("reaction markers: parsed with or without an id, half markers never reach Discord", {}, () => {
  assert.deepEqual(takeReactions(`lol <react to="123456">😂</react>`), { text: "lol", reacts: [{ id: "123456", emoji: "😂" }] });
  assert.deepEqual(takeReactions(`<react>🔥</react> ok`, true), { text: `<react>🔥</react> ok`, reacts: [] });
  assert.deepEqual(takeReactions(`<react to="ID">🔥</react>ok`), { text: "ok", reacts: [{ id: null, emoji: "🔥" }] });
  assert.deepEqual(takeReactions(`nice <react to="9">`), { text: "nice", reacts: [] });
});

await test("reactions: on the message answered, only plain emoji or this server's own, filter applies, logged", { reactions: true, blockedWords: "badword" }, async (t) => {
  runs.start("r", "", ME_ACC, cfg);
  await fire("carl", "<:pepe:123456789012345678> <:badword:123456789012345679>", "");
  const before = (await reacted()).length;
  process.env.MOCK_TEXT = "nice <react>😂</react><react>:pepe:</react><react>:kekw:</react><react>:badword:</react><react>hello</react>";
  const id = await fire("bob", "look at this");
  await until("answered", () => outs().length === 1);
  await sleep(100);
  assert.deepEqual((await t.sent()).map((m) => m.content), ["nice"]);
  assert.deepEqual((await reacted()).slice(before), [`/channels/${GENERAL}/messages/${id}/reactions/😂/@me`, `/channels/${GENERAL}/messages/${id}/reactions/pepe:123456789012345678/@me`]);
  assert.ok(logged("“:kekw:” isn't a plain emoji or one seen in this server") && logged("it has a blocked word"));
  assert.ok((await mock()).lastPrompt.system.includes(":pepe:"), "it's told which of the server's own it may use");
  assert.equal(runs.live()!.summary.lurk.reactions, 2);
  runs.stop();
});

await test("reactions: a marker inside the model's thinking is ignored; off, nothing is reacted", { reactions: true }, async () => {
  const before = (await reacted()).length;
  process.env.MOCK_TEXT = "<think>maybe <react>😂</react></think>ok";
  await fire("bob", "hey");
  await until("answered", () => outs().length === 1);
  cfg.reactions = false;
  process.env.MOCK_TEXT = "ok <react>😂</react>";
  await fire("bob", "hey");
  await until("answered", () => outs().length === 2);
  await sleep(100);
  assert.equal((await reacted()).length, before);
});

const LURK = { lurk: [GENERAL], lurkChance: 100, lurkMinMessages: 3, lurkEveryMin: 30 } as const;
await test("lurker: chimes in only when the conversation is busy (N messages, 2+ people), told it's uninvited, tagged in runs, once per X min", LURK, async (t) => {
  runs.start("r", "", ME_ACC, cfg);
  const id = runs.live()!.id;
  await fire("bob", "one", "");
  await fire("bob", "two", "");
  await fire("bob", "three", "");
  await sleep(200);
  assert.equal((await t.sent()).length, 0, "one person isn't a conversation");
  await fire("alice", "four", "");
  await until("chimed in", () => outs().length === 1);
  assert.ok(logged("lurking: chiming in on Alice's message"));
  assert.ok((await mock()).lastPrompt.system.includes("joining this conversation uninvited"));
  await fire("bob", "five", "");
  await sleep(300);
  assert.equal((await t.sent()).length, 1, "not again within 30 min");
  const evs = (await import("../server/runs.ts")).readEvents(id);
  assert.equal(evs.find((e) => e.type === "message_out")!.trigger, "lurk");
  assert.deepEqual(runs.live()!.summary.lurk, { chimeIns: 1, skips: 0, messagesOut: 1, reactions: 0 });
  runs.stop();
});

await test("lurker: never while away, in Anything/Manual mode or unticked channels; a SKIP is counted", { ...LURK, lurkEveryMin: 0 }, async (t) => {
  runs.start("r", "", ME_ACC, cfg);
  cfg.schedule = true;
  cfg.scheduleGrid = Array(7).fill("0".repeat(24));
  for (const x of ["a", "b", "c", "d"]) await fire(x === "b" ? "alice" : "bob", x, "");
  cfg.schedule = false;
  cfg.lurk = [];
  await fire("alice", "e", "");
  cfg.lurk = [GENERAL];
  cfg.trigger = "manual";
  await fire("alice", "f", "");
  await sleep(300);
  assert.equal((await t.sent()).length, 0);
  cfg.trigger = "mention";
  process.env.MOCK_TEXT = "SKIP";
  await fire("alice", "g", "");
  await until("asked", () => logs.some((l) => l.text.includes("model chose to stay quiet")));
  await sleep(100);
  assert.deepEqual(runs.live()!.summary.lurk, { chimeIns: 1, skips: 1, messagesOut: 0, reactions: 0 });
  runs.stop();
});

await test("lurker: sometimes only reacts, no message, tagged react", { ...LURK, lurkChance: 0, lurkReactChance: 100, reactions: true }, async (t) => {
  runs.start("r", "", ME_ACC, cfg);
  const id = runs.live()!.id;
  process.env.MOCK_TEXT = "haha yes <react>👍</react>";
  await fire("bob", "a", "");
  await fire("alice", "b", "");
  const m = await fire("bob", "c", "");
  await until("reacted", () => logged("you reacted 👍 to Bob's message"));
  await sleep(200);
  assert.equal((await t.sent()).length, 0);
  assert.ok((await reacted()).at(-1)!.includes(`/messages/${m}/reactions/👍/`));
  const ev = (await import("../server/runs.ts")).readEvents(id).find((e) => e.type === "reaction")!;
  assert.equal(ev.trigger, "react");
  runs.stop();
});

process.exit();
