// One model answer → several Discord messages. The model puts a line with only ||| between two of them.
import type { Part } from "../shared/types.ts";

export interface SplitOpts {
  split: boolean;
  max: number; // parts per reply
  auto: boolean; // cut a long answer without separators
  edits: boolean;
}

export const splitNote = (max: number) => `

You may send your reply as up to ${max} short messages in a row, the way people type in chat. Mostly 1 or 2, and never split just to split. Put a line with only ||| between two messages (also inside a <reply> block). Don't number them and don't talk about the separator.`;

export const isSkip = (s: string) => !s.trim() || /^SKIP\.?$/i.test(s.trim());

const CUT = ""; // private-use character, taken out of what the model wrote
const FENCED_SEP = /^[ \t]*```[a-z]*[ \t]*\n[ \t]*\|{3,}[ \t]*\n[ \t]*```[ \t]*$/gm;
const SEP_LINE = /^(?=[^\n]*[|｜\])>])[ \t"'`*_>]*(?:(?:\\?[|｜][ \t]*){3,}|[[(<](?:separator|split|message break|(?:next|new) message)[\])>])["'`*_ \t]*$/gim;
const INLINE_SEP = /(?<!\|)\|{3}(?!\|)/g;
const ABOUT_IT = /separat|split|divid|delimit|pipe|format/i; // a line that talks about the separator
const NUMBERED = /^(?:(?:message|msg|part)[ \t]*#?(\d+)[ \t]*[.):-]*|[[(]?(\d+)(?:\/\d+)?[.):\]]+)(?:\s+|$)/i;
const JUNK = /^(?:["'`*_~|\s]+|[.,;:–—-]|[-–—=#]{2,})$/; // formatting leftovers; "?", "..." and ":/" are real messages

/** Never cut inside these. URLs, mentions and emoji have no whitespace, and that's the only place anything is cut. */
const WHOLE = /```[\s\S]*?(?:```|$(?![\s\S]))|`[^`\n]+`|(?<!\|)\|\|(?!\|)(?:(?!\|\|)[\s\S])+\|\||"[^"]+"|“[^”]+”|(?<!\w)'[^'\n]+'(?!\w)|\[[^\][\n]*\]\([^)\s]*\)|^>>> [\s\S]*|(?:^>.*(?:\n|$(?![\s\S])))+/gm;
function wholes(text: string) {
  const spans = [...text.matchAll(WHOLE)].map((m) => [m.index, m.index + m[0].length]);
  return (at: number) => spans.some(([from, to]) => from < at && at < to);
}

function cutAtSeparators(text: string) {
  const s = text.replace(FENCED_SEP, CUT).replace(SEP_LINE, CUT);
  if (!s.includes("|||")) return s.split(CUT);
  const inside = wholes(s);
  const line = (at: number) => s.slice(s.lastIndexOf("\n", at) + 1, (s.indexOf("\n", at) + 1 || s.length + 1) - 1);
  return s.replace(INLINE_SEP, (sep, at: number) => (inside(at) || ABOUT_IT.test(line(at)) ? sep : CUT)).split(CUT);
}

/** `tidy` cleans up a single message. */
export function parseParts(raw: string, o: SplitOpts, tidy = (s: string) => s.trim()): Part[] {
  const s = raw.replace(/[-]/g, "").replace(/\r\n/g, "\n").trim();
  let parts: Part[] = (o.split ? cutAtSeparators(s) : [s]).map((chunk) => ({ text: chunk.trim(), edit: null }));

  const real = (p: Part) => !isSkip(p.text) && !JUNK.test(p.text);
  if (parts.length > 1) {
    parts = parts.filter(real);
    if (parts.length > 1 && parts.every((p, i) => Number(NUMBERED.exec(p.text)?.slice(1).find(Boolean)) === i + 1)) {
      parts = parts.map((p) => ({ ...p, text: p.text.replace(NUMBERED, "") }));
    }
    parts = parts.map((p) => ({ ...p, text: tidy(p.text) })).filter(real);
    if (parts.length > o.max) {
      const rest = parts.splice(o.max - 1);
      parts.push({ text: rest.map((p) => p.text).join("\n"), edit: null });
    }
    return parts;
  }
  parts = parts.map((p) => ({ ...p, text: tidy(p.text) })).filter((p) => !isSkip(p.text));
  const [only] = parts;
  return o.split && o.auto && only?.text.length > AUTO_OVER ? autoSplit(only.text, o.max).map((text) => ({ text, edit: null })) : parts;
}

const AUTO_OVER = 160; // characters
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|vs|mr|mrs|ms|dr|st|\d{1,2}))(?<![.!?…])[.!?…]+["'”’)\]]*\s+/gi;

/** Cuts at line breaks, or at sentence ends if there are none. Too many pieces for `max` are kept together, evenly. */
export function autoSplit(text: string, max: number): string[] {
  const inside = wholes(text);
  const cuts = (re: RegExp) => [...text.matchAll(re)].map((m) => m.index + m[0].length).filter((at) => at < text.length && !inside(at));
  let at = cuts(/\n+/g);
  if (!at.length) at = cuts(SENTENCE_END);
  const size = at.length < max ? 0 : text.length / max;
  const out: string[] = [];
  let from = 0;
  for (const to of [...at, text.length]) {
    if (to < text.length && to - from < size) continue;
    out.push(text.slice(from, to).trim());
    from = to;
  }
  return out.filter(Boolean);
}
