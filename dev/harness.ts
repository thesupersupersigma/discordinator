// Shared by the offline tests: runs the real Engine + DiscordClient against dev/mock.ts.
import "./mock.ts";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config, LogEntry } from "../shared/types.ts";

process.env.DMCP_DATA = mkdtempSync(join(tmpdir(), "dmcp-test-data-")); // before server/data.ts loads

export const { DEFAULTS } = await import("../server/config.ts");
export const { DiscordClient } = await import("../server/discord.ts");
export const { Engine } = await import("../server/bot.ts");
export const { RunLog } = await import("../server/runs.ts");

export const GENERAL = "700000000000000001";
export const MEMES = "700000000000000002";
export const DM = "600000000000000001";
const guild = { guildId: "900000000000000001", guildName: "Sigma Squad" };
const watched = [{ id: GENERAL, name: "general", ...guild }, { id: MEMES, name: "memes", ...guild }, { id: DM, name: "Bob", guildId: null, guildName: "" }];
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
console.log = () => {}; // the engine prints every log line

export let cfg: Config;
export let logs: LogEntry[] = [];
export let engine: InstanceType<typeof Engine>;
export let runs: InstanceType<typeof RunLog>;
export const client = new DiscordClient("good-token");
await client.login();
client.on("message", (m) => void engine.onMessage(m));
client.on("edit", (m) => engine.onEdit(m));
client.on("delete", (channelId, ids) => engine.onDelete(channelId, ids));
await new Promise<void>((r) => client.on("status", (s) => s === "ready" && r()));

export const mock = async () => (await (await fetch("http://127.0.0.1:7999/")).json()) as { sent: any[]; patched: any[]; summaries: any[]; removed: { id: string; channel_id: string }[]; typing: number[]; promptCount: number; lastPrompt: any; stt: any[]; captions: any[]; downloads: string[]; modelFetches: number; requests: { url: string; method: string; headers: Record<string, string>; redirect?: string; body: any }[] };
/** In-process, not over HTTP: a slow round trip let the mock model's 150 ms answer land between fires the test meant to arrive together.
 *  Then one event-loop turn, like a real gateway message, so the engine has taken it in before the next one. */
export async function fire(from: string, text: string, how = "mention=1") {
  const id: string = (globalThis as any).__fire(new URLSearchParams(`from=${from}&text=${encodeURIComponent(text)}&${how}`));
  await new Promise(setImmediate);
  return id;
}
export const edit = (id: string, text: string) => fetch(`http://127.0.0.1:7999/edit?id=${id}&text=${encodeURIComponent(text)}`);
export const say = async (text: string) => ((await (await fetch(`http://127.0.0.1:7999/say?text=${encodeURIComponent(text)}`)).json()) as { fired: string }).fired;
export const remove = (id: string) => fetch(`http://127.0.0.1:7999/delete?id=${id}`);
export const ref = (s: any) => s.message_reference?.message_id;
export const outs = () => logs.filter((l) => l.level === "out");
export const logged = (s: string) => logs.some((l) => l.text.includes(s));
export async function until(what: string, ok: () => boolean) {
  for (let i = 0; i < 500; i++, await sleep(10)) if (ok()) return;
  assert.fail(`timed out waiting for: ${what}\n${logs.map((l) => `${l.level} ${l.text}`).join("\n")}`);
}

/** Each test gets a fresh engine; sent() / prompts() count only what happened since it started. */
export async function test(name: string, patch: Partial<Config>, fn: (t: { sent: () => Promise<any[]>; prompts: () => Promise<number> }) => unknown) {
  cfg = { ...DEFAULTS, providerKeys: { anthropic: "k" }, sendMode: "auto", cooldownSec: 0, typingSim: false, stopMinors: false, humanTiming: false, watched, ...patch }; // stopMinors: most tests are about what happens while they are still answered. humanTiming: about what comes after the wait
  logs = [];
  process.env.MOCK_DELAY_MS = "150";
  for (const k of ["MOCK_BAD", "MOCK_BAD_FORMAT", "MOCK_TEXT", "MOCK_BODY", "MOCK_SEND_FAIL", "MOCK_PATCH_FAIL", "MOCK_429", "MOCK_STT", "MOCK_STT_FAIL", "MOCK_CAPTION", "MOCK_VISION_FAIL", "MOCK_NOTES", "MOCK_THINKING", "MOCK_NO_REASONING"]) delete process.env[k];
  runs = new RunLog((text) => assert.fail(text));
  engine = new Engine(() => cfg, () => client, (ev, d) => { if (ev === "log") logs.push(d as LogEntry); }, runs, (c) => { cfg = c; });
  engine.batchGapMs = () => 60;
  engine.partGapMs = () => 60;
  engine.editDelayMs = () => 300;
  engine.echo.gapMs = 60;
  engine.running = true;
  const before = await mock();
  try {
    await fn({ sent: async () => (await mock()).sent.slice(before.sent.length), prompts: async () => (await mock()).promptCount - before.promptCount });
    process.stdout.write(`  ok   ${name}\n`);
  } catch (e) {
    process.exitCode = 1;
    process.stdout.write(`  FAIL ${name}\n${(e as Error).stack}\n`);
  }
  engine.running = false;
  engine.echo.clear();
  if (runs.active) runs.stop();
}
