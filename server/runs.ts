// Measurement: named runs, logged as append-only JSONL under data/runs/<runId>/ (local only, gitignored).
//   run.json       name, notes, start/end, account, config snapshot (no secrets), salt for anonymized exports
//   events.jsonl   one event per line
//   prompts/       full text of every system prompt used, named by its hash
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config, Deleted, EventType, LiveRun, PublicConfig, RunInfo, RunSummary, SuspicionLevel, TimelineItem } from "../shared/types.ts";
import { publicConfig, SECRET_KEYS } from "./config.ts";
import { DATA, erase } from "./data.ts";
import { Recordings } from "./recordings.ts";

const DIR = join(DATA, "runs");

export interface RunFile extends RunInfo {
  account: { id: string; names: string[] };
  config: Omit<PublicConfig, "has" | "dontRemember">;
  salt: string;
}

export interface RunEvent {
  t: number;
  runId: string;
  channelId: string | null;
  type: EventType;
  [k: string]: any;
}

export const promptHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
export const effectivePrompt = (cfg: Config) => cfg.systemPrompts[`${cfg.provider}:${cfg.model}`] ?? cfg.systemPrompt;

export function runDir(id: string) {
  if (!/^run-\d+$/.test(id)) throw new Error("Bad run id"); // it comes from the browser and becomes a path
  return join(DIR, id);
}
export const readRun = (id: string) => JSON.parse(readFileSync(join(runDir(id), "run.json"), "utf8")) as RunFile;

export function readEvents(id: string): RunEvent[] {
  const file = join(runDir(id), "events.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return line ? [JSON.parse(line) as RunEvent] : [];
      } catch {
        return []; // half-written line from a crash
      }
    });
}

const LEVELS: SuspicionLevel[] = ["hint", "question", "accusation", "probe"];
const zero = () => Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<SuspicionLevel, number>;

/** Folds events into the numbers shown live and in the export. */
export class Tally {
  timeline: TimelineItem[] = [];
  private run: RunFile;
  private people = new Map<string, number>(); // user → messages aimed at the account
  private replies = 0;
  private multiPart = 0;
  private s: Omit<RunSummary, "lengthMs" | "people" | "repeatPeople" | "partsPerReply" | "multiPartShare">;

  constructor(run: RunFile) {
    this.run = run;
    this.s = { lurk: { chimeIns: 0, skips: 0, messagesOut: 0, reactions: 0 }, messagesIn: 0, messagesOut: 0, repliesToIt: 0, suspicion: zero(), firstMs: { hint: null, question: null, accusation: null, probe: null, pause: null }, suspicionByDay: {}, promptVersions: [] };
  }

  add(e: RunEvent) {
    const s = this.s;
    const first = (k: keyof RunSummary["firstMs"]) => (s.firstMs[k] ??= e.t - this.run.startedAt);
    if (e.type === "message_in") {
      s.messagesIn++;
      if (e.isDirect) this.people.set(e.authorId, (this.people.get(e.authorId) ?? 0) + 1);
      if (e.replyTo?.userId === this.run.account.id) s.repliesToIt++;
    } else if (e.type === "message_out") {
      s.messagesOut++;
      if ((e.partIndex ?? 1) === 1) this.replies++;
      if (e.partIndex === 2) this.multiPart++;
      if (e.trigger === "lurk") s.lurk.messagesOut++;
    } else if (e.type === "lurk") {
      if (e.kind === "lurk") s.lurk.chimeIns++;
      if (e.skipped) s.lurk.skips++;
    } else if (e.type === "reaction") {
      s.lurk.reactions++;
    } else if (e.type === "suspicion") {
      const level = e.level as SuspicionLevel;
      s.suspicion[level]++;
      first(level);
      (s.suspicionByDay[new Date(e.t).toLocaleDateString("sv")] ??= zero())[level]++; // sv = YYYY-MM-DD, local time
      this.timeline = [...this.timeline.slice(-199), { t: e.t, level, rule: e.rule, name: e.names?.[0] ?? "?" }];
    } else if (e.type === "pause" && e.reason === "pressing") first("pause");

    if (e.promptHash) {
      let v = s.promptVersions.find((p) => p.hash === e.promptHash);
      if (!v) s.promptVersions.push((v = { hash: e.promptHash, firstUsed: e.t, messages: 0 }));
      if (e.type === "message_out") v.messages++;
    }
  }

  summary(): RunSummary {
    const counts = [...this.people.values()];
    return { ...this.s, lengthMs: (this.run.endedAt ?? Date.now()) - this.run.startedAt, people: counts.length, repeatPeople: counts.filter((n) => n > 1).length, partsPerReply: this.replies ? this.s.messagesOut / this.replies : null, multiPartShare: this.replies ? this.multiPart / this.replies : null };
  }
}

export function tallyRun(run: RunFile) {
  const t = new Tally(run);
  for (const e of readEvents(run.id)) t.add(e);
  return t;
}

