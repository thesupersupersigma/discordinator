// discordinator — localhost control panel server. Run: node server/server.ts [--port 7171] [--no-open] [--dev]
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { levelsOf, listModels, scanLocal } from "./ai.ts";
import { channelLabel, Engine } from "./bot.ts";
import type { Alert, AppState, LogEntry, MemoryScope } from "../shared/types.ts";
import { applyPatch, cleanChannel, loadConfig, publicConfig, saveConfig, type Config } from "./config.ts";
import { allNames, DiscordClient, displayName, type DChannel } from "./discord.ts";
import { exportRun } from "./export.ts";
import { findFfmpeg } from "./ffmpeg.ts";
import { notify } from "./notify.ts";
import { deletePersona, listPersonas, savePersona } from "./persona.ts";
import { isProvider, missing, PROVIDERS, providerList, urlOf } from "./providers.ts";
import { listRuns, readRun, RunLog, tallyRun } from "./runs.ts";
import { deleteAll } from "./wipe.ts";

// ---------- CLI ----------
const args = process.argv.slice(2);
const hasFlag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, def: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
if (hasFlag("help") || hasFlag("h")) {
  console.log(`discordinator — let an AI reply in Discord as you

Usage: npm start -- [options]      (or: node server/server.ts [options])

  --port <n>     port to serve the panel on (default 7171, or $PORT)
  --no-open      don't open the browser automatically
  --dev          also trust the Vite dev server origin (localhost:5173); used by "npm run dev"
  --help         show this

Env vars (optional, override config.json): DISCORD_TOKEN, and <PROVIDER>_API_KEY for any cloud provider,
e.g. ANTHROPIC_API_KEY, SILK_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY`);
  process.exit(0);
}
const PORT = Number(opt("port", process.env.PORT ?? "7171"));
const HOST = "127.0.0.1"; // never expose your token-holding server to the LAN
const DEV = hasFlag("dev");
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS, ...(DEV ? ["localhost:5173", "127.0.0.1:5173"] : [])]);
const WEB_DIR = fileURLToPath(new URL("../dist/web/", import.meta.url));

// ---------- State ----------
let cfg: Config = loadConfig();
let dc: DiscordClient | null = null;
let gatewayState = "closed";
const sse = new Set<ServerResponse>();
const logRing: LogEntry[] = [];
const modelCache = new Map<string, { key: string; models: string[] }>(); // a new key or address invalidates its provider's entry

function broadcast(event: string, data: unknown) {
  if (event === "log") {
    logRing.push(data as LogEntry);
    if (logRing.length > 300) logRing.shift();
  } else if (event === "deleted") for (const l of logRing) if (l.msg && (data as string[]).includes(l.msg.id)) l.msg.deleted = true;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sse) res.write(payload);
}

const runs: RunLog = new RunLog((text) => engine.log("error", text));
const engine: Engine = new Engine(() => cfg, () => dc, (event, data) => {
  broadcast(event, data);
  if (event === "alert") notify((data as Alert).kind);
}, runs, (next) => {
  setCfg(next);
  broadcast("state", state());
});
const resumedRun = runs.resume();
const interrupted = runs.rec.recover();
void findFfmpeg().then((found) => {
  engine.media.ffmpeg = found;
  broadcast("state", state());
});
setInterval(() => engine.running && dc?.user && void engine.memory.tick(), 60_000);
setInterval(() => engine.scheduleTick(), 30_000);
if (resumedRun) engine.log("info", `run "${resumedRun}" is still active`);
if (interrupted) engine.log("warn", `${interrupted} recording${interrupted > 1 ? "s were" : " was"} still going when the app stopped: closed at the last activity, recording is off`);

function setCfg(next: Config) {
  runs.configChange(cfg, next);
  cfg = next;
  saveConfig(cfg);
}

function state(): AppState {
  return {
    config: publicConfig(cfg),
    providers: providerList(cfg),
    user: dc?.user ?? null,
    gateway: gatewayState,
    running: engine.running,
    drafts: [...engine.drafts.values()],
    live: engine.live(),
    ffmpeg: engine.media.ffmpeg,
  };
}

