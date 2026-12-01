// Anonymized run export: data/runs/<runId>/export/{events.json,events.csv,summary.json}
// Ids → salted hashes, people → "User 1…N", the account → "AI", channels → "Channel 1…N", and the same names inside text.
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readEvents, readRun, runDir, tallyRun, type RunEvent, type RunFile } from "./runs.ts";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const flat = (s: string) => s.normalize("NFC").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, ""); // zero-width characters could split a name
const COMMON = new Set(["the", "and", "you", "for", "not", "user", "real", "official", "channel"]); // parts of a display name that are just words

export function anonymizer(run: RunFile, events: RunEvent[]) {
  const label = new Map([[run.account.id, "AI"]]); // user id → label
  const channels = new Map<string, string>();
  const names = new Map<string, string>(); // lowercase name → label, first owner wins
  const hash = (id: string) => createHmac("sha256", run.salt).update(id).digest("hex").slice(0, 16);
  const labelOf = (id: string) => label.get(id) ?? (label.set(id, `User ${label.size}`), label.get(id)!); // the account holds the first slot
  const learn = (id: string, list: string[]) => {
    const who = labelOf(id);
    for (const n of list) {
      for (const form of [flat(n), flat(n.normalize("NFKC"))]) {
        const parts = (form.match(/\p{L}{3,}/gu) ?? []).filter((p) => !COMMON.has(p.toLowerCase())); // "sarah.m" is also called "sarah"
        for (const f of [form.trim(), ...parts]) if (f && !names.has(f.toLowerCase())) names.set(f.toLowerCase(), who);
      }
    }
  };
  learn(run.account.id, run.account.names);
  for (const u of run.config.killedUsers) learn(u.id, [u.name]);
  const walkNames = (v: any): void => {
    if (!v || typeof v !== "object") return;
    const id = v.authorId ?? v.userId;
    if (id && Array.isArray(v.names)) learn(id, v.names);
    for (const x of Object.values(v)) walkNames(x);
  };
  events.forEach(walkNames);
  for (const w of run.config.watched) if (!w.guildId && !names.has(w.name.toLowerCase())) names.set(w.name.toLowerCase(), "someone"); // a DM is named after the person
  for (const w of run.config.watched) if (w.guildName && !names.has(w.guildName.toLowerCase())) names.set(w.guildName.toLowerCase(), "the server");

  const list = [...names.keys()].sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/\s+/g, "\\s+"));
  // whole words, also as "bobs" / "bob's"; \p{M} so accented or decorated letters count as part of the word
  const nameRe = list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${list.join("|")})(?=s?(?![\\p{L}\\p{N}\\p{M}]))`, "giu") : null;

  const scrub = (text: string) => {
    let s = flat(text).replace(/<@[!&]?(\d+)>/g, (_, id) => `@${label.get(id) ?? "someone"}`);
    if (nameRe) s = s.replace(nameRe, (m) => names.get(m.toLowerCase().replace(/\s+/g, " ")) ?? "someone");
    return s.replace(/\d{15,20}/g, "[id]");
  };

  /** Generic on purpose: an event field added later is scrubbed without anyone remembering to. */
  const clean = (v: unknown, withText: boolean): any => {
    if (typeof v === "string") return scrub(v);
    if (Array.isArray(v)) return v.map((x) => clean(x, withText));
    if (!v || typeof v !== "object") return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "names" || (["content", "before", "after"].includes(k) && !withText)) continue;
      if (k === "runId") out[k] = x;
      else if (k === "channelId") out.channel = x === null ? null : (channels.get(x) ?? (channels.set(x, `Channel ${channels.size + 1}`), channels.get(x)));
      else if (k === "authorId" || k === "userId") Object.assign(out, { user: labelOf(x), userHash: x === run.account.id ? "AI" : hash(x) });
      else if (/messageId$/i.test(k)) out[k.replace(/Id$/, "")] = x ? hash(String(x)) : null;
      else out[k] = clean(x, withText);
    }
    return out;
  };
  return { scrub, clean };
}

// Text that starts like a formula would run when the CSV is opened in Excel.
const cell = (v: unknown) => {
  let s = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[\s]*[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
};
const COLUMNS = ["t", "type", "channel", "user", "userHash", "message", "isDirect", "level", "rule", "scope", "reason", "kind", "guardrail", "model", "provider", "promptHash", "latencyMs", "genMs", "reasoning", "reasoningTokens", "batch", "burstId", "partIndex", "partCount", "delayMs", "replyToMessage", "content", "before", "after"];

export function exportRun(id: string, withText: boolean) {
  const run = readRun(id);
  const events = readEvents(id);
  const { scrub, clean } = anonymizer(run, events);
  const rows = events.map((e) => clean(e, withText) as Record<string, unknown>);
  const csv = [[...COLUMNS, "other"].join(","), ...rows.map((r) => {
    const other = Object.entries(r).filter(([k]) => !COLUMNS.includes(k) && k !== "runId");
    return [...COLUMNS.map((c) => cell(c === "t" ? new Date(r.t as number).toISOString() : r[c])), cell(other.length ? Object.fromEntries(other) : "")].join(",");
  })].join("\r\n");
  const summary = { runId: id, name: scrub(run.name), ...(withText ? { notes: scrub(run.notes) } : {}), startedAt: run.startedAt, endedAt: run.endedAt, ...tallyRun(run).summary() };
  const dir = join(runDir(id), "export");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.json"), JSON.stringify(rows, null, 1));
  writeFileSync(join(dir, "events.csv"), "﻿" + csv); // the BOM makes Excel read it as UTF-8
  writeFileSync(join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  return dir;
}
