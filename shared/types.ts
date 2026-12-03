// Types shared by the server and the React panel. No runtime code, no Node imports.

export type ProviderId = string; // a key of PROVIDERS in server/providers.ts
export type ReasoningLevel = "off" | "minimal" | "low" | "medium" | "high" | "max";
export type TriggerMode = "mention" | "all" | "manual";
export type SendMode = "auto" | "draft";
export type StopReason = "kill" | "pause" | "takeover"; // the owner's switch | people pressed it | the owner took over
export type LogLevel = "info" | "warn" | "error" | "in" | "out" | "ai";

// ---------- experiment runs ----------
export type SuspicionLevel = "hint" | "question" | "accusation" | "probe";
export type EventType =
  | "message_in" | "message_in_edit" | "message_out" | "message_out_manual" | "message_edit" | "message_delete" | "suspicion" | "pause" | "resume" | "alert" | "takeover" | "guardrail" | "media" | "config_change" | "run_start" | "run_end" | "schedule" | "lurk" | "reaction";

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
  partsPerReply: number | null; // average, counting what was really sent
  multiPartShare: number | null; // 0-1
  suspicion: Record<SuspicionLevel, number>;
  firstMs: Record<SuspicionLevel | "pause", number | null>; // since the run started
  suspicionByDay: Record<string, Record<SuspicionLevel, number>>;
  promptVersions: { hash: string; firstUsed: number; messages: number }[];
  lurk: { chimeIns: number; skips: number; messagesOut: number; reactions: number }; // compare detection with and without lurking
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
  recording: string[]; // channels with a recording going
  alerts: Alert[];
  people: Person[]; // recently active, newest first
  echoRisk: boolean; // the debug echo would post where people of the active run can read it
  mediaUsage: Record<string, MediaUsage>; // YYYY-MM-DD → what was used, last 7 days
}

/** Needs the owner's eyes. Kept in memory only. */
export interface Alert {
  id: string;
  t: number;
  kind: "pressing" | "question" | "crisis" | "minor" | "dm" | "filter" | "loop";
  user: Person | null; // who it's about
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
  providerKeys: Record<ProviderId, string>;
  providerUrls: Record<ProviderId, string>; // local and custom providers that aren't at their preset address
  plainHttp: Record<string, boolean>; // "host:port" outside the own network that the owner lets get plain http
  providerLabels: Record<ProviderId, string>; // names the owner gave the custom ones
  localTimeoutSec: number; // how long a local model may take to answer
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
  splitMessages: boolean; // a reply may be several messages in a row
  maxParts: number;
  autoSplit: boolean; // cut a long answer the model didn't split itself
  typingWpm: number; // how long the second message and later ones take to type
  typingJitter: number; // ± %
  humanTiming: boolean; // wait like a person would before answering: noticing it, then reading it
  noticeActive: [number, number]; // seconds to notice a message, when it spoke there in the last activeMin minutes (pings: half of this)
  noticeIdle: [number, number]; // …and when it didn't
  activeMin: number;
  readWpm: number; // reading speed for what it answers, and what it missed while away
  maxWaitSec: number; // noticing + reading never take longer than this
  schedule: boolean; // only answer on its own during these hours, in each server's persona timezone (or this PC's)
  scheduleGrid: string[]; // Monday first: 24 characters each, "1" = around that hour
  scheduleJitterMin: number; // every day the hours shift by up to ± this
  dayOffChance: number; // % chance a day is a day off
  awayMaxAgeMin: number; // pings while away are answered when back if they're no older than this
  presence: boolean; // set the account's status to match the schedule. Off: never touched
  lurk: string[]; // channels where it may chime in on its own and react
  lurkChance: number; // % per message, while the channel is active
  lurkReactChance: number; // % per message: only react, no message
  lurkMinMessages: number; // "active" = this many messages from 2+ people…
  lurkWindowMin: number; // …within this many minutes
  lurkEveryMin: number; // at most once per this many minutes per channel
  reactions: boolean; // the model may react with an emoji, in any reply
  allowEdits: boolean; // the model may edit a message it just sent
  ignoreBots: boolean;
  saveSecrets: boolean;
  debugEcho: "off" | "channel" | "same"; // post the activity log into Discord: to debugChannel, or where each thing happened
  debugChannel: WatchedChannel | null;
  debugLevel: "error" | "warn" | "info" | "all"; // and everything more important
  showThinking: boolean; // put what the model thought in the activity log; only ever there
  slurFilter: boolean; // block the n-word (and dodges of it) in AI output
  blockedWords: string; // extra blocked words, one per line or comma-separated
  suspicionKeywords: string; // extra words that count as a hint, one per line or comma-separated
  alertFirst: boolean; // alert on every bot question, accusation or probe, without pausing
  pressRepeat: number; // one person bringing up bot/AI this many times → pause + alert
  pressPeople: number; // …or this many different people…
  pressWindowMin: number; // …within this many minutes
  loopReplies: number; // loop breaker: someone answering the AI this many times in a row faster than a person could → pause + alert
  loopWindowMin: number; // …within this many minutes
  loopFastSec: number; // an answer slower than this is never "too fast"
  rateCap: number; // most AI messages per channel per 10 minutes, then pause + alert
  detectMinors: boolean; // alert when someone says they're under 18
  stopMinors: boolean; // put whoever says they're under 18 on the kill list
  minorBlockedWords: string; // blocked only while someone who said they're under 18 is in the chat
  screen: boolean; // a second model checks every reply before it goes out
  screenProvider: ProviderId;
  screenModel: string;
  dmsInRuns: boolean; // answer DMs while a run is active
  killAll: boolean; // global kill switch
  killedUsers: Person[]; // the AI never answers these people
  stoppedChannels: Record<string, StopReason>; // channel id → why the AI stays out of it
  watched: WatchedChannel[];
  media: boolean; // master toggle: understand pictures, GIFs, videos, voice messages, stickers
  mediaImages: boolean;
  mediaGifs: boolean;
  mediaVideos: boolean;
  mediaVoice: boolean; // voice messages and other audio files
  mediaStickers: boolean;
  mediaCap: number; // new items looked at per generation
  mediaMaxMB: number;
  mediaMaxSec: number; // longest voice message / video
  listenDelay: boolean; // a reply to a voice message waits until it could have been listened to
  sttProvider: ProviderId; // speech-to-text
  sttModel: string;
  visionProvider: ProviderId; // describes pictures for models that can't see them
  visionModel: string;
  profiles: boolean; // keep a profile of each watched server
  profilesOff: string[]; // servers whose profile the AI doesn't get
  notes: boolean; // keep notes on the people active in watched channels
  dontRemember: Person[]; // no notes on these people
  refreshHours: number;
  wipeNotes: boolean; // delete all notes on people when a run ends
  personas: Record<string, string>; // guild id, or "dm" for every DM → persona name
  memProvider: ProviderId; // writes the profiles and notes
  memModel: string;
  reasoning: Record<string, ReasoningLevel>; // "<provider>:<model>" → how much it thinks; unset = its own default
  noReasoning: Record<string, boolean>; // models that rejected the setting; picking a level tries again
  thinkingBudget: number; // tokens on top of a reply's, for models set to think
  visionCapable: Record<string, boolean>; // "<provider>:<model>" → send it the pictures themselves; unset = guessed from the id
}