async function connectDiscord() {
  if (!cfg.discordToken) throw new Error("Paste your Discord token first");
  dc?.disconnect();
  const client = new DiscordClient(cfg.discordToken);
  client.on("status", (s: string) => {
    gatewayState = s;
    runs.rec.connection(s === "ready" || s === "resumed");
    broadcast("gateway", s);
    if (s === "ready" || s === "resumed") {
      engine.log("info", `gateway ${s} as ${client.user ? displayName(client.user) : "?"}`);
      for (const w of cfg.watched) if (w.guildId) client.subscribe(w.guildId, w.id);
      if (s === "ready") {
        engine.presenceSent = null; // a new session starts with the default status
        engine.scheduleTick();
      }
    } else if (s === "reconnecting") engine.log("warn", "gateway dropped, reconnecting…");
  });
  client.on("message", (m) => void engine.onMessage(m));
  client.on("edit", (m) => engine.onEdit(m));
  client.on("delete", (channelId, ids) => engine.onDelete(channelId, ids));
  client.on("fatal", (e: Error) => {
    engine.running = false;
    engine.log("error", e.message);
    broadcast("state", state());
  });
  dc = client;
  const user = await client.login();
  engine.log("info", `logged in as ${displayName(user)} (@${user.username})`);
  return user;
}