export function listRuns(): RunInfo[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .flatMap((id) => {
      try {
        const { name, notes, startedAt, endedAt } = readRun(id);
        return [{ id, name, notes, startedAt, endedAt }];
      } catch {
        return []; // not a run folder
      }
    })
    .sort((a, b) => b.startedAt - a.startedAt);
}

// config_change records plain values; secrets, prompts and free text are logged as just "changed".
const TEXT_KEYS = ["systemPrompt", "blockedWords", "minorBlockedWords", "suspicionKeywords"];
const KILL_KEYS = ["killAll", "stoppedChannels", "killedUsers", "dontRemember"]; // the first three log pause/resume events instead; who isn't remembered isn't kept in a run

export class RunLog {
  private run: RunFile | null = null;
  private tally: Tally | null = null;
  private onError: (text: string) => void;
  readonly rec: Recordings; // per-channel recordings get the same events, run or not

  constructor(onError: (text: string) => void) {
    this.onError = onError;
    this.rec = new Recordings(onError);
  }

  get active() {
    return !!this.run;
  }

  live(): LiveRun | null {
    if (!this.run || !this.tally) return null;
    const { id, name, notes, startedAt, endedAt } = this.run;
    return { id, name, notes, startedAt, endedAt, summary: this.tally.summary(), timeline: this.tally.timeline };
  }

  /** A run survives a restart (studies last days). Returns its name if one was still going. */
  resume(): string | null {
    const open = listRuns().find((r) => !r.endedAt);
    if (!open) return null;
    this.run = readRun(open.id);
    this.tally = tallyRun(this.run);
    const file = join(runDir(open.id), "events.jsonl");
    if (existsSync(file) && !readFileSync(file, "utf8").endsWith("\n")) appendFileSync(file, "\n"); // don't glue onto a half-written line
    return open.name;
  }

  start(name: string, notes: string, account: RunFile["account"], cfg: Config) {
    if (this.run) throw new Error(`"${this.run.name}" is still running, stop it first`);
    if (!name.trim()) throw new Error("Give the run a name");
    const startedAt = Date.now();
    const { has: _has, dontRemember: _who, ...config } = publicConfig(cfg);
    const id = `run-${new Date(startedAt).toISOString().replace(/\D/g, "")}`; // no name in it: ids end up in exports
    const run: RunFile = { id, name: name.trim().slice(0, 100), notes: notes.trim().slice(0, 5000), startedAt, endedAt: null, account, config, salt: randomBytes(16).toString("hex") };
    mkdirSync(join(runDir(id), "prompts"), { recursive: true });
    this.save(run);
    this.run = run;
    this.tally = new Tally(run);
    this.event("run_start", null, {}, effectivePrompt(cfg));
  }

  stop() {
    if (!this.run) throw new Error("No run is active");
    this.event("run_end", null, {});
    this.save({ ...this.run, endedAt: Date.now() });
    this.run = this.tally = null;
  }

  private save(run: RunFile) {
    writeFileSync(join(runDir(run.id), "run.json"), JSON.stringify(run, null, 2));
  }

  remove(id: string): Deleted {
    if (this.run?.id === id) throw new Error("That run is still going, stop it first");
    runDir(id); // checks the id
    return erase("runs", id);
  }

  /** No-op outside a run. With `prompt`, ties the event to that exact prompt text. */
  event(type: EventType, channelId: string | null, data: Record<string, unknown>, prompt?: string) {
    this.rec.event(type, channelId, data, prompt === undefined ? undefined : promptHash(prompt));
    if (!this.run || !this.tally) return;
    const e: RunEvent = { t: Date.now(), runId: this.run.id, channelId, type, ...data };
    try {
      if (prompt !== undefined) {
        e.promptHash = promptHash(prompt);
        const file = join(runDir(this.run.id), "prompts", `${e.promptHash}.txt`);
        if (!existsSync(file)) writeFileSync(file, prompt);
      }
      appendFileSync(join(runDir(this.run.id), "events.jsonl"), JSON.stringify(e) + "\n");
    } catch (err) {
      this.onError(`couldn't log a run event: ${(err as Error).message}`); // a full disk must not stop the bot
    }
    this.tally.add(e);
  }

  configChange(from: Config, to: Config) {
    this.rec.keep(to.watched);
    if (!this.run) return;
    const changes: Record<string, unknown> = {};
    for (const k of Object.keys(to) as (keyof Config)[]) {
      if (KILL_KEYS.includes(k) || JSON.stringify(from[k]) === JSON.stringify(to[k])) continue;
      const hidden = typeof to[k] === "object" || [...TEXT_KEYS, ...SECRET_KEYS].includes(k);
      changes[k] = k === "watched" ? { from: from.watched.map((w) => w.id), to: to.watched.map((w) => w.id) } : hidden ? "changed" : { from: from[k], to: to[k] };
    }
    if (Object.keys(changes).length) this.event("config_change", null, { changes }, effectivePrompt(to));
  }
}
