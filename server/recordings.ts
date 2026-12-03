// Per-channel study recordings, started and stopped by hand in the channel list (local only, gitignored):
//   data/recordings/<recId>/recording.json   versioned metadata: channel, start/end, stop reason, gaps, coverage
//   data/recordings/<recId>/events.jsonl     one typed record per line, fed by the same events as runs (RunLog.event)
//   data/recordings/index.json               derived from the folders, rebuilt on every start/stop and at boot
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EventType, WatchedChannel } from "../shared/types.ts";
import { DATA } from "./data.ts";

const DIR = join(DATA, "recordings");
const VERSION = 1;
const SKEW_MS = 5000; // a message stamped this much before the click is history, not part of the recording

type Gap = { from: number; to: number | null };
export interface RecordingFile {
  version: number;
  id: string;
  channelId: string;
  guildId: string;
  alias: string;
  startedAt: number;
  endedAt: number | null;
  stopReason: "operator" | "unwatched" | "interrupted" | "shutdown" | null;
  gaps: Gap[]; // times the gateway was down while recording
  coverage: Coverage | null; // filled in when it ends
}
interface Coverage {
  observedMs: number;
  observed: { from: number; to: number }[];
  liveMessages: number; // seen as they happened; the only ones a rate is counted from
  recoveredMessages: number; // created during a gap, delivered after it (gateway resume)
  messagesPerHour: number | null; // null when nothing was observed
}
interface Open {
  meta: RecordingFile;
  seq: number;
  ids: Set<string>; // messages recorded, each once
  text: Map<string, string>; // message → its latest (already sanitized) text, for flags
}

const MESSAGES: EventType[] = ["message_in", "message_out", "message_out_manual"];
const LINKED: EventType[] = ["message_in_edit", "message_edit", "message_delete", "suspicion", "guardrail", "reaction"]; // point at a message by its id

export const recDir = (id: string) => {
  if (!/^rec-\d+-[0-9a-f]{6}$/.test(id)) throw new Error("Bad recording id"); // becomes a path
  return join(DIR, id);
};
const writeAtomic = (file: string, data: unknown) => {
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  renameSync(`${file}.tmp`, file); // a crash leaves the old file or the new one, never half of one
};
const readLines = (id: string) => {
  const file = join(recDir(id), "events.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((l) => {
    try {
      return l ? [JSON.parse(l) as Record<string, any>] : [];
    } catch {
      return []; // half-written line from a crash
    }
  });
};

export function coverage(meta: RecordingFile, records: Record<string, any>[]): Coverage {
  const end = meta.endedAt ?? Date.now();
  const observed: Coverage["observed"] = [];
  let from = meta.startedAt;
  for (const g of meta.gaps) {
    if (g.from > from) observed.push({ from, to: Math.min(g.from, end) });
    from = Math.max(from, g.to ?? end);
  }
  if (end > from) observed.push({ from, to: end });
  const observedMs = observed.reduce((n, o) => n + o.to - o.from, 0);
  const msgs = records.filter((r) => MESSAGES.includes(r.type));
  const liveMessages = msgs.filter((r) => !r.recovered).length;
  return { observedMs, observed, liveMessages, recoveredMessages: msgs.length - liveMessages, messagesPerHour: observedMs > 0 ? liveMessages / (observedMs / 3_600_000) : null };
}

export function readIndex() {
  return existsSync(join(DIR, "index.json")) ? (JSON.parse(readFileSync(join(DIR, "index.json"), "utf8")) as ReturnType<typeof rebuildIndex>) : [];
}

/** The index is only ever derived from the folders, so an interrupted write is fixed by the next one. */
export function rebuildIndex() {
  const list = (existsSync(DIR) ? readdirSync(DIR) : []).flatMap((id) => {
    try {
      const m = JSON.parse(readFileSync(join(recDir(id), "recording.json"), "utf8")) as RecordingFile;
      return [{ id, channelAlias: m.alias, startedAt: m.startedAt, endedAt: m.endedAt, durationMs: m.endedAt && m.endedAt - m.startedAt, folder: recDir(id) }];
    } catch {
      return []; // not a recording folder
    }
  }).sort((a, b) => a.startedAt - b.startedAt);
  if (existsSync(DIR)) writeAtomic(join(DIR, "index.json"), list);
  return list;
}

export class Recordings {
  private open = new Map<string, Open>(); // channel → its recording
  private up = false; // gateway connected
  private onError: (text: string) => void;

  constructor(onError: (text: string) => void) {
    this.onError = onError;
  }

  channels() {
    return [...this.open.keys()];
  }

  /** At boot: what was still recording when the app went away ends at its last known activity. Recording stays off. */
  recover() {
    if (!existsSync(DIR)) return 0;
    let n = 0;
    for (const id of readdirSync(DIR)) {
      try {
        const meta = JSON.parse(readFileSync(join(recDir(id), "recording.json"), "utf8")) as RecordingFile;
        if (meta.endedAt) continue;
        const records = readLines(id);
        const last = Math.max(meta.startedAt, ...records.map((r) => r.receivedAt ?? r.t ?? 0));
        const file = join(recDir(id), "events.jsonl");
        if (existsSync(file) && !readFileSync(file, "utf8").endsWith("\n")) appendFileSync(file, "\n"); // don't glue onto a half-written line
        const o: Open = { meta, seq: Math.max(0, ...records.map((r) => r.n ?? 0)), ids: new Set(), text: new Map() };
        this.finish(o, "interrupted", last, records);
        n++;
      } catch {} // not a recording folder
    }
    rebuildIndex();
    return n;
  }

