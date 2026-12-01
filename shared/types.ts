// Types shared by the server and the React panel. No runtime code, no Node imports.

export type ProviderId = "anthropic" | "silk";
export type TriggerMode = "mention" | "all" | "manual";
export type SendMode = "auto" | "draft";
export type LogLevel = "info" | "warn" | "error" | "in" | "out" | "ai";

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