/** Media work done on one day (local time). */
export interface MediaUsage {
  visionCalls: number;
  sttSec: number;
  reasoningTokens?: number; // missing in files from before it was counted
}

export type SecretKey = "discordToken" | "providerKeys";
export type PublicConfig = Omit<Config, SecretKey> & { has: { discordToken: boolean; providerKeys: Record<ProviderId, boolean> } };

/** One entry of the provider registry. Paths are added to `url`. */
export interface ProviderInfo {
  label: string;
  group: "cloud" | "local" | "custom"; // cloud: fixed address, needs a key. local and custom: editable address, key optional
  api?: "anthropic"; // Messages API with x-api-key; unset = OpenAI-compatible with a Bearer key
  url: string;
  docs: string; // where to get a key, or how to set it up
  hint?: string; // how to start it, shown when it isn't running
  lan?: string; // how to make it reachable from another PC
  model?: string; // picked when switching to it
  models?: string; // default /models
  modelsFallback?: string; // if that one is a 404
  stt?: string; // speech-to-text path; unset = it has none
  sttOnly?: boolean;
  sttModel?: string; // picked when switching to it
  sttModels?: string; // if speech-to-text models have a list of their own
  limit?: string; // what it calls max_tokens
  reasoning?: [RegExp, Partial<Record<ReasoningLevel, object | ((budget: number) => object)>>][]; // model → level → what's sent for it. Server only
  listsReasoning?: boolean; // its model list says which levels each model takes
}

/** A server the scan found. */
export interface LocalServer {
  url: string;
  providers: ProviderId[]; // whose preset port it is
  models: string[];
  locked: boolean; // wants a key
  plain: boolean; // its address needs the plain http opt-in
}

/** What's remembered about a person. */
export interface Note {
  id: string;
  name: string;
  auto: Record<string, string>; // section → what the model wrote
  hand: Record<string, string>; // …and what the owner wrote, which wins
}

/** A server's profile and the notes on people there; for a DM, only the notes. */
export interface MemoryScope extends Note {
  kind: "servers" | "dms";
  hours: number[];
  updatedAt: number; // 0 = never
  people: Note[];
  self: SelfFact[]; // what the account said about itself there
}

/** Something the account said about itself, so it never contradicts itself. */
export interface SelfFact {
  text: string;
  conflict: string | null; // how it contradicts the persona sheet, which wins: then it isn't given to the model
}

/** A persona sheet in data/personas/. */
export interface Persona {
  name: string;
  text: string;
}

/** What a delete got rid of. */
export interface Deleted {
  files: number;
  bytes: number;
}

/** What "Delete all data" got rid of. */
export interface Wiped extends Deleted {
  runs: number;
  recordings: number;
  servers: number; // and DMs
  people: number;
  drafts: number;
  personas: number;
}

/** One message of a reply. */
export interface Part {
  text: string;
  edit: string | null; // sent as `text`, changed to this shortly after
}

export interface Draft {
  id: string;
  channelId: string;
  channelLabel: string;
  replyTo: string | null;
  replyToText: string | null;
  answers: string[]; // ids of the people this answers
  held: boolean; // crisis topic: only the owner can send it
  parts: Part[]; // without the AI tag, that's added when it's sent
  createdAt: number;
}

export interface LogEntry {
  t: number;
  level: LogLevel;
  text: string;
  msg?: LogMessage;
  thinking?: string; // what a model thought, shown collapsed
}

/** The Discord message a log line is about. */
export interface LogMessage {
  id: string;
  by: "ai" | "you" | "them"; // you = typed by hand
  burst: string | null; // set when the reply has several messages
  tint: 0 | 1; // alternates per reply
  deleted: boolean;
}

export interface MeUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

export interface AppState {
  config: PublicConfig;
  providers: Record<ProviderId, ProviderInfo & { ready: boolean; own: boolean }>; // ready = nothing it needs is missing; own = it's at one of this PC's own addresses
  user: MeUser | null;
  gateway: string;
  running: boolean;
  drafts: Draft[];
  live: Live;
  ffmpeg: boolean; // found on PATH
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