  start(w: WatchedChannel) {
    if (!w.guildId) throw new Error("Only server channels can be recorded");
    if (this.open.has(w.id)) throw new Error("Already recording there");
    const startedAt = Date.now();
    const id = `rec-${new Date(startedAt).toISOString().replace(/\D/g, "")}-${randomBytes(3).toString("hex")}`;
    const meta: RecordingFile = { version: VERSION, id, channelId: w.id, guildId: w.guildId, alias: `${w.guildName} › #${w.name}`, startedAt, endedAt: null, stopReason: null, gaps: this.up ? [] : [{ from: startedAt, to: null }], coverage: null };
    mkdirSync(recDir(id), { recursive: true });
    writeAtomic(join(recDir(id), "recording.json"), meta);
    const o: Open = { meta, seq: 0, ids: new Set(), text: new Map() };
    this.open.set(w.id, o);
    this.write(o, { t: startedAt, type: "recording_start", connected: this.up });
    rebuildIndex();
    return meta;
  }

  stop(channelId: string, reason: RecordingFile["stopReason"] = "operator") {
    const o = this.open.get(channelId);
    if (!o) throw new Error("Not recording there");
    this.finish(o, reason, Date.now());
    rebuildIndex();
  }

  closeAll(reason: RecordingFile["stopReason"]) {
    for (const o of this.open.values()) this.finish(o, reason, Date.now());
    if (this.open.size) rebuildIndex();
    this.open.clear();
  }

  /** Unwatching a channel ends its recording. */
  keep(watched: WatchedChannel[]) {
    for (const id of this.open.keys()) if (!watched.some((w) => w.id === id)) this.stop(id, "unwatched");
  }

  /** Gateway up or down. The same state twice (repeated disconnect notices) changes nothing. */
  connection(up: boolean) {
    if (up === this.up) return;
    this.up = up;
    const t = Date.now();
    for (const o of this.open.values()) {
      if (up) {
        const g = o.meta.gaps.at(-1);
        if (g && g.to === null) g.to = t;
      } else o.meta.gaps.push({ from: t, to: null });
      this.save(o);
      this.write(o, { t, type: "connection", state: up ? "up" : "down" });
    }
  }

  /** Called with every run-style event, whether or not a run is going. */
  event(type: EventType, channelId: string | null, data: Record<string, any>, promptHash?: string) {
    const targets = channelId ? [this.open.get(channelId)].filter((o) => !!o) : type === "pause" || type === "resume" ? [...this.open.values()] : []; // kill switch / kill list apply everywhere
    for (const o of targets) {
      const r: Record<string, any> = { t: Date.now(), type, ...data, ...(promptHash && { promptHash }) };
      const id: string | undefined = r.messageId;
      if (MESSAGES.includes(type)) {
        if (id && o.ids.has(id)) continue; // each message once
        if (type === "message_in" && r.createdAt) {
          if (r.createdAt < o.meta.startedAt - SKEW_MS) continue; // no history backfill
          if (o.meta.gaps.some((g) => r.createdAt >= g.from && r.createdAt < (g.to ?? Infinity))) Object.assign(r, { recovered: true, receivedAt: r.t, t: r.createdAt });
        }
        r.by = type === "message_in" ? "them" : type === "message_out_manual" ? "hand_typed" : !r.model ? "unknown" : r.operatorEdited ? "operator_edited" : "model";
        const ref = r.replyTo?.messageId ?? r.replyToMessageId;
        if (ref && !o.ids.has(ref)) r.replyBeforeStart = true; // only the id is kept: nothing from before the click is fetched
        if (id) o.ids.add(id);
      } else if (id && LINKED.includes(type) && !o.ids.has(id)) r.beforeStart = true; // a message from before the click
      if (id && (type === "suspicion" || type === "guardrail")) r.flaggedContent = o.text.get(id) ?? null; // as it read when flagged
      if (id && typeof (r.content ?? r.after) === "string") o.text.set(id, r.content ?? r.after);
      this.write(o, r);
    }
  }

  private finish(o: Open, reason: RecordingFile["stopReason"], at: number, records?: Record<string, any>[]) {
    const g = o.meta.gaps.at(-1);
    if (g && g.to === null) g.to = at;
    this.write(o, { t: at, type: "recording_end", reason });
    Object.assign(o.meta, { endedAt: at, stopReason: reason });
    o.meta.coverage = coverage(o.meta, records ?? readLines(o.meta.id));
    this.save(o);
    this.open.delete(o.meta.channelId);
  }

  private save(o: Open) {
    try {
      writeAtomic(join(recDir(o.meta.id), "recording.json"), o.meta);
    } catch (err) {
      this.onError(`couldn't save a recording: ${(err as Error).message}`);
    }
  }

  private write(o: Open, r: Record<string, any>) {
    try {
      appendFileSync(join(recDir(o.meta.id), "events.jsonl"), JSON.stringify({ n: ++o.seq, ...r }) + "\n");
    } catch (err) {
      this.onError(`couldn't write a recording event: ${(err as Error).message}`); // a full disk must not stop the bot
    }
  }
}
