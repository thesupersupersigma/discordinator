// Types shared by the server and the React panel. No runtime code, no Node imports.

export type ProviderId = "anthropic" | "silk";
export type TriggerMode = "mention" | "all" | "manual";
export type SendMode = "auto" | "draft";
export type StopReason = "kill" | "pause" | "takeover"; // the owner's switch | people pressed it | the owner took over
export type LogLevel = "info" | "warn" | "error" | "in" | "out" | "ai";

// ---------- experiment runs ----------
export type SuspicionLevel = "hint" | "question" | "accusation" | "probe";
export type EventType =
  | "message_in" | "message_out" | "suspicion" | "pause" | "resume" | "alert" | "takeover" | "guardrail" | "config_change" | "run_start" | "run_end";

export interface RunInfo {
  id: string;
  name: string;
  notes: string;
  startedAt: number;
  endedAt: number | null;
}

/** Numbers only, no ids or names, so it can go into an export as is. */
export interface RunSummary {
  lengthMs: number;
  messagesIn: number;
  messagesOut: number;
  people: number; // pinged it, replied to it or DMed it
  repeatPeople: number; // did so more than once
  repliesToIt: number;
  suspicion: Record<SuspicionLevel, number>;
  firstMs: Record<SuspicionLevel | "pause", number | null>; // since the run started
  suspicionByDay: Record<string, Record<SuspicionLevel, number>>;
  promptVersions: { hash: string; firstUsed: number; messages: number }[];
}

export interface TimelineItem {
  t: number;
  level: SuspicionLevel;
  rule: string;
  name: string;
}

export interface LiveRun extends RunInfo {
  summary: RunSummary;
  timeline: TimelineItem[];
}

export interface Person {
  id: string;
  name: string;
}

/** Everything that changes with each message; pushed as one SSE event. */
export interface Live {
  run: LiveRun | null;
  alerts: Alert[];
  people: Person[]; // recently active, newest first
}

/** Needs the owner's eyes. Kept in memory only. */
export interface Alert {
  id: string;
  t: number;
  kind: "pressing" | "crisis" | "minor" | "dm" | "filter";
  user: Person | null; // who it's about; offers their kill switch
  channelId: string;
  channelLabel: string;
  reason: string;
  messages: { author: string; text: string }[];
}

export interface WatchedChannel {
  id: string;
  name: string;
  guildId: string | null; // null = DM / group DM
  guildName: string;
}

export interface Config {
  discordToken: string;
  anthropicKey: string;
  silkKey: string;
  provider: ProviderId;
  model: string;
  systemPrompt: string; // default, used by every model without its own prompt
  systemPrompts: Record<string, string>; // "<provider>:<model>" → prompt
  trigger: TriggerMode;
  sendMode: SendMode;
  cooldownSec: number;
  replyChance: number; // 0-100
  contextMessages: number;
  maxTokens: number;
  typingSim: boolean;
  replyAsReply: boolean;
  aiTag: string; // appended to every AI message; "" = off
  aiTagNewline: boolean; // put the tag on its own line (needed for Discord's "-# " subtext)
  ignoreBots: boolean;
  saveSecrets: boolean;
  slurFilter: boolean; // block the n-word (and dodges of it) in AI output
  blockedWords: string; // extra blocked words, one per line or comma-separated
  suspicionKeywords: string; // extra words that count as a hint, one per line or comma-separated
  pressRepeat: number; // one person bringing up bot/AI this many times → pause + alert
  pressPeople: number; // …or this many different people…
  pressWindowMin: number; // …within this many minutes
  detectMinors: boolean; // alert when someone says they're under 18
  dmsInRuns: boolean; // answer DMs while a run is active
  killAll: boolean; // global kill switch
  killedUsers: Person[]; // the AI never answers these people
  stoppedChannels: Record<string, StopReason>; // channel id → why the AI stays out of it
  watched: WatchedChannel[];
}

export type SecretKey = "discordToken" | "anthropicKey" | "silkKey";
export type PublicConfig = Omit<Config, SecretKey> & { has: Record<SecretKey, boolean> };

export interface ProviderInfo {
  label: string;
  defaultModel: string;
  keyField: "anthropicKey" | "silkKey";
}

export interface Draft {
  id: string;
  channelId: string;
  channelLabel: string;
  replyTo: string | null;
  replyToText: string | null;
  answers: string[]; // ids of the people this answers
  held: boolean; // crisis topic: only the owner can send it
  content: string;
  createdAt: number;
}

export interface LogEntry {
  t: number;
  level: LogLevel;
  text: string;
}

export interface MeUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

export interface AppState {
  config: PublicConfig;
  providers: Record<ProviderId, ProviderInfo>;
  user: MeUser | null;
  gateway: string;
  running: boolean;
  drafts: Draft[];
  live: Live;
}

export interface GuildInfo {
  id: string;
  name: string;
  icon: string | null;
}

export interface ChannelInfo {
  id: string;
  name: string;
  type: number; // 0 text, 2 voice, 5 announcement, 1 DM, 3 group DM
  category?: string | null;
}
