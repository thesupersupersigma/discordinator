// Persona sheets: who the account is, written by the owner in data/personas/<name>.md. One is picked per server.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config, Deleted, Persona, WatchedChannel } from "../shared/types.ts";
import { DATA, erase } from "./data.ts";
import { minorSignal } from "./detectors.ts";

const DIR = join(DATA, "personas");
const NAME = /^[\w][\w -]{0,39}$/;
const MAX = 4000;

/** Which persona a channel gets: per server, all DMs share "dm". */
export const personaKey = (w: WatchedChannel) => w.guildId ?? "dm";

const field = (text: string, name: string) => text.match(new RegExp(`^\\s*${name}[^:\\n]*:(.*)$`, "im"))?.[1].trim() ?? "";
const filled = (v: string) => (/^\(.*\)$/.test(v) ? "" : v); // "(18+ or leave empty)" is the template's hint

/** Why a persona or a fact about the account would make it a minor, or null. An adult-run account never presents as one. */
export function minorPersona(text: string): string | null {
  const age = filled(field(text, "age"));
  if ([...age.matchAll(/\d+/g)].some(([n]) => Number(n) < 18)) return `the age “${age}” is under 18`;
  if (/teen|minor|under ?age|kid|child|school|grade/i.test(age)) return `the age “${age}” sounds under 18`;
  if (minorSignal(text)) return "it says it's under 18";
  return null;
}

/** The sheet's timezone, or null for this PC's. */
export function personaZone(text: string): string | null {
  const tz = filled(field(text, "timezone"));
  if (!tz) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function listPersonas(): Persona[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR).filter((f) => f.endsWith(".md") && NAME.test(f.slice(0, -3))).map((f) => ({ name: f.slice(0, -3), text: readFileSync(join(DIR, f), "utf8") }));
}

export function readPersona(name: string | undefined): Persona | null {
  if (!name || !NAME.test(name)) return null;
  const file = join(DIR, `${name}.md`);
  return existsSync(file) ? { name, text: readFileSync(file, "utf8") } : null;
}

export function savePersona(name: unknown, text: unknown) {
  if (typeof name !== "string" || !NAME.test(name.trim())) throw new Error("A persona's name is 1–40 letters, digits, spaces, - or _");
  if (typeof text !== "string") throw new Error("Bad persona");
  const minor = minorPersona(text);
  if (minor) throw new Error(`Not saved: ${minor}. A persona is 18 or older, or leaves the age out`);
  const tz = filled(field(text, "timezone"));
  if (tz && !personaZone(text)) throw new Error(`Not saved: “${tz}” isn't a timezone. Use a name like America/Chicago or Europe/London, or leave it empty`);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, `${name.trim()}.md`), text.slice(0, MAX));
}

export function deletePersona(name: string): Deleted {
  if (!NAME.test(name)) throw new Error("Bad persona name");
  return erase("personas", `${name}.md`);
}

/** The active persona for a channel. */
export function personaFor(cfg: Config, w: WatchedChannel): Persona | null {
  return readPersona(cfg.personas[personaKey(w)]);
}

/** For the system prompt: the sheet without its empty fields. */
export function personaBlock(p: Persona | null): string {
  if (!p) return "";
  const lines = p.text.split("\n").filter((l) => !/^\s*[^:\n]{1,40}:\s*(\(.*\))?\s*$/.test(l)).join("\n").trim();
  return lines ? `\n\nWho you are (your own persona: stay consistent with it, but don't recite it):\n<persona>\n${lines}\n</persona>` : "";
}

/** A fact about the account that would make it under 18. Errs on the side of dropping it. */
export const minorFact = (s: string) =>
  !!minorPersona(`Age: ${s.match(/\bage[ds]?:? *(\d+)/i)?.[1] ?? ""}`) || minorSignal(s) || /(?<!\d)(?:[1-9]|1[0-7]) ?(?:yo|y\/o|yrs?|years?)\b|\b(?:is|its|it's|turning|turned|turns) (?:[1-9]|1[0-7])(?![\d:])|teen|\bminor\b|under ?age|middle school|high ?school|\d+(?:st|nd|rd|th) grade|freshman|sophomore/i.test(s);
