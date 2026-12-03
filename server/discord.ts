// Minimal Discord user-account client: REST + gateway, zero dependencies (Node 22+ has fetch and WebSocket built in).
import { EventEmitter } from "node:events";

const API = "https://discord.com/api/v10";
const GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

export interface DUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
  bot?: boolean;
}

export interface DAttachment {
  id: string;
  filename: string;
  content_type?: string;
  size?: number;
  url?: string;
  proxy_url?: string;
  width?: number | null;
  height?: number | null;
  duration_secs?: number; // voice messages; set by the sender's client
}

interface DEmbedMedia {
  url?: string;
  proxy_url?: string;
  width?: number;
  height?: number;
}
export interface DEmbed {
  type?: string;
  url?: string;
  thumbnail?: DEmbedMedia;
  video?: DEmbedMedia;
}

export interface DMessage {
  id: string;
  channel_id: string;
  guild_id?: string;
  author: DUser;
  content: string;
  member?: { nick?: string | null }; // author's server profile, gateway only
  mentions?: (DUser & { member?: { nick?: string | null } })[];
  attachments?: DAttachment[];
  embeds?: DEmbed[];
  sticker_items?: { id: string; name: string; format_type: number }[]; // 1 PNG, 2 APNG, 3 Lottie, 4 GIF
  flags?: number;
  timestamp?: string;
  referenced_message?: DMessage | null;
  type?: number;
  nonce?: string | number;
}

export interface DChannel {
  id: string;
  type: number;
  name?: string | null;
  parent_id?: string | null;
  position?: number;
  recipients?: DUser[];
  last_message_id?: string | null;
}

export interface DGuild {
  id: string;
  name: string;
  icon: string | null;
}

export class DiscordError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const displayName = (u: DUser) => u.global_name || u.username;
/** Every name people might call this user by, display name first. */
export const allNames = (u: DUser, member?: { nick?: string | null }) => [...new Set([displayName(u), u.username, member?.nick].filter((n): n is string => !!n))];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface GatewayPacket {
  op: number;
  d: any;
  s: number | null;
  t: string | null;
}

/**
 * Events:
 *  "status"  (state: "connecting" | "ready" | "resumed" | "reconnecting" | "closed")
 *  "message" (DMessage)
 *  "edit"    (DMessage, only the fields Discord sent)
 *  "delete"  (channelId, messageIds)
 *  "fatal"   (Error)   token rejected etc; client stops reconnecting
 */
export class DiscordClient extends EventEmitter {
  user: DUser | null = null;
  private token: string;
  private ws: WebSocket | null = null;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private hbAcked = true;
  private stopped = false;
  private nonces = new Set<string>(); // of what this app sent lately

  constructor(token: string) {
    super();
    this.token = token.trim().replace(/^"|"$/g, "");
  }

