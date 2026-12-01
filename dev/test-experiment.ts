// Experiment runs: logging, suspicion, kill switches, detectors, export. Offline, part of npm test.
import assert from "node:assert/strict";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cfg, DEFAULTS, engine, fire, GENERAL, logged, outs, RunLog, runs, sleep, test, until } from "./harness.ts";
const { listRuns, promptHash, readEvents, readRun, runDir, tallyRun } = await import("../server/runs.ts");

const ME = { id: "111111111111111111", names: ["Super", "thesupersupersigma"] };
const start = (name = "test run") => {
  runs.start(name, "some notes", ME, cfg);
  return runs.live()!.id;
};
const only = (id: string, type: string) => readEvents(id).filter((e) => e.type === type);

process.stdout.write("\nruns\n");

await test("a run logs messages in and out, tied to the exact prompt", { anthropicKey: "sk-SECRET", discordToken: "tok-SECRET" }, async () => {
  const id = start();
  assert.throws(() => start("another"), /still running/);
  const trigger = await fire("bob", "yo", "mention=1&nick=bobbers");
  await fire("alice", "just chatting", "");
  await until("1 send", () => outs().length === 1);
  const [a, b] = only(id, "message_in");
  assert.deepEqual([a.authorId, a.names, a.content, a.isDirect, a.channelId, a.runId], ["222222222222222222", ["Bob", "bob", "bobbers"], "@Super yo", true, GENERAL, id]);
  assert.deepEqual([b.isDirect, b.replyTo], [false, null]);
  const [out] = only(id, "message_out");
  assert.equal(out.promptHash, promptHash(DEFAULTS.systemPrompt));
  assert.deepEqual([out.model, out.provider, out.batch, out.replyToMessageId], ["claude-haiku-5-5", "anthropic", 1, trigger]);
  assert.ok(out.genMs >= 140 && out.latencyMs >= out.genMs && out.latencyMs < 2000);
  assert.equal(readFileSync(join(runDir(id), "prompts", `${out.promptHash}.txt`), "utf8"), DEFAULTS.systemPrompt);
  runs.stop();
  assert.ok(listRuns().find((r) => r.id === id)!.endedAt);
  const files = readdirSync(runDir(id), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  assert.ok(files.length >= 3 && files.every((f) => !/SECRET/.test(readFileSync(join(f.parentPath, f.name), "utf8"))), "secrets never reach the run folder");
});

await test("nothing is logged outside a run", {}, async () => {
  const before = listRuns().length;
  await fire("bob", "yo");
  await until("1 send", () => outs().length === 1);
  assert.equal(listRuns().length, before);
});

await test("config changes are logged without secrets, prompts or free text", {}, () => {
  const id = start();
  runs.configChange(cfg, { ...cfg, anthropicKey: "sk-SECRET", cooldownSec: 5, systemPrompts: { "anthropic:claude-haiku-5-5": "PROMPT" }, blockedWords: "WORD" });
  runs.configChange(cfg, cfg); // no change, no event
  const events = only(id, "config_change");
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].changes, { anthropicKey: "changed", cooldownSec: { from: 0, to: 5 }, systemPrompts: "changed", blockedWords: "changed" });
  assert.equal(events[0].promptHash, promptHash("PROMPT"));
});

await test("a run survives a restart and a half-written line", {}, () => {
  const id = start();
  appendFileSync(join(runDir(id), "events.jsonl"), '{"t":1,"type":"mess');
  const again = new RunLog(assert.fail);
  assert.equal(again.resume(), "test run");
  again.event("message_in", GENERAL, { authorId: "1", isDirect: true });
  assert.deepEqual(readEvents(id).map((e) => e.type), ["run_start", "message_in"]);
  assert.equal(again.live()!.summary.messagesIn, 1);
});

await test("summary: people, repeat people, replies, first times", {}, () => {
  const id = start();
  const run = readRun(id);
  const ev = (type: any, data: object) => runs.event(type, GENERAL, data as any);
  ev("message_in", { authorId: "1", isDirect: true });
  ev("message_in", { authorId: "1", isDirect: true, replyTo: { userId: ME.id } });
  ev("message_in", { authorId: "2", isDirect: true });
  ev("message_in", { authorId: "3", isDirect: false, replyTo: { userId: "2" } });
  ev("suspicion", { level: "question", rule: "x", authorId: "1", names: ["Bob"] });
  ev("pause", { reason: "kill" });
  const s = tallyRun(run).summary();
  assert.deepEqual([s.messagesIn, s.people, s.repeatPeople, s.repliesToIt, s.suspicion.question], [4, 2, 1, 1, 1]);
  assert.ok(s.firstMs.question !== null && s.firstMs.hint === null && s.firstMs.pause === null, "the owner's kill switch isn't a pressing pause");
  assert.equal(Object.values(s.suspicionByDay)[0].question, 1);
  ev("pause", { reason: "pressing" });
  assert.ok(runs.live()!.summary.firstMs.pause !== null);
});

await test("run ids from the browser can't leave the runs folder", {}, () => {
  for (const id of ["..", "../config", "run-1/../..", "", "run-a"]) assert.throws(() => runDir(id), /Bad run id/);
});

process.exit();
