// Per-channel recordings: the two-channel scenario from Task 10, against the mock. Offline, part of npm test.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cfg, client, engine, fire, GENERAL, MEMES, outs, runs, sleep, test, until } from "./harness.ts";
const { RunLog } = await import("../server/runs.ts");
const { DATA } = await import("../server/data.ts");
const { readIndex, rebuildIndex } = await import("../server/recordings.ts");

const DIR = join(DATA, "recordings");
client.on("status", (s) => runs.rec.connection(s === "ready" || s === "resumed")); // what server.ts does
const lines = (id: string) => readFileSync(join(DIR, id, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const meta = (id: string) => JSON.parse(readFileSync(join(DIR, id, "recording.json"), "utf8"));
const say = async (text: string, channel = "general") => ((await (await fetch(`http://127.0.0.1:7999/say?text=${encodeURIComponent(text)}&channel=${channel}`)).json()) as { fired: string }).fired;
const drop = () => fetch("http://127.0.0.1:7999/drop");
const gw = (state: string) => new Promise<void>((r, no) => {
  client.on("status", (s) => s === state && r());
  setTimeout(() => no(new Error(`gateway never got to "${state}"`)), 15_000);
});

await test("two channels: start A, start B, pause A, drop, resume, unwatch B, restart while A records", { trigger: "mention" }, async () => {
  runs.rec.connection(true); // the harness connected before this RunLog existed
  const [a, b] = [cfg.watched[0], cfg.watched[1]];
  const recA = runs.rec.start(a).id;
  assert.throws(() => runs.rec.start(a), /Already recording/);
  const recB = runs.rec.start(b).id;
  assert.notEqual(recA, recB);
  assert.deepEqual(engine.live().recording.sort(), [GENERAL, MEMES].sort());

  const replyOld = await fire("bob", "replying to something old", "reply=1"); // points at "yo", from before the click
  await until("AI answers in A", () => outs().length >= 1);
  const inB = await fire("alice", "hey whats up", "mention=1&channel=memes");
  await until("AI answers in B", () => outs().length >= 2);
  const typed = await say("typed by hand");
  const bot = await fire("carl", "are you a bot", "mention=1");
  await until("AI answers carl", () => outs().length >= 4); // the hand-typed one is an "out" line too
  await fetch(`http://127.0.0.1:7999/edit?id=${bot}&text=nvm`);

  cfg.sendMode = "draft"; // a draft the owner edits, sent after the model setting changed
  const usedModel = cfg.model;
  await fire("bob", "write me something", "mention=1");
  await until("draft", () => engine.drafts.size === 1);
  cfg.model = "some-other-model";
  await engine.sendDraft([...engine.drafts.keys()][0], [{ text: "edited by the owner", edit: null }]);
  cfg.sendMode = "auto";
  runs.event("message_out", GENERAL, { messageId: "999", content: "no origin known" }); // synthetic: no evidence of who wrote it

  engine.killChannel(GENERAL); // pause A: it keeps recording
  const whilePaused = await fire("alice", "anyone?", "mention=1");

  const down = gw("reconnecting");
  await drop();
  await down;
  runs.rec.connection(false); // repeated disconnect notice: still one gap
  const missed = await fire("bob", "said while it was down");
  const back = gw("resumed");
  await back;
  await sleep(100); // replay
  engine.onMessage({ id: missed, channel_id: GENERAL, guild_id: "900000000000000001", author: { id: "222222222222222222", username: "bob" }, content: "said while it was down", type: 0, timestamp: new Date().toISOString() } as any); // delivered twice

  const next = { ...cfg, watched: cfg.watched.filter((w) => w.id !== MEMES) }; // unwatch B, the way server.ts's setCfg does it
  runs.configChange(cfg, next);
  Object.assign(cfg, next);
  assert.deepEqual(engine.live().recording, [GENERAL]);
  const lastA = Math.max(...lines(recA).map((r) => r.receivedAt ?? r.t));
  await sleep(50);

  const restarted = new RunLog(() => {}); // restart: A was still recording
  assert.equal(restarted.rec.recover(), 1);
  assert.deepEqual(restarted.rec.channels(), [], "recording stays off after a restart");

  // two folders, right boundaries
  const mine = readdirSync(DIR).filter((f) => f === recA || f === recB);
  assert.equal(mine.length, 2);
  const [mA, mB] = [meta(recA), meta(recB)];
  assert.equal(mA.version, 1);
  assert.equal(mA.stopReason, "interrupted");
  assert.equal(mA.endedAt, lastA, "closed at its last known activity");
  assert.equal(mB.stopReason, "unwatched");
  assert.ok(mB.endedAt >= mB.startedAt && mB.startedAt >= mA.startedAt);

  // no cross-channel rows
  const A = lines(recA);
  const B = lines(recB);
  const ids = (rs: any[]) => rs.filter((r) => r.type.startsWith("message_") && r.type !== "message_delete").map((r) => r.messageId);
  assert.ok(ids(B).includes(inB) && !ids(A).includes(inB));
  assert.ok(!ids(B).some((id) => [replyOld, typed, bot, whilePaused, missed].includes(id)));
  assert.equal(A[0].type, "recording_start");
  assert.equal(A.at(-1).type, "recording_end");
  assert.deepEqual(A.map((r) => r.n), A.map((_, i) => i + 1), "numbered in order");

  // authorship
  const msg = (pred: (r: any) => boolean) => A.filter((r) => ["message_in", "message_out", "message_out_manual"].includes(r.type) && pred(r));
  assert.equal(msg((r) => r.messageId === typed)[0].by, "hand_typed");
  assert.equal(msg((r) => r.messageId === replyOld)[0].by, "them");
  assert.equal(msg((r) => r.messageId === replyOld)[0].replyBeforeStart, true, "the reply points at a message from before the click; nothing fetched");
  assert.ok(msg((r) => r.by === "model").length >= 2, JSON.stringify(msg(() => true).map((r) => [r.type, r.messageId, r.by, r.model, r.content])));
  const edited = msg((r) => r.by === "operator_edited");
  assert.equal(edited.length, 1);
  assert.equal(edited[0].model, usedModel, "the model that generated it, not the setting at send time");
  assert.equal(msg((r) => r.messageId === "999")[0].by, "unknown");

  // flags keep the text they fired on, edits link by id
  const flag = A.find((r) => r.type === "suspicion" && r.messageId === bot);
  assert.equal(flag.flaggedContent, "@Super are you a bot"); // as stored, the ping shown as a name
  assert.ok(A.some((r) => r.type === "message_in_edit" && r.messageId === bot && r.content === "nvm"));
  assert.ok(A.some((r) => r.type === "pause" && r.scope === "channel"));
  assert.ok(msg((r) => r.messageId === whilePaused).length === 1, "still recording while paused");

  // coverage: one gap, the replayed message once, recovered, with its own time, not in the rate
  assert.equal(mA.gaps.length, 1);
  const rec = msg((r) => r.messageId === missed);
  assert.equal(rec.length, 1, "each message once");
  assert.equal(rec[0].recovered, true);
  assert.ok(rec[0].t < rec[0].receivedAt && rec[0].t >= mA.gaps[0].from);
  const c = mA.coverage;
  assert.equal(c.recoveredMessages, 1);
  assert.equal(c.liveMessages, msg((r) => !r.recovered).length);
  assert.equal(c.observedMs, mA.endedAt - mA.startedAt - (mA.gaps[0].to - mA.gaps[0].from));
  assert.equal(c.observed.length, 2);
  assert.ok(Math.abs(c.messagesPerHour - c.liveMessages / (c.observedMs / 3_600_000)) < 1e-6);
  assert.equal(meta(recB).gaps.length, 1);

  // the index: both, and it comes back after a broken write
  writeFileSync(join(DIR, "index.json"), '[{"id": "rec-');
  rebuildIndex();
  const idx = readIndex().filter((r) => r.id === recA || r.id === recB);
  assert.equal(idx.length, 2);
  assert.equal(idx[0].channelAlias, "Sigma Squad › #general");
  assert.equal(idx[0].durationMs, mA.endedAt - mA.startedAt);
  assert.ok(idx[1].folder.endsWith(recB));
});

await test("zero observed time, repeated starts, server channels only, closed on shutdown", {}, async () => {
  runs.rec.connection(false);
  const one = runs.rec.start(cfg.watched[1]).id;
  runs.rec.stop(MEMES);
  const two = runs.rec.start(cfg.watched[1]).id;
  assert.notEqual(one, two);
  assert.equal(meta(one).coverage.observedMs, 0);
  assert.equal(meta(one).coverage.messagesPerHour, null);
  assert.throws(() => runs.rec.start(cfg.watched[2]), /server channels/);
  assert.throws(() => runs.rec.stop(GENERAL), /Not recording/);
  await engine.shutDown();
  assert.equal(meta(two).stopReason, "shutdown");
  assert.deepEqual(runs.rec.channels(), []);
});

process.exit();
