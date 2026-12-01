import { useEffect, useRef, useState } from "react";
import type { AppState, ChannelInfo, Draft, GuildInfo, LogEntry, WatchedChannel } from "../../shared/types.ts";

async function call<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit =
    body === undefined
      ? { headers: { "X-DMCP": "1" } }
      : { method: "POST", headers: { "Content-Type": "application/json", "X-DMCP": "1" }, body: JSON.stringify(body) };
  const res = await fetch(path, init);
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(j.error ?? res.statusText);
  return j as T;
}

export const api = {
  state: () => call<AppState>("/api/state"),
  config: (patch: Record<string, unknown>) => call<AppState>("/api/config", patch),
  connect: (token?: string) => call<AppState>("/api/connect", { token }),
  disconnect: () => call<AppState>("/api/disconnect", {}),
  guilds: () => call<GuildInfo[]>("/api/guilds"),
  channels: (guildId: string) => call<ChannelInfo[]>(`/api/guilds/${guildId}/channels`),
  dms: () => call<ChannelInfo[]>("/api/dms"),
  watch: (channel: WatchedChannel, on: boolean) => call<AppState>("/api/watch", { channel, on }),
  run: (running: boolean) => call<AppState>("/api/run", { running }),
  replyNow: (channelId: string) => call<{ ok: true }>("/api/reply-now", { channelId }),
  sendDraft: (id: string, content: string) => call<{ ok: true }>(`/api/drafts/${id}/send`, { content }),
  discardDraft: (id: string) => call<{ ok: true }>(`/api/drafts/${id}/discard`, {}),
  models: (refresh: boolean) => call<string[]>(`/api/models${refresh ? "?refresh=1" : ""}`),
  testAi: () => call<{ text: string }>("/api/test-ai", {}),
};

export type LogItem = LogEntry & { id: number };

/** Live state over Server-Sent Events. */
export function useLive() {
  const [state, setState] = useState<AppState | null>(null);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [online, setOnline] = useState(true);
  const nextId = useRef(0);

  useEffect(() => {
    const es = new EventSource("/api/events");
    const tag = (e: LogEntry): LogItem => ({ ...e, id: nextId.current++ });
    es.addEventListener("state", (e) => setState(JSON.parse(e.data) as AppState));
    es.addEventListener("backlog", (e) => setLogs((JSON.parse(e.data) as LogEntry[]).map(tag)));
    es.addEventListener("log", (e) => setLogs((l) => [...l.slice(-299), tag(JSON.parse(e.data) as LogEntry)]));
    es.addEventListener("drafts", (e) => setState((s) => s && { ...s, drafts: JSON.parse(e.data) as Draft[] }));
    es.addEventListener("gateway", (e) => setState((s) => s && { ...s, gateway: JSON.parse(e.data) as string }));
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    return () => es.close();
  }, []);

  return { state, setState, logs, setLogs, online };
}

export function avatarUrl(u: { id: string; avatar?: string | null }) {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 3);
