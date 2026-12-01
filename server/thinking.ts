// Takes a model's thinking out of what it wrote, before anything else reads it.

const NAME = "(?:\\w+:)?(?:think|thinking|thoughts?|reasoning)";
// besides the usual tags: Kimi's, Magistral's, gpt-oss's and Gemma's, if the server passes them on
const OPEN = `(?:<\\s*${NAME}(?:\\s[^<>]*)?>|◁think(?:ing)?▷|\\[THINK\\]|<\\|channel\\|>\\s*(?:analysis|commentary)|<\\|channel>\\s*thought)`;
const CLOSE = `(?:<\\s*/\\s*${NAME}\\s*>|◁/think(?:ing)?▷|\\[/THINK\\]|(?:<\\|end\\|>\\s*)?(?:<\\|start\\|>\\s*assistant\\s*)?<\\|channel\\|>\\s*final\\s*<\\|message\\|>|<channel\\|>)`;
const BLOCK = new RegExp(`${OPEN}[\\s\\S]*?${CLOSE}`, "gi");
const STRAY_CLOSE = new RegExp(`^[\\s\\S]*${CLOSE}`, "i"); // the server already took the opener, or the thinking quotes a closer
const STRAY_OPEN = new RegExp(`${OPEN}[\\s\\S]*$`, "i"); // cut off

export function splitThinking(raw: string): { text: string; thinking: string } {
  const thinking: string[] = [];
  const take = (s: string) => (thinking.push(s.trim()), "");
  const text = raw.replace(BLOCK, take).replace(STRAY_CLOSE, take).replace(STRAY_OPEN, take);
  return { text: thinking.length ? text.trim() : raw, thinking: thinking.join("\n") };
}
