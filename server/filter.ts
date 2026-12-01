// Output filter: catches the n-word (and spelling dodges of it) plus any user-defined blocked words
// before the AI's reply is drafted or sent.

const HOMOGLYPHS: Record<string, string> = {
  // Cyrillic / Greek lookalikes
  "а": "a", "е": "e", "і": "i", "ї": "i", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "ѕ": "s", "ԁ": "d", "ɡ": "g", "ɢ": "g", "ı": "i",
  "α": "a", "ε": "e", "ι": "i", "ο": "o", "ν": "v", "γ": "y",
  // leetspeak
  "1": "i", "!": "i", "|": "i", "3": "e", "4": "a", "@": "a", "9": "g", "6": "g", "q": "g", "0": "o", "$": "s", "5": "s", "7": "t",
};

/** Lowercase, strip accents and zero-width chars. */
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // accents
    .replace(/[​-‏⁠﻿­]/g, "") // zero-width + soft hyphen
    .toLowerCase();
/** Map lookalikes, one character for one. */
const unmask = (folded: string) => folded.replace(/./gu, (ch) => HOMOGLYPHS[ch] ?? ch);
/** Only used for matching, never shown. */
export const normalize = (text: string) => unmask(fold(text));

const S = "[^a-z]{0,2}"; // up to 2 separators between letters: "n i g g a", "n.i.g.g.e.r", "n*gga"
// Must not be preceded by a letter, so "trigger", "bigger", "snigger" don't match.
const NWORD = new RegExp(
  [
    `(?<![a-z])n${S}[iy]+${S}g${S}g+${S}(?:e+${S}r+|a+|u+h|e+${S}z)`, // double g + er / a / uh / ez
    `(?<![a-z])n${S}[iy]+${S}g${S}a+(?:h|s|z)?(?![a-z])`, // single g + a ("niga"); excludes "niger"/"nigeria"
    `(?<![a-z])n${S}[iy]+${S}b${S}b+${S}(?:a+|e+${S}r+)`, // "nibba" dodge
    `(?<![a-z])n${S}[ae]+${S}g${S}g+${S}[ae]+${S}r+`, // "nagger"/"negger"
  ].join("|"),
  "g",
);

export interface FilterResult {
  blocked: boolean;
  reasons: string[];
}

/** Whole words; a * at either end ("*word*") means anything may come there. */
export function parseBlockedWords(list: string): string[] {
  return list
    .split(/[\n,]/)
    .map((w) => normalize(w.trim()))
    .filter((w) => bare(w).length >= 2);
}
const bare = (entry: string) => entry.replace(/^\*+|\*+$/g, "");

/** `folded` and `norm` line up: word edges are judged before "!" becomes "i", so "ass!" still ends at one. */
function hasWord(folded: string, norm: string, entry: string): boolean {
  const word = bare(entry);
  for (let i = norm.indexOf(word); i >= 0; i = norm.indexOf(word, i + 1)) {
    const end = i + word.length;
    const before = entry.startsWith("*") || !/(?<=[\p{L}\p{N}])$/u.test(folded.slice(Math.max(0, i - 2), i)); // 2: some letters are two units long
    const after = entry.endsWith("*") || !/^[\p{L}\p{N}]/u.test(folded.slice(end, end + 2));
    if (before && after) return true;
  }
  return false;
}

export function checkText(text: string, opts: { nword: boolean; extra: string[] }): FilterResult {
  const folded = fold(text);
  const norm = unmask(folded);
  const reasons: string[] = [];
  if (opts.nword && new RegExp(NWORD.source).test(norm)) reasons.push("n-word");
  for (const w of opts.extra) if (hasWord(folded, norm, w)) reasons.push(`blocked word`);
  return { blocked: reasons.length > 0, reasons: [...new Set(reasons)] };
}

/** Checks messages sent in a row: each on its own, and read as one, since a word can be split across them. */
export function checkBurst(texts: string[], opts: { nword: boolean; extra: string[] }): FilterResult {
  const reasons = [...texts, texts.join(" ")].flatMap((t) => checkText(t, opts).reasons);
  reasons.push(...checkText(texts.join(""), { ...opts, extra: [] }).reasons); // glued only for the n-word: "was" + "sure" isn't "ass"
  // a blocked word spelled out over messages of one word each ("foo", "bar")
  const whole = opts.extra.filter((w) => !w.includes("*"));
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 2; j <= texts.length; j++) {
      const glued = texts.slice(i, j).map((t) => t.trim()).join("");
      if (/\s/.test(glued)) break;
      reasons.push(...checkText(glued, { nword: false, extra: whole }).reasons);
    }
  }
  return { blocked: reasons.length > 0, reasons: [...new Set(reasons)] };
}

/** Text safe to put in logs: anything the filter would catch is masked. */
export function maskForLog(text: string, opts: { nword: boolean; extra: string[] }): string {
  if (!checkText(text, opts).blocked) return text;
  const masked = text
    .split(/(\s+)/)
    .map((tok) => (checkText(tok, opts).blocked ? "█".repeat(Math.min(tok.length, 8)) : tok))
    .join("");
  // spaced-out spellings ("n i g g a") span several tokens; hide the whole reply then
  return checkText(masked, opts).blocked ? "(reply hidden)" : masked;
}