// ---------- HTTP helpers ----------
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, any>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error("Body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Blocks DNS-rebinding and cross-site requests so random websites can't drive your account. */
function trusted(req: IncomingMessage): boolean {
  if (!ALLOWED_HOSTS.has(req.headers.host ?? "")) return false;
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin.replace(/^https?:\/\//, ""))) return false;
  if (req.method !== "GET" && req.headers["x-dmcp"] !== "1") return false; // custom header forces a CORS preflight we never answer
  return true;
}

function needDc(): DiscordClient {
  if (!dc?.user) throw new Error("Not connected to Discord");
  return dc;
}

const TEXT_TYPES = new Set([0, 2, 5]); // text, voice (has text chat), announcement

function dmLabel(c: DChannel) {
  if (c.name) return c.name;
  return (c.recipients ?? []).map(displayName).join(", ") || "Unknown DM";
}

// ---------- Routes ----------
type Handler = (req: IncomingMessage, res: ServerResponse, params: string[]) => Promise<void> | void;
const routes: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/state$/, (_q, res) => json(res, 200, state())],

  ["GET", /^\/api\/events$/, (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`event: state\ndata: ${JSON.stringify(state())}\n\n`);
    res.write(`event: backlog\ndata: ${JSON.stringify(logRing)}\n\n`);
    sse.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      sse.delete(res);
    });
  }],

  ["POST", /^\/api\/config$/, async (req, res) => {
    const patch = await readBody(req);
    const next = applyPatch(cfg, patch);
    setCfg(next);
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/connect$/, async (req, res) => {
    const body = await readBody(req);
    if (typeof body.token === "string" && body.token.trim()) setCfg(applyPatch(cfg, { discordToken: body.token }));
    try {
      await connectDiscord();
    } catch (e) {
      dc?.disconnect();
      dc = null;
      throw e;
    }
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/disconnect$/, (_q, res) => {
    engine.running = false;
    dc?.disconnect();
    dc = null;
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["GET", /^\/api\/guilds$/, async (_q, res) => {
    const g = await needDc().guilds();
    json(res, 200, g.map((x) => ({ id: x.id, name: x.name, icon: x.icon ? `https://cdn.discordapp.com/icons/${x.id}/${x.icon}.png?size=64` : null })));
  }],

  ["GET", /^\/api\/guilds\/(\d+)\/channels$/, async (_q, res, [guildId]) => {
    const all = await needDc().guildChannels(guildId);
    const cats = new Map(all.filter((c) => c.type === 4).map((c) => [c.id, c]));
    const pos = (c?: DChannel) => c?.position ?? 0;
    const list = all
      .filter((c) => TEXT_TYPES.has(c.type))
      .sort((a, b) => {
        const ca = a.parent_id ? cats.get(a.parent_id) : undefined;
        const cb = b.parent_id ? cats.get(b.parent_id) : undefined;
        return (ca ? pos(ca) + 1 : 0) - (cb ? pos(cb) + 1 : 0) || (a.type === 2 ? 1 : 0) - (b.type === 2 ? 1 : 0) || pos(a) - pos(b);
      })
      .map((c) => ({ id: c.id, name: c.name ?? "?", type: c.type, category: c.parent_id ? cats.get(c.parent_id)?.name ?? null : null }));
    json(res, 200, list);
  }],

  ["GET", /^\/api\/dms$/, async (_q, res) => {
    const list = await needDc().dms();
    const key = (c: DChannel) => BigInt(c.last_message_id ?? "0");
    list.sort((a, b) => (key(b) > key(a) ? 1 : key(b) < key(a) ? -1 : 0));
    json(res, 200, list.filter((c) => c.type === 1 || c.type === 3).map((c) => ({ id: c.id, name: dmLabel(c), type: c.type })));
  }],

  ["POST", /^\/api\/watch$/, async (req, res) => {
    const { channel, on } = await readBody(req);
    const clean = cleanChannel(channel);
    const rest = cfg.watched.filter((x) => x.id !== clean.id);
    setCfg({ ...cfg, watched: on ? [...rest, clean] : rest });
    if (on) {
      engine.log("info", `watching ${channelLabel(clean)}`);
      if (clean.guildId && dc) dc.subscribe(clean.guildId, clean.id);
    } else engine.log("info", `stopped watching ${channelLabel(clean)}`);
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/run$/, async (req, res) => {
    const { running } = await readBody(req);
    if (running) {
      needDc();
      const why = missing(cfg, cfg.provider) ?? (cfg.model ? null : "Pick a model first");
      if (why) throw new Error(why);
      if (!cfg.watched.length) throw new Error("Pick at least one channel to watch");
    }
    engine.running = !!running;
    engine.log("info", engine.running ? `▶ started (${cfg.trigger} trigger, ${cfg.sendMode} mode)` : "■ stopped");
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/record$/, async (req, res) => {
    const { channelId, on } = await readBody(req);
    if (typeof on !== "boolean") throw new Error("on must be true or false");
    const w = cfg.watched.find((x) => x.id === String(channelId));
    if (!w) throw new Error("Watch the channel first");
    if (on) runs.rec.start(w);
    else runs.rec.stop(w.id);
    engine.log("info", `${on ? "● recording" : "recording stopped in"} ${channelLabel(w)}`);
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["GET", /^\/api\/runs$/, (_q, res) => json(res, 200, listRuns())],

  ["POST", /^\/api\/runs\/start$/, async (req, res) => {
    const { name, notes } = await readBody(req);
    const me = needDc().user!;
    runs.start(String(name ?? ""), String(notes ?? ""), { id: me.id, names: allNames(me) }, cfg);
    engine.log("info", "experiment run started");
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/runs\/stop$/, (_q, res) => {
    engine.stopRun();
    engine.log("info", "experiment run stopped");
    broadcast("state", state());
    json(res, 200, state());
  }],

  ["POST", /^\/api\/runs\/([\w-]+)\/export$/, async (req, res, [id]) => {
    const { withText } = await readBody(req);
    json(res, 200, { dir: exportRun(id, withText !== false) });
  }],

  ["GET", /^\/api\/runs\/([\w-]+)\/summary$/, (_q, res, [id]) => json(res, 200, tallyRun(readRun(id)).summary())],

  ["POST", /^\/api\/alerts\/([\w-]+)\/(dismiss|takeover|pause|resume)$/, (_q, res, [id, action]) => {
    engine.handleAlert(id, action as "dismiss" | "takeover" | "pause" | "resume");
    json(res, 200, state());
  }],

  ["POST", /^\/api\/kill\/(all|channel|user)$/, async (req, res, [scope]) => {
    const { id, name, on } = await readBody(req);
    if (typeof on !== "boolean") throw new Error("on must be true or false");
    if (scope !== "all" && !/^\d+$/.test(String(id))) throw new Error("Bad id");
    if (scope === "all") engine.killAll(on);
    else if (scope === "user") engine.killUser({ id: String(id), name: String(name ?? "?").slice(0, 100) }, on);
    else if (on) engine.killChannel(String(id));
    else engine.resumeChannel(String(id));
    json(res, 200, state());
  }],

  ["GET", /^\/api\/memory$/, (_q, res) => json(res, 200, engine.memory.list())],

  ["POST", /^\/api\/memory\/(servers|dms)\/(\d+)\/(refresh|edit|forget|self)$/, async (req, res, [kind, id, what]) => {
    const { person, key, text, facts } = await readBody(req);
    const k = kind as MemoryScope["kind"];
    const who = person ? String(person) : null;
    if (what === "refresh") await engine.memory.refresh(k, id);
    else if (what === "forget") engine.memory.forget(k, id, who);
    else if (what === "self") engine.memory.setSelf(k, id, facts);
    else engine.memory.edit(k, id, who, String(key), text === null ? null : String(text));
    json(res, 200, engine.memory.list());
  }],

  ["POST", /^\/api\/memory\/(servers|dms)\/(\d+)\/delete$/, (_q, res, [kind, id]) => json(res, 200, engine.memory.eraseScope(kind as MemoryScope["kind"], id))],

  ["POST", /^\/api\/runs\/([\w-]+)\/delete$/, (_q, res, [id]) => json(res, 200, runs.remove(id))],

  ["POST", /^\/api\/media-cache\/delete$/, (_q, res) => {
    const gone = engine.media.wipe();
    broadcast("state", state());
    json(res, 200, gone);
  }],

  ["POST", /^\/api\/data\/delete$/, async (req, res) => {
    const { confirm, secrets, settings, personas } = await readBody(req);
    if (typeof confirm !== "string" || confirm.trim().toLowerCase() !== "delete") throw new Error("Type delete to confirm");
    const { wiped, cfg: next } = await deleteAll(engine, () => cfg, { secrets: secrets === true, settings: settings === true, personas: personas === true });
    if (secrets === true) {
      dc?.disconnect();
      dc = null;
      modelCache.clear(); // its entries hold the key they were loaded with
    }
    setCfg(next);
    logRing.length = 0;
    broadcast("backlog", logRing);
    engine.log("info", "all data deleted");
    broadcast("state", state());
    json(res, 200, wiped);
  }],

  ["GET", /^\/api\/personas$/, (_q, res) => json(res, 200, listPersonas())],

  ["POST", /^\/api\/personas\/(save|delete)$/, async (req, res, [what]) => {
    const { name, text } = await readBody(req);
    if (what === "save") {
      savePersona(name, text);
      void engine.memory.recheckSelf(String(name).trim()).then(
        () => broadcast("state", state()), // the Memory card reloads on it
        (e: Error) => engine.log("warn", `couldn't check what the account said about itself against the edited persona: ${e.message}`),
      );
    } else {
      deletePersona(String(name));
      setCfg({ ...cfg, personas: Object.fromEntries(Object.entries(cfg.personas).filter(([, n]) => n !== name)) });
      broadcast("state", state());
    }
    json(res, 200, listPersonas());
  }],

  ["POST", /^\/api\/dont-remember$/, async (req, res) => {
    const { id, name, on } = await readBody(req);
    if (typeof on !== "boolean" || !/^\d+$/.test(String(id))) throw new Error("Bad request");
    engine.dontRemember({ id: String(id), name: String(name ?? "?").slice(0, 100) }, on);
    json(res, 200, state());
  }],

  ["POST", /^\/api\/reply-now$/, async (req, res) => {
    const { channelId } = await readBody(req);
    needDc();
    void engine.replyNow(String(channelId)).catch((e) => engine.log("error", (e as Error).message));
    json(res, 200, { ok: true });
  }],

  ["POST", /^\/api\/messages\/(\d+)\/delete$/, async (req, res, [id]) => {
    const { burst } = await readBody(req);
    json(res, 200, { deleted: await engine.deleteMessage(id, burst === true) });
  }],

  ["POST", /^\/api\/drafts\/([\w-]+)\/send$/, async (req, res, [id]) => {
    const { parts } = await readBody(req);
    await engine.sendDraft(id, parts);
    json(res, 200, { ok: true });
  }],

  ["POST", /^\/api\/drafts\/([\w-]+)\/discard$/, (_q, res, [id]) => {
    engine.discardDraft(id);
    json(res, 200, { ok: true });
  }],

  ["GET", /^\/api\/models$/, async (req, res) => {
    const q = new URL(req.url ?? "", "http://x").searchParams;
    const of = q.get("of");
    if (!isProvider(of)) throw new Error("Whose models?");
    const stt = q.has("stt");
    const key = `${urlOf(cfg, of)} ${cfg.providerKeys[of]}`;
    let hit = modelCache.get(`${of} ${stt}`);
    if (hit?.key !== key || q.get("refresh")) {
      hit = { key, models: await listModels(cfg, of, stt) };
      modelCache.set(`${of} ${stt}`, hit);
    }
    json(res, 200, hit.models);
  }],

  ["GET", /^\/api\/reasoning$/, async (req, res) => {
    const q = new URL(req.url ?? "", "http://x").searchParams;
    const of = q.get("of");
    const model = q.get("model") ?? "";
    if (!isProvider(of)) throw new Error("Whose model?");
    if (PROVIDERS[of].listsReasoning && !levelsOf(cfg, of, model).length) await listModels(cfg, of, false).catch(() => {}); // the model picker shows that error
    json(res, 200, levelsOf(cfg, of, model));
  }],

  ["POST", /^\/api\/scan-local$/, async (req, res) => json(res, 200, await scanLocal((await readBody(req)).host))],

  ["POST", /^\/api\/test-ai$/, async (_q, res) => {
    const { text } = await engine.complete(cfg, {
      provider: cfg.provider,
      model: cfg.model,
      maxTokens: Math.max(100, cfg.maxTokens),
      system: "You are a quick connectivity test.",
      user: "Say hi in under 10 words, in a funny way.",
    });
    if (!text.trim()) throw new Error("The model answered nothing. If it thinks, raise “Max reply tokens”");
    json(res, 200, { text });
  }],
];

// ---------- Static React build (dist/web) ----------
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function serveStatic(urlPath: string, res: ServerResponse) {
  if (!existsSync(WEB_DIR + "index.html")) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(DEV ? "Dev mode: open http://localhost:5173 (Vite) instead." : "Panel not built yet. Run `npm start` (it builds first) or `npm run build`.");
    return;
  }
  let file = normalize(WEB_DIR + decodeURIComponent(urlPath).replace(/^\/+/, ""));
  if (!file.startsWith(normalize(WEB_DIR)) ) file = WEB_DIR + "index.html"; // path traversal guard
  if (!existsSync(file) || statSync(file).isDirectory()) file = WEB_DIR + "index.html"; // SPA fallback
  const ext = extname(file);
  res.writeHead(200, {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Cache-Control": file.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : "no-store",
  });
  res.end(readFileSync(file));
}

const server = createServer(async (req, res) => {
  try {
    if (!trusted(req)) return json(res, 403, { error: "Forbidden (only http://localhost:" + PORT + " may use this panel)" });
    const path = (req.url ?? "/").split("?")[0];
    for (const [method, re, handler] of routes) {
      const m = path.match(re);
      if (m && req.method === method) return await handler(req, res, m.slice(1));
    }
    if (req.method === "GET" && !path.startsWith("/api/")) return serveStatic(path, res);
    json(res, 404, { error: "Not found" });
  } catch (e) {
    engine.log("error", `${req.method} ${(req.url ?? "").split("?")[0]}: ${(e as Error).message}`);
    if (!res.headersSent) json(res, 500, { error: (e as Error).message });
  }
});

server.listen(PORT, HOST, async () => {
  const url = DEV ? "http://localhost:5173" : `http://localhost:${PORT}`;
  console.log(`\n  discordinator running → ${url}${DEV ? `  (API on :${PORT})` : ""}\n  (Ctrl+C to quit)\n`);
  if (cfg.discordToken) {
    connectDiscord()
      .then(() => broadcast("state", state()))
      .catch((e) => engine.log("error", `auto-connect failed: ${(e as Error).message}`));
  }
  if (!hasFlag("no-open") && !DEV) {
    const [cmd, cmdArgs] =
      process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    spawn(cmd as string, cmdArgs as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
});

server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    console.error(`
  ✖ Port ${PORT} is already in use, probably by an older discordinator that's still running.
    That old server would keep serving the panel with outdated code, so stop it first:
      • close the other terminal running it (or press Ctrl+C there), or
      • PowerShell:  Get-NetTCPConnection -LocalPort ${PORT} -State Listen | % { Stop-Process -Id $_.OwningProcess }
    Or run this one on another port:  npm start -- --port ${PORT + 1}
`);
    process.exit(1);
  }
  throw e;
});

process.on("SIGINT", () => {
  dc?.disconnect();
  process.exit(0);
});
