// Offline test harness: fakes discord.com (REST + gateway) and every AI provider in the registry so the whole
// reply loop runs with no real account or API key.
//
//   npm run mock                      → panel on http://localhost:7171, connect with token "good-token"
//   curl "localhost:7999/fire?from=bob&text=yo&mention=1"   → inject a message (mention=1 pings you,
//                                                             reply=1 makes it a reply to your message,
//                                                             channel=general|memes|dm, nick=server nickname)
//                                                             media: voice=12 (seconds) | image=1 | gif=1 | video=1 |
//                                                             sticker=1, with size=, expired=1, late=1 (embed comes later)
//   curl localhost:7999/               → JSON: everything the app sent to Discord + the last model prompt
//
// MOCK_BAD=1 → the model's first answer contains a slur (filter retry test); MOCK_BAD=2 → always does.
// MOCK_BAD_FORMAT=1 → when several people are waiting, ignore the <reply> block format (fallback test).
// API key "bad-key" → the provider's /models answers 401.
//   curl "localhost:7999/edit?id=12&text=yo"               → someone edits that message
//   curl "localhost:7999/delete?id=12"                     → someone deletes it (ids=12,13 → a moderator deletes several)
//   curl localhost:7999/drop                               → the gateway drops; what happens meanwhile is replayed on resume
//   curl "localhost:7999/say?text=yo"                      → you type that yourself in the Discord app (channel= too)
//
// MOCK_BODY="a\n|||\nb" → what each reply says (inside the <reply> blocks too, unlike MOCK_TEXT).
// MOCK_TEXT="hey" → the model always answers that. MOCK_429=1 → Discord rate limits every send.
// MOCK_STT="text" / MOCK_CAPTION="text" → what the fake speech-to-text / vision model answer; MOCK_STT_FAIL=500 and
// MOCK_VISION_FAIL=500 → they fail with that status. Tests put real files in globalThis.__files (path → Buffer).
// MOCK_NOTES='{"server":{"about":"frogs"},"people":{"P1":{"into":"frogs"}}}' → what the summarizer answers.
// MOCK_THINKING="hm" → every model also sends that as separate thinking, with 77 reasoning tokens. MOCK_NO_REASONING=1 →
// requests with a reasoning setting get a 400.
// MOCK_DELAY_MS=3000 → model takes that long to answer (concurrency tests).
// Running on "this PC": LM Studio (:1234), Ollama (:11434) and whisper.cpp (:8080); every other local port refuses. Tests
// change that with globalThis.__up, and __lan (hosts that are another PC). MOCK_OLLAMA_OLD=1 → Ollama only has /api/tags. No real local server is ever contacted.
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { PROVIDERS } from "../server/providers.ts";

// Never touch the owner's real keys, config.json or data/ (this runs before server/config.ts loads).
for (const k of Object.keys(process.env)) if (/_API_KEY$|^DISCORD_TOKEN$/i.test(k)) delete process.env[k];
process.env.DMCP_CONFIG ??= join(tmpdir(), "dmcp-mock-config.json");
process.env.DMCP_DATA ??= join(tmpdir(), "dmcp-mock-data");

// This PC's addresses, so that nothing depends on the real one's. Tests set others.
const G = globalThis as any;
G.__own = ["127.0.0.1", "::1"];
os.networkInterfaces = () => ({ fake: G.__own.map((address: string) => ({ address, family: address.includes(":") ? "IPv6" : "IPv4" })) });
syncBuiltinESMExports();

