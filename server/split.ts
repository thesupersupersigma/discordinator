// One model answer → several Discord messages. The model puts a line with only ||| between two of them,
// and <edit>new text</edit> after one it wants to edit once it's sent.
import type { Part } from "../shared/types.ts";

export interface SplitOpts {
  split: boolean;
  max: number; // parts per reply
  auto: boolean; // cut a long answer without separators
  edits: boolean;
}

export const splitNote = (max: number) => `

You may send your reply as up to ${max} short messages in a row, the way people type in chat. Mostly 1 or 2, and never split just to split. Put a line with only ||| between two messages (also inside a <reply> block). Don't number them and don't talk about the separator.`;

export const EDIT_NOTE = `

You can edit a message you just sent by writing <edit>new text</edit> right after it: the message is sent first, then changed to the new text. Only do this if your instructions above ask for it.`;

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

const EDIT = /<\s*edit\s*>((?:(?!<\s*edit\s*>)[\s\S])*?)<\s*\/\s*edit\s*>/gi;
const EDIT_LEFT = /\uE000(\d+)\uE001|<\s*edit\s*>([\s\S]*)$/gi; // one that was set aside, or never closed
const EDIT_TAG = /<\s*\/?\s*edit\s*>/gi;

/** `tidy` cleans up a single message. */
export function parseParts(raw: string, o: SplitOpts, tidy = (s: string) => s.trim()): Part[] {
  const edits: string[] = [];
  const s = raw
    .replace(/[\uE000-\uE002]/g, "")
    .replace(/\r\n/g, "\n")
    .trim() // edits are set aside first, so that a separator inside one doesn't split it; what comes after one is the next message
    .replace(EDIT, (_, text: string) => `\uE000${edits.push(cutAtSeparators(text).map((t) => t.trim()).filter(Boolean).join("\n")) - 1}\uE001${o.split ? CUT : ""}`);

  let parts: Part[] = [];
  for (const chunk of o.split ? cutAtSeparators(s) : [s]) {
    let edit: string | null = null;
    const text = chunk
      .replace(EDIT_LEFT, (_, n?: string, open?: string) => {
        edit ??= (n ? edits[Number(n)] : open!.replace(/\uE000\d+\uE001/g, "")).trim() || null;
        return "";
      })
      .replace(EDIT_TAG, "")
      .trim();
    if (/\uE001\s*\S/.test(chunk)) edit = null; // splitting is off and there's text after it: it can't be the whole message's
    const before = parts.at(-1);
    if (text) parts.push({ text, edit });
    else if (edit && before) before.edit ??= edit;
    else if (edit) parts.push({ text: edit, edit: null });
  }

  const real = (p: Part) => !isSkip(p.text) && !JUNK.test(p.text);
  const each = (fn: (s: string) => string) => parts.map((p) => ({ text: fn(p.text), edit: p.edit && fn(p.edit) }));
  const several = parts.length > 1;
  if (several) {
    parts = parts.filter(real);
    if (parts.length > 1 && parts.every((p, i) => Number(NUMBERED.exec(p.text)?.slice(1).find(Boolean)) === i + 1)) parts = each((t) => t.replace(NUMBERED, ""));
  }
  parts = each(tidy).filter((p) => (several ? real(p) : !isSkip(p.text)));
  if (parts.length > o.max) {
    const rest = parts.splice(o.max - 1);
    const edit = rest.some((p) => p.edit) ? rest.map((p) => p.edit ?? p.text).join("\n") : null;
    parts.push({ text: rest.map((p) => p.text).join("\n"), edit });
  }
  parts = parts.map((p) => ({ text: p.text, edit: o.edits && p.edit && p.edit !== p.text ? p.edit : null }));
  const [only] = parts;
  return o.split && o.auto && !several && only && !only.edit && only.text.length > AUTO_OVER ? autoSplit(only.text, o.max).map((text) => ({ text, edit: null })) : parts;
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
