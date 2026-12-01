// Offline test harness: fakes discord.com (REST + gateway), Anthropic and Silk Compute so the whole
// reply loop runs with no real account or API key.
//
//   npm run mock                      → panel on http://localhost:7171, connect with token "good-token"
//   curl "localhost:7999/fire?from=bob&text=yo&mention=1"   → inject a message (mention=1 pings you,
//                                                             reply=1 makes it a reply to your message,
//                                                             channel=general|memes|dm, nick=server nickname)
//   curl localhost:7999/               → JSON: everything the app sent to Discord + the last model prompt
//
// MOCK_BAD=1 → the model's first answer contains a slur (filter retry test); MOCK_BAD=2 → always does.
// MOCK_BAD_FORMAT=1 → when several people are waiting, ignore the <reply> block format (fallback test).
// API key "bad-key" → the provider's /models answers 401.
// MOCK_TEXT="hey" → the model always answers that. MOCK_429=1 → Discord rate limits every send.
// MOCK_DELAY_MS=3000 → model takes that long to answer (concurrency tests).
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Never touch the owner's real config.json or data/ (this runs before server/config.ts loads).
process.env.DMCP_CONFIG ??= join(tmpdir(), "dmcp-mock-config.json");
process.env.DMCP_DATA ??= join(tmpdir(), "dmcp-mock-runs");

const realFetch = globalThis.fetch;
const G = globalThis as any;
const ME = { id: "111111111111111111", username: "thesupersupersigma", global_name: "Super", avatar: null };
const USERS: Record<string, { id: string; username: string; global_name: string; avatar: null }> = {
  bob: { id: "222222222222222222", username: "bob", global_name: "Bob", avatar: null },
  alice: { id: "333333333333333333", username: "alice", global_name: "Alice", avatar: null },
  carl: { id: "444444444444444444", username: "carl", global_name: "Carl", avatar: null },
};
const GUILD = "900000000000000001";
const GENERAL = "700000000000000001";
const CHANNELS: Record<string, string> = { general: GENERAL, memes: "700000000000000002", dm: "600000000000000001" };
const sent: any[] = [];
const prompts: any[] = [];
let modelFetches = 0;
const history: any[] = [
  { id: "2", channel_id: GENERAL, author: ME, content: "yo", type: 0 },
  { id: "1", channel_id: GENERAL, author: USERS.bob, content: "anyone here", type: 0 },
];
let nextId = 10;
const j = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (url.startsWith("https://discord.com/api/v10")) {
    const p = url.slice("https://discord.com/api/v10".length);
    if (init?.headers?.Authorization !== "good-token") return j({ message: "401: Unauthorized" }, 401);
    if (p === "/users/@me") return j(ME);
    if (p === "/users/@me/guilds") return j([{ id: GUILD, name: "Sigma Squad", icon: null }, { id: "900000000000000002", name: "Roblox Devs", icon: null }]);
    if (p === `/guilds/${GUILD}/channels`)
      return j([
        { id: "800000000000000001", type: 4, name: "Text Channels", position: 0 },
        { id: GENERAL, type: 0, name: "general", parent_id: "800000000000000001", position: 0 },
        { id: "700000000000000002", type: 0, name: "memes", parent_id: "800000000000000001", position: 1 },
        { id: "700000000000000003", type: 2, name: "Lounge", parent_id: "800000000000000001", position: 2 },
      ]);
    if (p === "/guilds/900000000000000002/channels") return j([{ id: "710000000000000001", type: 0, name: "scripting", position: 0 }]);
    if (p === "/users/@me/channels") return j([{ id: "600000000000000001", type: 1, recipients: [USERS.bob], last_message_id: "5" }]);
    const chan = Object.values(CHANNELS).find((id) => p.startsWith(`/channels/${id}/messages`));
    if (chan && init?.method !== "POST") return j(history.filter((m) => m.channel_id === chan).slice(0, 50));
    if (p.endsWith("/typing")) return new Response(null, { status: 204 });
    if (chan) {
      if (process.env.MOCK_429) return j({ retry_after: 0.1 }, 429);
      const body = JSON.parse(init.body);
      sent.push({ ...body, channel_id: chan });
      const msg = { id: String(nextId++), channel_id: chan, author: ME, content: body.content, type: 0 };
      history.unshift(msg);
      return j(msg);
    }
    return j({ message: "unmocked " + p }, 404);
  }

  const isAnthropic = url.startsWith("https://api.anthropic.com/v1/messages");
  const isSilk = url.startsWith("https://api.silkcompute.com/chat/completions");
  if (isAnthropic || isSilk) {
    const body = JSON.parse(init.body);
    prompts.push(body);
    const c = (G.__calls = (G.__calls ?? 0) + 1);
    if (process.env.MOCK_DELAY_MS) await sleep(Number(process.env.MOCK_DELAY_MS));
    let text = `Super: mock reply #${c}`;
    const ids = [...JSON.stringify(body).matchAll(/- id (\d+), from /g)].map((m) => m[1]); // several people waiting
    if (ids.length && !process.env.MOCK_BAD_FORMAT) text = ids.map((id) => `<reply to="${id}">mock reply #${c} to ${id}</reply>`).join("\n");
    if (process.env.MOCK_TEXT) text = process.env.MOCK_TEXT;
    if (process.env.MOCK_BAD === "1" && c === 1) text = "he said n" + "i" + "gg" + "ers lmao";
    if (process.env.MOCK_BAD === "2") text = "n 1 g g a";
    return isAnthropic ? j({ content: [{ type: "text", text }] }) : j({ choices: [{ message: { content: text } }] });
  }
  const isModels = /^https:\/\/api\.(anthropic\.com\/v1|silkcompute\.com)\/models/.test(url);
  if (isModels) modelFetches++;
  if (isModels && JSON.stringify(init?.headers ?? {}).includes("bad-key")) return j({ error: { message: "invalid x-api-key" } }, 401);
  if (url.startsWith("https://api.anthropic.com/v1/models")) return j({ data: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }] });
  if (url.startsWith("https://api.silkcompute.com/models")) return j({ data: [{ id: "deepseek-v4.1-flash-1017-uncensored" }, { id: "qwen3.5-72b" }] });
  return realFetch(input, init);
}) as typeof fetch;