const realFetch = globalThis.fetch;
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
const patched: any[] = []; // message edits sent to Discord
const removed: { id: string; channel_id: string }[] = []; // messages the app deleted
const typing: number[] = []; // when "is typing…" was sent
const stt: any[] = []; // speech-to-text requests
const captions: any[] = []; // requests to the vision model
const reactions: string[] = []; // PUT …/reactions/<emoji>/@me paths, decoded
const summaries: any[] = []; // requests for server profiles and notes
const downloads: string[] = [];
const requests: { url: string; method: string; headers: Record<string, string>; redirect?: string; body: any }[] = []; // to AI providers
const clouds = Object.values(PROVIDERS).filter((p) => p.group === "cloud").map((p) => p.url);
G.__up = new Set(["1234", "11434", "8080"]); // ports of local servers that are running
const isLocal = (url: string) => ["localhost", "127.0.0.1", "[::1]", ...(G.__lan ?? [])].includes(new URL(url).hostname) && new URL(url).port !== "7999";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(200)]);
const CDN = /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net|images-ext-1\.discordapp\.net)\//;
G.__files = {};
let modelFetches = 0;
const history: any[] = [
  { id: "2", channel_id: GENERAL, author: ME, content: "yo", type: 0 },
  { id: "1", channel_id: GENERAL, author: USERS.bob, content: "anyone here", type: 0 },
];
G.__pins = {}; // channel → pinned messages
G.__history = history; // tests start over by emptying it
let nextId = 10;
let seq = 2;
const j = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
/** Like a slow server: the request can be given up on meanwhile. */
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r, no) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), no(signal.reason)), { once: true });
  });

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
    const chan = [...Object.values(CHANNELS), "700000000000000003"].find((id) => p.startsWith(`/channels/${id}/messages`));
    if (chan && init?.method === "DELETE") {
      const id = p.split("/").at(-1)!;
      const i = history.findIndex((m) => m.id === id && m.channel_id === chan);
      if (i < 0) return j({ message: "Unknown Message" }, 404);
      removed.push({ id, channel_id: chan });
      history.splice(i, 1);
      G.__ws?.push({ op: 0, t: "MESSAGE_DELETE", s: ++seq, d: { id, channel_id: chan, guild_id: GUILD } });
      return new Response(null, { status: 204 });
    }
    if (chan && init?.method === "PUT" && p.includes("/reactions/")) {
      reactions.push(decodeURIComponent(p));
      return new Response(null, { status: 204 });
    }
    if (chan && p.endsWith("/messages/pins")) return j({ items: (G.__pins[chan] ?? []).map((message: any) => ({ message })), has_more: false });
    if (chan && !["POST", "PATCH"].includes(init?.method)) {
      const q = new URL(url).searchParams;
      const before = q.get("before");
      return j(history.filter((m) => m.channel_id === chan && (!before || BigInt(m.id) < BigInt(before))).slice(0, Number(q.get("limit") ?? 50)));
    }
    if (p.endsWith("/typing")) {
      typing.push(Date.now());
      return new Response(null, { status: 204 });
    }
    if (chan && init?.method === "PATCH") {
      if (process.env.MOCK_429) return j({ retry_after: 0.1 }, 429);
      if (process.env.MOCK_PATCH_FAIL) return j({ message: "Unknown Message" }, 404);
      const msg = history.find((m) => p.endsWith(`/${m.id}`));
      const body = JSON.parse(init.body);
      patched.push({ ...body, id: msg.id, at: Date.now() });
      msg.content = body.content;
      return j(msg);
    }
    if (chan && init?.method === "POST" && process.env.MOCK_SEND_FAIL && sent.length >= Number(process.env.MOCK_SEND_FAIL)) return j({ message: "Missing Access" }, 403);
    if (chan) {
      if (process.env.MOCK_429) return j({ retry_after: 0.1 }, 429);
      const body = JSON.parse(init.body);
      sent.push({ ...body, channel_id: chan, id: String(nextId), at: Date.now() });
      const msg = { id: String(nextId++), channel_id: chan, ...(chan === CHANNELS.dm ? {} : { guild_id: GUILD }), author: ME, content: body.content, nonce: body.nonce, type: 0, timestamp: new Date().toISOString() };
      history.unshift(msg);
      G.__ws?.push({ op: 0, t: "MESSAGE_CREATE", s: ++seq, d: structuredClone(msg) }); // before the answer, the worst case
      return j(msg);
    }
    return j({ message: "unmocked " + p }, 404);
  }

  if (CDN.test(url)) {
    downloads.push(url);
    const path = new URL(url).pathname;
    if (path.includes("expired")) return new Response("This content is no longer available.", { status: 404 });
    return new Response(new Uint8Array(G.__files[path] ?? (path.includes("voice") ? OGG : PNG)));
  }
  const local = isLocal(url);
  const { port, pathname } = new URL(url);
  const base = local ? new URL(url).origin : [...clouds, ...(G.__clouds ?? [])].find((b) => url.startsWith(`${b}/`));
  if (base) new Headers(init?.headers); // throws on what can't be sent, like the real one
  if (base) requests.push({ url, method: init?.method ?? "GET", headers: { ...init?.headers }, redirect: init?.redirect, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
  if (local && !G.__up.has(port)) throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
  if (base && JSON.stringify(init?.headers ?? {}).includes("bad-key")) {
    const message = `invalid API key: ${init.headers.Authorization ?? init.headers["x-api-key"]}`;
    if (base.includes("googleapis")) return j([{ error: { code: 400, message } }], 400);
    return j({ error: { message } }, 401);
  }
  if (base && (url.endsWith("/audio/transcriptions") || (port === "8080" && pathname === "/inference"))) {
    const file = init.body.get("file") as File;
    stt.push({ url, auth: init.headers.Authorization ?? null, model: init.body.get("model"), name: file.name, type: file.type, size: file.size });
    if (process.env.MOCK_DELAY_MS) await sleep(Number(process.env.MOCK_DELAY_MS), init?.signal);
    if (process.env.MOCK_STT_FAIL) return j({ error: { message: `no good: ${init.headers.Authorization}` } }, Number(process.env.MOCK_STT_FAIL));
    return j({ text: process.env.MOCK_STT ?? "bro im outside where r u" });
  }

  const isAnthropic = url === "https://api.anthropic.com/v1/messages";
  const isOpenAI = base && pathname.endsWith("/chat/completions");
  if (isAnthropic || isOpenAI) {
    const body = JSON.parse(init.body);
    const thought = process.env.MOCK_THINKING;
    const answer = (text: string) =>
      isAnthropic
        ? j({ content: [...(thought ? [{ type: "thinking", thinking: thought }] : []), { type: "text", text }], ...(thought && { usage: { output_tokens_details: { thinking_tokens: 77 } } }) })
        : j({ choices: [{ message: { content: text, ...(thought && { reasoning_content: thought }) } }], ...(thought && { usage: { completion_tokens_details: { reasoning_tokens: 77 } } }) });
    if (process.env.MOCK_NO_REASONING && /reasoning|thinking|output_config/.test(Object.keys(body).join())) return j({ error: { message: "Unrecognized request argument supplied: reasoning_effort" } }, 400);
    const pictures = /"type":"image(?:_url)?"/.test(init.body);
    if (pictures && process.env.MOCK_VISION_FAIL) return j({ error: { message: "can't read that" } }, Number(process.env.MOCK_VISION_FAIL));
    if (pictures && /caption/i.test(JSON.stringify([body.system, body.messages[0]]).slice(0, 400))) {
      captions.push(body);
      const text = process.env.MOCK_CAPTION ?? "a cat staring at a laptop";
      return answer(text);
    }
    if (/You keep short notes|You check what an account said/.test(JSON.stringify([body.system, body.messages[0]]))) {
      summaries.push(body);
      if (process.env.MOCK_DELAY_MS) await sleep(Number(process.env.MOCK_DELAY_MS), init?.signal);
      const text = process.env.MOCK_NOTES ?? '{"server":{"about":"A server about Roblox games."},"people":{"P1":{"into":"Roblox."}}}';
      return answer(text);
    }
    prompts.push(body);
    const c = (G.__calls = (G.__calls ?? 0) + 1);
    if (process.env.MOCK_DELAY_MS) await sleep(Number(process.env.MOCK_DELAY_MS), init?.signal);
    let text = process.env.MOCK_BODY ?? `Super: mock reply #${c}`;
    const ids = [...JSON.stringify(body).matchAll(/- id (\d+), from /g)].map((m) => m[1]); // several people waiting
    if (ids.length && !process.env.MOCK_BAD_FORMAT) text = ids.map((id) => `<reply to="${id}">${process.env.MOCK_BODY ?? `mock reply #${c} to ${id}`}</reply>`).join("\n");
    if (process.env.MOCK_TEXT) text = process.env.MOCK_TEXT;
    if (process.env.MOCK_BAD === "1" && c === 1) text = "he said n" + "i" + "gg" + "ers lmao";
    if (process.env.MOCK_BAD === "2") text = "n 1 g g a";
    return answer(text);
  }
  const list = (...ids: string[]) => (modelFetches++, j({ object: "list", data: ids.map((id) => ({ id })) }));
  if (url === "http://localhost:8080/health") return j({ status: "ok" });
  if (port === "11434" && pathname === "/api/tags") return j({ models: [{ name: "llama3.2:latest" }, { name: "llava:7b" }] });
  if (local && port === "11434" && process.env.MOCK_OLLAMA_OLD) return new Response("404 page not found", { status: 404 });
  if (local && G.__answer?.[port]) return G.__answer[port]();
  if (local && port === "8080") return new Response("File Not Found", { status: 404 }); // whisper.cpp has no model list
  if (base && pathname.endsWith("/models")) {
    if (local) return port === "1234" ? list("qwen3-vl-8b", "gemma-4-12b", "text-embedding-nomic") : list("llama3.2:latest", "llava:7b");
    if (base.includes("anthropic")) return list("claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5");
    if (base.includes("silkcompute")) return list("deepseek-v4.1-flash-1017-uncensored", "qwen3.5-72b", "qwen3-vl-30b", "whisper-large-v3");
    if (base.includes("openrouter") && G.__openrouter) return j({ data: G.__openrouter });
    if (base.includes("openrouter")) return url.includes("output_modalities=transcription") ? list("elevenlabs/scribe-v2", "mistralai/voxtral-mini-transcribe-3-0") : list("anthropic/claude-haiku-5-5", "z-ai/glm-5.3");
    if (base.includes("together")) return j([{ id: "meta-llama/Llama-3.3-70B" }]); // a bare array
    return list("llama-3.3-70b", "whisper-large-v3", "whisper-large-v3-turbo");
  }
  if (!/^http:\/\/(127\.0\.0\.1|localhost):7999\//.test(url)) throw new Error(`the mock doesn't fake ${new URL(url).host}, and never goes online`);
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
    if (p.op === 6) { // resume after /drop: replay what was missed, like Discord does
      const held: unknown[] = G.__ws?.held ?? [];
      G.__ws = this;
      setTimeout(() => {
        this.push({ op: 0, t: "RESUMED", s: ++seq, d: {} });
        for (const e of held) this.push(e);
      }, 20);
    }
    if (p.op === 3) (G.__presence ??= []).push(p.d.status);
    if (p.op === 1) setTimeout(() => this.push({ op: 11, d: null, s: null, t: null }), 5);
  }
  close() {
    this.readyState = 3;
  }
}
G.WebSocket = FakeWS;

/** Attachments, embeds and stickers shaped like Discord's. */
function mediaOf(q: URLSearchParams, id: string) {
  const name = q.get("expired") ? "expired" : "x";
  const file = (filename: string, content_type: string, more: object) => {
    const path = `attachments/1/${id}/${name}-${filename}`;
    return { id: `5${id}`, filename, content_type, size: Number(q.get("size") ?? 1000), url: `https://cdn.discordapp.com/${path}?ex=1`, proxy_url: `https://media.discordapp.net/${path}?ex=1`, ...more };
  };
  const ext = "https://images-ext-1.discordapp.net/external";
  return {
    flags: q.get("voice") ? 1 << 13 : 0,
    timestamp: new Date().toISOString(),
    attachments: [
      ...(q.get("voice") ? [file("voice-message.ogg", "audio/ogg", { duration_secs: Number(q.get("voice")), waveform: "AAAA" })] : []),
      ...(q.get("image") ? [file("meme.png", "image/png", { width: 3136, height: 1000 })] : []),
      ...(q.get("video") ? [file("clip.mp4", "video/mp4", { width: 640, height: 480 })] : []),
    ],
    embeds: q.get("gif") ? [{ type: "gifv", url: `https://tenor.com/view/scream-${id}`, thumbnail: { url: "https://media.tenor.com/a.png", proxy_url: `${ext}/${name}/a.png`, width: 400, height: 300 }, video: { url: "https://media.tenor.com/a.mp4", proxy_url: `${ext}/${name}/a.mp4` } }] : [],
    ...(q.get("sticker") ? { sticker_items: [{ id: `6${id}`, name: "wave", format_type: Number(q.get("sticker")) }] } : {}),
  };
}

/** A message from someone else, delivered over the fake gateway before this returns. The tests call it directly: over HTTP, a slow
 *  round trip could let a model answer land between two messages the test meant to arrive together. */
G.__fire = (q: URLSearchParams) => {
  const author = USERS[q.get("from") ?? "bob"] ?? USERS.bob;
  const mention = q.get("mention") === "1";
  const reply = q.get("reply") === "1";
  const channel = q.get("channel") ?? "general";
  const myLast = history.find((m) => m.author.id === ME.id && m.channel_id === (CHANNELS[channel] ?? GENERAL));
  const id = String(nextId++);
  const msg = {
    id,
    channel_id: CHANNELS[channel] ?? GENERAL,
    ...(channel === "dm" ? {} : { guild_id: GUILD, member: { nick: q.get("nick") } }),
    author,
    content: (mention ? `<@${ME.id}> ` : "") + (q.get("text") ?? "bro what's the best roblox game"),
    mentions: mention ? [ME] : [],
    type: reply ? 19 : 0,
    ...(reply && myLast ? { mentions: [ME], referenced_message: myLast, message_reference: { message_id: myLast.id } } : {}),
    ...mediaOf(q, id),
  };
  const late = q.get("late") ? msg.embeds : null;
  if (late) msg.embeds = [];
  history.unshift(msg);
  // a copy, like on the wire: what the app does to it can't change the history
  G.__ws?.push({ op: 0, t: "MESSAGE_CREATE", s: ++seq, d: structuredClone(msg) });
  if (late) setTimeout(() => (msg.embeds = late), 600);
  return id;
};

createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  if (u.pathname === "/fire") {
    res.end(JSON.stringify({ fired: G.__fire(u.searchParams) }));
    return;
  }
  if (u.pathname === "/say") {
    const channel = u.searchParams.get("channel") ?? "general";
    const msg = { id: String(nextId++), channel_id: CHANNELS[channel] ?? GENERAL, ...(channel === "dm" ? {} : { guild_id: GUILD }), author: ME, content: u.searchParams.get("text"), nonce: String(nextId), type: 0, timestamp: new Date().toISOString() };
    history.unshift(msg);
    G.__ws?.push({ op: 0, t: "MESSAGE_CREATE", s: ++seq, d: structuredClone(msg) });
    res.end(JSON.stringify({ fired: msg.id }));
    return;
  }
  if (u.pathname === "/delete") {
    const ids = (u.searchParams.get("ids") ?? u.searchParams.get("id") ?? "").split(",");
    const [first] = history.filter((m) => ids.includes(m.id));
    for (const id of ids) history.splice(history.findIndex((m) => m.id === id), 1);
    G.__ws?.push(ids.length > 1 ? { op: 0, t: "MESSAGE_DELETE_BULK", s: ++seq, d: { ids, channel_id: first.channel_id } } : { op: 0, t: "MESSAGE_DELETE", s: ++seq, d: { id: ids[0], channel_id: first.channel_id } });
    res.end("{}");
    return;
  }
  if (u.pathname === "/drop") {
    const ws = G.__ws;
    G.__ws = { held: [] as unknown[], push(e: unknown) { this.held.push(e); } }; // nobody's connected: keep it for the resume
    ws?.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "dropped" }));
    res.end("{}");
    return;
  }
  if (u.pathname === "/edit") {
    const msg = history.find((m) => m.id === u.searchParams.get("id"));
    msg.content = u.searchParams.get("text");
    msg.edited_timestamp = new Date().toISOString();
    G.__ws?.push({ op: 0, t: "MESSAGE_UPDATE", s: ++seq, d: structuredClone(msg) });
    res.end("{}");
    return;
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ sent, patched, removed, reactions, summaries, typing, lastPrompt: prompts.at(-1) ?? null, promptCount: prompts.length, modelFetches, stt, captions, downloads, requests }, null, 2));
}).listen(7999, "127.0.0.1", () => console.log("  [mock] Discord and every AI provider are fake. Token: good-token. Inject messages via http://127.0.0.1:7999/fire"));
