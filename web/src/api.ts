import { useEffect, useRef, useState } from "react";
import type { Alert, AppState, ChannelInfo, Deleted, Draft, GuildInfo, Live, LocalServer, LogEntry, MemoryScope, Part, Person, Persona, SelfFact, ProviderId, ReasoningLevel, RunInfo, RunSummary, WatchedChannel, Wiped } from "../../shared/types.ts";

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
  record: (channelId: string, on: boolean) => call<AppState>("/api/record", { channelId, on }),
  replyNow: (channelId: string) => call<{ ok: true }>("/api/reply-now", { channelId }),
  sendDraft: (id: string, parts: Part[]) => call<{ ok: true }>(`/api/drafts/${id}/send`, { parts }),
  deleteMessage: (id: string, burst: boolean) => call<{ deleted: number }>(`/api/messages/${id}/delete`, { burst }),
  discardDraft: (id: string) => call<{ ok: true }>(`/api/drafts/${id}/discard`, {}),
  alert: (id: string, action: "dismiss" | "takeover" | "pause" | "resume") => call<AppState>(`/api/alerts/${id}/${action}`, {}),
  kill: (scope: "all" | "channel" | "user", on: boolean, who?: { id: string; name?: string }) => call<AppState>(`/api/kill/${scope}`, { id: who?.id, name: who?.name, on }),
  runs: () => call<RunInfo[]>("/api/runs"),
  startRun: (name: string, notes: string) => call<AppState>("/api/runs/start", { name, notes }),
  stopRun: () => call<AppState>("/api/runs/stop", {}),
  runSummary: (id: string) => call<RunSummary>(`/api/runs/${id}/summary`),
  exportRun: (id: string, withText: boolean) => call<{ dir: string }>(`/api/runs/${id}/export`, { withText }),
  models: (of: ProviderId, stt: boolean, refresh: boolean) => call<string[]>(`/api/models?of=${of}${stt ? "&stt=1" : ""}${refresh ? "&refresh=1" : ""}`),
  reasoning: (of: ProviderId, model: string) => call<ReasoningLevel[]>(`/api/reasoning?of=${of}&model=${encodeURIComponent(model)}`),
  memory: () => call<MemoryScope[]>("/api/memory"),
  refreshMemory: (s: MemoryScope) => call<MemoryScope[]>(`/api/memory/${s.kind}/${s.id}/refresh`, {}),
  editMemory: (s: MemoryScope, person: string | null, key: string, text: string | null) => call<MemoryScope[]>(`/api/memory/${s.kind}/${s.id}/edit`, { person, key, text }),
  forget: (s: MemoryScope, person: string | null) => call<MemoryScope[]>(`/api/memory/${s.kind}/${s.id}/forget`, { person }),
  setSelf: (s: MemoryScope, facts: SelfFact[]) => call<MemoryScope[]>(`/api/memory/${s.kind}/${s.id}/self`, { facts }),
  personas: () => call<Persona[]>("/api/personas"),
  savePersona: (name: string, text: string) => call<Persona[]>("/api/personas/save", { name, text }),
  deletePersona: (name: string) => call<Persona[]>("/api/personas/delete", { name }),
  dontRemember: (u: Person, on: boolean) => call<AppState>("/api/dont-remember", { ...u, on }),
  deleteAll: (confirm: string, secrets: boolean, settings: boolean, personas: boolean) => call<Wiped>("/api/data/delete", { confirm, secrets, settings, personas }),
  deleteScope: (s: MemoryScope) => call<Deleted>(`/api/memory/${s.kind}/${s.id}/delete`, {}),
  deleteRun: (id: string) => call<Deleted>(`/api/runs/${id}/delete`, {}),
  deleteMediaCache: () => call<Deleted>("/api/media-cache/delete", {}),
  scanLocal: (host: string) => call<LocalServer[]>("/api/scan-local", { host }),
  testAi: () => call<{ text: string }>("/api/test-ai", {}),
};

export type LogItem = LogEntry & { id: number };

/** Live state over Server-Sent Events. */
export function useLive(onAlert: (a: Alert) => void) {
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
    es.addEventListener("deleted", (e) => {
      const ids = JSON.parse(e.data) as string[];
      setLogs((l) => l.map((x) => (x.msg && ids.includes(x.msg.id) ? { ...x, msg: { ...x.msg, deleted: true } } : x)));
    });
    es.addEventListener("drafts", (e) => setState((s) => s && { ...s, drafts: JSON.parse(e.data) as Draft[] }));
    es.addEventListener("live", (e) => setState((s) => s && { ...s, live: JSON.parse(e.data) as Live }));
    es.addEventListener("alert", (e) => onAlert(JSON.parse(e.data) as Alert));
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

export const size = ({ files, bytes }: Deleted) => `${files} file${files === 1 ? "" : "s"}, ${bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(1)} MB`}`;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 3);