class FakeWS extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  constructor(_url: string) {
    super();
    setTimeout(() => this.push({ op: 10, d: { heartbeat_interval: 40000 }, s: null, t: null }), 20);
  }
  push(p: unknown) {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(p) }));
  }
  send(raw: string) {
    const p = JSON.parse(raw);
    if (p.op === 2) {
      G.__ws = this;
      setTimeout(() => this.push({ op: 0, t: "READY", s: 1, d: { session_id: "s", resume_gateway_url: "wss://x", user: ME } }), 20);
    }
    if (p.op === 1) setTimeout(() => this.push({ op: 11, d: null, s: null, t: null }), 5);
  }
  close() {
    this.readyState = 3;
  }
}
G.WebSocket = FakeWS;

let seq = 2;
createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  if (u.pathname === "/fire") {
    const author = USERS[u.searchParams.get("from") ?? "bob"] ?? USERS.bob;
    const mention = u.searchParams.get("mention") === "1";
    const reply = u.searchParams.get("reply") === "1";
    const channel = u.searchParams.get("channel") ?? "general";
    const myLast = history.find((m) => m.author.id === ME.id && m.channel_id === (CHANNELS[channel] ?? GENERAL));
    const msg = {
      id: String(nextId++),
      channel_id: CHANNELS[channel] ?? GENERAL,
      ...(channel === "dm" ? {} : { guild_id: GUILD, member: { nick: u.searchParams.get("nick") } }),
      author,
      content: (mention ? `<@${ME.id}> ` : "") + (u.searchParams.get("text") ?? "bro what's the best roblox game"),
      mentions: mention ? [ME] : [],
      type: reply ? 19 : 0,
      ...(reply && myLast ? { referenced_message: myLast, message_reference: { message_id: myLast.id } } : {}),
    };
    history.unshift(msg);
    G.__ws?.push({ op: 0, t: "MESSAGE_CREATE", s: ++seq, d: msg });
    res.end(JSON.stringify({ fired: msg.id }));
    return;
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ sent, lastPrompt: prompts.at(-1) ?? null, promptCount: prompts.length, modelFetches }, null, 2));
}).listen(7999, "127.0.0.1", () => console.log("  [mock] Discord/Anthropic/Silk are fake. Token: good-token. Inject messages via http://127.0.0.1:7999/fire"));