  // ---------- REST ----------
  async rest<T>(method: string, path: string, body?: unknown, attempt = 0, maySend: () => boolean = () => true): Promise<T> {
    if (!maySend()) throw new Error("Stopped before sending"); // also after waiting out a rate limit
    const headers: Record<string, string> = { Authorization: this.token, "User-Agent": UA };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

    if (res.status === 429 && attempt < 4) {
      const j = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await sleep((j.retry_after ?? 1) * 1000 + 250);
      return this.rest<T>(method, path, body, attempt + 1, maySend);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try {
        msg = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {}
      throw new DiscordError(res.status, `${method} ${path} → ${msg.startsWith(String(res.status)) ? msg : `${res.status}: ${msg}`}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  me = () => this.rest<DUser>("GET", "/users/@me");
  guilds = () => this.rest<DGuild[]>("GET", "/users/@me/guilds");
  guildChannels = (guildId: string) => this.rest<DChannel[]>("GET", `/guilds/${guildId}/channels`);
  dms = () => this.rest<DChannel[]>("GET", "/users/@me/channels");
  channel = (id: string) => this.rest<DChannel>("GET", `/channels/${id}`);
  messages = (channelId: string, limit: number, before?: string) =>
    this.rest<DMessage[]>("GET", `/channels/${channelId}/messages?limit=${Math.min(100, Math.max(1, limit))}${before ? `&before=${before}` : ""}`);
  pins = async (channelId: string) => (await this.rest<{ items?: { message: DMessage }[] }>("GET", `/channels/${channelId}/messages/pins`)).items?.map((i) => i.message) ?? [];
  typing = (channelId: string) => this.rest<void>("POST", `/channels/${channelId}/typing`);

  send(channelId: string, content: string, replyTo?: { messageId: string; guildId: string | null }, maySend?: () => boolean) {
    const nonce = String((BigInt(Date.now() - 1420070400000) << 22n) | BigInt(Math.floor(Math.random() * 2 ** 22)));
    this.nonces.add(nonce);
    if (this.nonces.size > 500) this.nonces.delete(this.nonces.values().next().value!);
    return this.rest<DMessage>("POST", `/channels/${channelId}/messages`, {
      content,
      nonce,
      tts: false,
      // Never let the model ping @everyone/@here/roles/users by accident. Replies still ping the replied-to person.
      allowed_mentions: { parse: [], replied_user: true },
      ...(replyTo
        ? { message_reference: { message_id: replyTo.messageId, channel_id: channelId, ...(replyTo.guildId ? { guild_id: replyTo.guildId } : {}), fail_if_not_exists: false } }
        : {}),
    }, 0, maySend);
  }

  edit(channelId: string, messageId: string, content: string, maySend?: () => boolean) {
    return this.rest<DMessage>("PATCH", `/channels/${channelId}/messages/${messageId}`, { content, allowed_mentions: { parse: [], replied_user: true } }, 0, maySend);
  }

  /** Did this app send it? Discord hands the nonce back, possibly before it answers the request. */
  sentHere = (m: DMessage) => this.nonces.has(String(m.nonce));
  /** `emoji`: a unicode emoji, or name:id for a custom one. */
  react = (channelId: string, messageId: string, emoji: string) => this.rest<void>("PUT", `/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`);
  delete = (channelId: string, messageId: string) => this.rest<void>("DELETE", `/channels/${channelId}/messages/${messageId}`);

  // ---------- Gateway ----------
  /** Validates the token over REST, then opens the gateway. Resolves with your user. */
  async login(): Promise<DUser> {
    this.user = await this.me(); // throws a clear 401 if the token is bad
    this.stopped = false;
    this.open(GATEWAY);
    return this.user;
  }

  disconnect() {
    this.stopped = true;
    this.stopHeartbeat();
    try {
      this.ws?.close(1000, "bye");
    } catch {}
    this.ws = null;
    this.emit("status", "closed");
  }

  /** The account's status, everywhere. Only ever called while the owner has presence sync on. */
  setPresence(status: "online" | "idle" | "invisible") {
    this.sendOp(3, { since: 0, activities: [], status, afk: false });
  }

  /** Ask Discord to stream events for a guild channel (needed for big "lazy" guilds). */
  subscribe(guildId: string, channelId: string) {
    this.sendOp(14, { guild_id: guildId, typing: true, threads: true, activities: false, members: [], channels: { [channelId]: [[0, 99]] } });
  }

  private open(url: string) {
    this.emit("status", "connecting");
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      if (this.ws !== ws) return;
      try {
        this.onPacket(JSON.parse(String(ev.data)) as GatewayPacket);
      } catch (e) {
        console.error("[gateway] bad packet", e);
      }
    });
    ws.addEventListener("close", (ev) => {
      if (this.ws === ws) this.onClose(ev.code, ev.reason);
    });
    ws.addEventListener("error", () => {
      /* a close event always follows */
    });
  }

  private sendOp(op: number, d: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ op, d }));
  }

  private onPacket(p: GatewayPacket) {
    if (p.s != null) this.seq = p.s;
    switch (p.op) {
      case 10: {
        // HELLO
        const interval = p.d.heartbeat_interval as number;
        this.stopHeartbeat();
        this.hbAcked = true;
        setTimeout(() => this.beat(), Math.random() * interval);
        this.hbTimer = setInterval(() => this.beat(), interval);
        if (this.sessionId && this.seq != null) {
          this.sendOp(6, { token: this.token, session_id: this.sessionId, seq: this.seq });
        } else {
          this.sendOp(2, {
            token: this.token,
            capabilities: 0,
            properties: { os: "Windows", browser: "Chrome", device: "" },
            compress: false,
          });
        }
        break;
      }
      case 11:
        this.hbAcked = true;
        break;
      case 1:
        this.sendOp(1, this.seq);
        break;
      case 7: // server asks us to reconnect + resume
        this.ws?.close(4000, "reconnect requested");
        break;
      case 9: // invalid session; d = resumable?
        if (!p.d) {
          this.sessionId = null;
          this.seq = null;
        }
        setTimeout(() => this.ws?.close(4000, "invalid session"), 1000 + Math.random() * 4000);
        break;
      case 0:
        this.onDispatch(p.t ?? "", p.d);
        break;
    }
  }

  private onDispatch(t: string, d: any) {
    if (t === "READY") {
      this.sessionId = d.session_id;
      this.resumeUrl = d.resume_gateway_url ? `${d.resume_gateway_url}/?v=10&encoding=json` : null;
      if (d.user) this.user = d.user;
      this.emit("status", "ready");
    } else if (t === "RESUMED") {
      this.emit("status", "resumed");
    } else if (t === "MESSAGE_CREATE") {
      this.emit("message", d as DMessage);
    } else if (t === "MESSAGE_UPDATE") {
      this.emit("edit", d as DMessage);
    } else if (t === "MESSAGE_DELETE") {
      this.emit("delete", d.channel_id, [d.id]);
    } else if (t === "MESSAGE_DELETE_BULK") {
      this.emit("delete", d.channel_id, d.ids);
    }
  }

  private beat() {
    if (!this.hbAcked) {
      // zombie connection: no ACK since last beat
      this.ws?.close(4000, "heartbeat timeout");
      return;
    }
    this.hbAcked = false;
    this.sendOp(1, this.seq);
  }

  private stopHeartbeat() {
    if (this.hbTimer) clearInterval(this.hbTimer);
    this.hbTimer = null;
  }

  private onClose(code: number, reason: string) {
    this.stopHeartbeat();
    if (this.stopped) return;
    if (code === 4004 || (code >= 4010 && code <= 4014)) {
      this.stopped = true;
      this.emit("fatal", new Error(`Gateway closed ${code}${reason ? `: ${reason}` : ""} (bad token?)`));
      this.emit("status", "closed");
      return;
    }
    if (code === 4007 || code === 4009) {
      this.sessionId = null;
      this.seq = null;
    }
    this.emit("status", "reconnecting");
    const url = this.sessionId && this.resumeUrl ? this.resumeUrl : GATEWAY;
    setTimeout(() => {
      if (!this.stopped) this.open(url);
    }, 2000 + Math.random() * 2000);
  }
}
