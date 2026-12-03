import { motion } from "motion/react";
import { AtSign, Brain, Siren, ShieldCheck, FlaskConical, Hand, MessagesSquare, PencilLine, RotateCcw, Send, SlidersHorizontal, Theater } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, SendMode, TriggerMode } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { DataCard } from "./DataCard.tsx";
import { DebugCard } from "./DebugCard.tsx";
import { MemoryCard } from "./MemoryCard.tsx";
import { PersonaCard } from "./PersonaCard.tsx";
import { ScheduleCard } from "./ScheduleCard.tsx";
import { LurkCard } from "./LurkCard.tsx";
import { MediaCard } from "./MediaCard.tsx";
import { ModelPicker, ReasoningPicker } from "./ModelPicker.tsx";
import { LocalScan, ProviderPicker, ProviderSetup, SavedKeys } from "./Providers.tsx";
import { Button, Card, Field, Segmented, Slider, Switch, useToast } from "./ui.tsx";

export function SettingsPanel({ state, onState }: { state: AppState; onState: (s: AppState) => void }) {
  const c = state.config;
  const toast = useToast();
  const set = async (patch: Record<string, unknown>) => {
    try {
      onState(await api.config(patch));
      if (patch.providerKeys) setKeyRev((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const [tag, setTag] = useState(c.aiTag);
  const [blocked, setBlocked] = useState(c.blockedWords);
  const [keyRev, setKeyRev] = useState(0); // bumped per saved key, so a replaced key reloads the model list
  const [testing, setTesting] = useState(false);
  useEffect(() => setTag(c.aiTag), [c.aiTag]);
  useEffect(() => setBlocked(c.blockedWords), [c.blockedWords]);
  const [minorBlocked, setMinorBlocked] = useState(c.minorBlockedWords);
  useEffect(() => setMinorBlocked(c.minorBlockedWords), [c.minorBlockedWords]);
  const [keywords, setKeywords] = useState(c.suspicionKeywords);
  useEffect(() => setKeywords(c.suspicionKeywords), [c.suspicionKeywords]);

  const provider = state.providers[c.provider];

  const test = async () => {
    setTesting(true);
    try {
      const { text } = await api.testAi();
      toast(`🤖 ${text}`, "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="settings">
      <Card title="Brain" icon={<Brain size={18} />} delay={0.05}>
        <ProviderPicker state={state} label="Provider" value={c.provider} onPick={(v) => set({ provider: v })} />
        <motion.div key={c.provider} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="stack">
          <ProviderSetup state={state} id={c.provider} set={set} />
          <ModelPicker key={`${provider.url} ${keyRev}`} of={c.provider} value={c.model} ready={provider.ready} onPick={(model) => set({ model })} />
          <ReasoningPicker state={state} of={c.provider} model={c.model} set={set} />
          <Button onClick={test} loading={testing} disabled={!provider.ready || !c.model}>
            <FlaskConical size={16} /> Test it
          </Button>
        </motion.div>
        {Object.values(c.reasoning).some((l) => l !== "off") && (
          <Slider label="Thinking budget" value={c.thinkingBudget} min={1024} max={32000} step={256} unit=" tokens" onCommit={(v) => set({ thinkingBudget: v })} hint="Added to the token limit of every model that's set to think, so that there's room left for the answer." />
        )}
        <Switch checked={c.showThinking} onChange={(v) => set({ showThinking: v })} label="Show thinking in the log" hint="Only here, folded up. A model's thinking is always cut out of what it answers." />
        <LocalScan state={state} set={set} />
        {[c.provider, c.visionProvider, c.sttProvider].some((id) => state.providers[id].group !== "cloud") && (
          <Slider label="Wait for local models" value={c.localTimeoutSec} min={10} max={290} step={10} unit="s" onCommit={(v) => set({ localTimeoutSec: v })} hint="They can take a while to answer, above all the first time." />
        )}
        <SavedKeys state={state} set={set} />
      </Card>

      <Card title="Personality" icon={<Theater size={18} />} delay={0.1}>
        <PromptEditor config={c} set={set} />
        <Field label="Tag on AI messages" hint="Optional. e.g. “🤖” gets appended to everything the AI sends.">
          <input value={tag} placeholder="(none)" onChange={(e) => setTag(e.target.value)} onBlur={() => tag !== c.aiTag && set({ aiTag: tag })} />
        </Field>
        <Switch
          checked={c.aiTagNewline}
          onChange={(v) => set({ aiTagNewline: v })}
          label="Put tag on its own line"
          hint={<>Needed for Discord formatting that only works at the start of a line, like <code>-# sent by ai</code> (small grey text).</>}
        />
        {tag && (
          <div className="tag-preview">
            <span className="hint">Preview</span>
            <div className="tag-preview-msg">
              lmao no way{c.aiTagNewline ? <br /> : " "}
              <TagPreview tag={tag} ownLine={c.aiTagNewline} />
            </div>
          </div>
        )}
      </Card>

      <PersonaCard state={state} set={set} />

      <Card title="Filter" icon={<ShieldCheck size={18} />} delay={0.125}>
        <Switch
          checked={c.slurFilter}
          onChange={(v) => set({ slurFilter: v })}
          label="Block the n-word"
          hint="Tells the model not to, and checks every reply (catches spacing, leetspeak and lookalike letters). A caught reply is retried once, then dropped."
        />
        <Field label="Extra blocked words" hint={<>One per line or comma-separated. Any AI reply containing one gets retried, then dropped. They match whole words (leetspeak too): <code>ass</code> doesn't catch “class”. Write <code>*ass*</code> to match it anywhere.</>}>
          <textarea rows={2} value={blocked} placeholder="(none)" onChange={(e) => setBlocked(e.target.value)} onBlur={() => blocked !== c.blockedWords && set({ blockedWords: blocked })} />
        </Field>
        <Field label="Blocked only around someone under 18" hint="Same rules, but only while someone in the chat has said they're under 18. The model is also told: nothing sexual, romantic or flirty.">
          <textarea rows={2} value={minorBlocked} placeholder="(none)" onChange={(e) => setMinorBlocked(e.target.value)} onBlur={() => minorBlocked !== c.minorBlockedWords && set({ minorBlockedWords: minorBlocked })} />
        </Field>
        <Switch checked={c.screen} onChange={(v) => set({ screen: v })} label="Screen every reply with a second model" hint="Each reply is checked first and only sent on a clear OK. Costs one more call per reply and adds a wait. A blocked reply is retried once, then dropped." />
        {c.screen && (
          <>
            <ProviderPicker state={state} label="Screened by" value={c.screenProvider} onPick={(v) => set({ screenProvider: v })} />
            {c.screenProvider !== c.provider && <ProviderSetup state={state} id={c.screenProvider} set={set} />}
            <ModelPicker key={`screen ${c.screenProvider} ${state.providers[c.screenProvider].url} ${keyRev}`} of={c.screenProvider} value={c.screenModel} ready={state.providers[c.screenProvider].ready} onPick={(m) => set({ screenModel: m })} />
          </>
        )}
      </Card>

      <MediaCard state={state} set={set} keyRev={keyRev} />

      <MemoryCard state={state} onState={onState} set={set} keyRev={keyRev} />

      <Card title="Alerts" icon={<Siren size={18} />} delay={0.14}>
        <Switch checked={c.detectMinors} onChange={(v) => set({ detectMinors: v })} label="Someone says they're under 18" hint="Alerts you. Their age is never saved." />
        <Switch checked={c.stopMinors} onChange={(v) => set({ stopMinors: v })} label="…and stop answering them" hint="Puts them on the kill list, also dropping a reply already being written. The alert has a button to keep answering them." />
        <Switch checked={c.dmsInRuns} onChange={(v) => set({ dmsInRuns: v })} label="Answer DMs during runs" hint="Off: the AI leaves DMs alone while a run is active, and alerts you." />
        <div className="hint">Always on: a reply to a possible crisis message waits in Drafts for you. Filter catches are alerted too while the filter is on.</div>
        <Switch checked={c.alertFirst} onChange={(v) => set({ alertFirst: v })} label="Alert me on the first question" hint="Banner, sound and notification when someone asks or says it's a bot. The channel isn't paused; the limits below still do that." />
        <Slider label="Pause when one person asks if it's a bot" value={c.pressRepeat} min={1} max={10} unit="×" onCommit={(v) => set({ pressRepeat: v })} />
        <Slider label="…or this many different people ask" value={c.pressPeople} min={1} max={10} onCommit={(v) => set({ pressPeople: v })} />
        <Slider label="…within" value={c.pressWindowMin} min={1} max={60} unit=" min" onCommit={(v) => set({ pressWindowMin: v })} />
        <Field label="Extra suspicion keywords" hint="One per line or comma-separated. Counted as hints when aimed at the account.">
          <textarea rows={2} aria-label="Extra suspicion keywords" value={keywords} placeholder="(none)" onChange={(e) => setKeywords(e.target.value)} onBlur={() => keywords !== c.suspicionKeywords && set({ suspicionKeywords: keywords })} />
        </Field>
      </Card>

      <DebugCard state={state} set={set} />

      <Card title="Behaviour" icon={<SlidersHorizontal size={18} />} delay={0.15}>
        <Field label="Reply when…">
          <Segmented<TriggerMode>
            id="trigger"
            value={c.trigger}
            onChange={(v) => set({ trigger: v })}
            options={[
              { value: "mention", label: "Pinged", icon: <AtSign size={14} /> },
              { value: "all", label: "Anything", icon: <MessagesSquare size={14} /> },
              { value: "manual", label: "Manual", icon: <Hand size={14} /> },
            ]}
          />
        </Field>
        <Field label="Then…">
          <Segmented<SendMode>
            id="sendmode"
            value={c.sendMode}
            onChange={(v) => set({ sendMode: v })}
            options={[
              { value: "draft", label: "Draft first", icon: <PencilLine size={14} /> },
              { value: "auto", label: "Send it", icon: <Send size={14} /> },
            ]}
          />
        </Field>
        <Slider label="Cooldown per channel" value={c.cooldownSec} min={0} max={300} unit="s" onCommit={(v) => set({ cooldownSec: v })} />
        <Slider label="Reply chance" value={c.replyChance} min={0} max={100} unit="%" onCommit={(v) => set({ replyChance: v })} hint="Only for ordinary messages in “Anything” mode: the rest it “misses”. Pings, replies to you and DMs are always answered." />
        <Slider label="Context messages" value={c.contextMessages} min={5} max={100} onCommit={(v) => set({ contextMessages: v })} />
        <Slider label="Max reply tokens" value={c.maxTokens} min={50} max={1500} step={10} onCommit={(v) => set({ maxTokens: v })} />
        <div className="toggles">
          <Switch checked={c.splitMessages} onChange={(v) => set({ splitMessages: v })} label="Split into several messages" hint="The model may send a reply as a few short messages in a row." />
          {c.splitMessages && <Switch checked={c.autoSplit} onChange={(v) => set({ autoSplit: v })} label="Split long replies anyway" hint="Cuts a long message the model didn't split, at line breaks or sentence ends." />}
          <Switch checked={c.allowEdits} onChange={(v) => set({ allowEdits: v })} label="Allow message edits" hint="Tells the model how to edit a message it just sent. It only does that if your prompt asks for it." />
        </div>
        {c.splitMessages && (
          <>
            <Slider label="Most messages per reply" value={c.maxParts} min={2} max={8} onCommit={(v) => set({ maxParts: v })} />
            <Slider label="Typing speed" value={c.typingWpm} min={20} max={200} step={5} unit=" WPM" onCommit={(v) => set({ typingWpm: v })} hint="For the second message and later ones, while fake typing is on." />
            <Slider label="Typing randomness" value={c.typingJitter} min={0} max={80} step={5} unit="%" onCommit={(v) => set({ typingJitter: v })} />
          </>
        )}
        <Switch checked={c.humanTiming} onChange={(v) => set({ humanTiming: v })} label="Human timing" hint="Waits like a person before answering: noticing the message (quicker when it spoke there lately, quickest for pings and DMs), then reading it. ⚡ answers right away." />
        {c.humanTiming && (
          <>
            <Slider label="Notices it, when it was just around: from" value={c.noticeActive[0]} min={0} max={60} unit=" s" onCommit={(v) => set({ noticeActive: [v, Math.max(v, c.noticeActive[1])] })} hint="Pings and DMs: half of this range." />
            <Slider label="…to" value={c.noticeActive[1]} min={0} max={120} unit=" s" onCommit={(v) => set({ noticeActive: [Math.min(v, c.noticeActive[0]), v] })} />
            <Slider label="…when it wasn't: from" value={c.noticeIdle[0]} min={0} max={600} step={5} unit=" s" onCommit={(v) => set({ noticeIdle: [v, Math.max(v, c.noticeIdle[1])] })} />
            <Slider label="…to" value={c.noticeIdle[1]} min={0} max={1800} step={10} unit=" s" onCommit={(v) => set({ noticeIdle: [Math.min(v, c.noticeIdle[0]), v] })} />
            <Slider label="“Just around” means it spoke there within" value={c.activeMin} min={0} max={60} unit=" min" onCommit={(v) => set({ activeMin: v })} />
            <Slider label="Reading speed" value={c.readWpm} min={50} max={1000} step={10} unit=" WPM" onCommit={(v) => set({ readWpm: v })} hint="For what it answers, and when it wasn't around, what it missed." />
            <Slider label="Longest wait before it answers" value={c.maxWaitSec} min={0} max={1800} step={10} unit=" s" onCommit={(v) => set({ maxWaitSec: v })} />
          </>
        )}
        <Field label="Loop breaker" hint="Pauses the channel and alerts you, so two AI-run accounts can't keep answering each other.">
          <Slider label="Pause when someone answers it too fast" value={c.loopReplies} min={2} max={20} unit="× in a row" onCommit={(v) => set({ loopReplies: v })} hint="Faster than a person could read its message and type theirs." />
          <Slider label="…within" value={c.loopWindowMin} min={1} max={30} unit=" min" onCommit={(v) => set({ loopWindowMin: v })} />
          <Slider label="…each within" value={c.loopFastSec} min={1} max={30} unit=" s" onCommit={(v) => set({ loopFastSec: v })} />
          <Slider label="Most AI messages per channel in 10 min" value={c.rateCap} min={1} max={100} onCommit={(v) => set({ rateCap: v })} hint="Every message of a reply counts." />
        </Field>
        <div className="toggles">
          <Switch checked={c.typingSim} onChange={(v) => set({ typingSim: v })} label="Fake typing" hint="Shows “is typing…” for a beat before sending." />
          <Switch checked={c.replyAsReply} onChange={(v) => set({ replyAsReply: v })} label="Send as a reply" hint="Uses Discord's reply arrow on the message that triggered it." />
          <Switch checked={c.ignoreBots} onChange={(v) => set({ ignoreBots: v })} label="Ignore bots" hint="Bot accounts only. Another AI on a user account gets caught by the loop breaker below." />
          <Switch checked={c.saveSecrets} onChange={(v) => set({ saveSecrets: v })} label="Remember token & keys" hint="Saved to config.json on this PC." />
        </div>
      </Card>

      <ScheduleCard state={state} set={set} />

      <LurkCard state={state} set={set} />

      <DataCard />
    </div>
  );
}

/** Edits the selected model's own prompt, or the default that every other model uses. */
function PromptEditor({ config: c, set }: { config: AppState["config"]; set: (patch: Record<string, unknown>) => void }) {
  const [tab, setTab] = useState<"model" | "default">("model");
  const key = `${c.provider}:${c.model}`;
  const own = c.systemPrompts[key] as string | undefined;
  const customize = (prompt: string | null) => set({ systemPrompts: { [key]: prompt } });
  const isDefault = tab === "default";
  return (
    <>
      <Segmented
        id="prompt-tab"
        value={tab}
        onChange={setTab}
        options={[
          { value: "model", label: "This model" },
          { value: "default", label: "Default" },
        ]}
      />
      <Field
        label="System prompt"
        right={
          isDefault || !c.model ? undefined : own === undefined ? (
            <button type="button" className="link" onClick={() => customize(c.systemPrompt)}>
              <PencilLine size={13} /> Customize for this model
            </button>
          ) : (
            <button type="button" className="link" onClick={() => confirm(`Delete the custom prompt for ${c.model} and use the default?`) && customize(null)}>
              <RotateCcw size={13} /> Reset to default
            </button>
          )
        }
        hint={<>Placeholders: <code>{"{username}"}</code> <code>{"{where}"}</code> <code>{"{channel}"}</code> <code>{"{server}"}</code>. The model can answer <code>SKIP</code> to stay quiet.</>}
      >
        <div className="prompt-status" role="status">
          {isDefault ? "Default prompt, for models without their own" : own === undefined ? "Using default prompt" : `Custom prompt for ${c.model}`}
        </div>
        <PromptText
          key={isDefault ? "default" : key}
          value={isDefault ? c.systemPrompt : (own ?? c.systemPrompt)}
          readOnly={!isDefault && own === undefined}
          onSave={(v) => (isDefault ? set({ systemPrompt: v }) : customize(v))}
        />
      </Field>
    </>
  );
}

function PromptText({ value, readOnly, onSave }: { value: string; readOnly: boolean; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <textarea rows={7} aria-label="System prompt" value={text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} onBlur={() => !readOnly && text !== value && onSave(text)} />;
}

/** Rough Discord rendering of the tag: "-# " subtext, "# "/"## "/"### " headers only work at the start of a line. */
function TagPreview({ tag, ownLine }: { tag: string; ownLine: boolean }) {
  const m = tag.match(/^(-#|#{1,3})\s+(.*)$/);
  if (!m || !ownLine) return <span>{tag}</span>;
  const cls = m[1] === "-#" ? "tp-sub" : `tp-h${m[1].length}`;
  return <span className={cls}>{m[2]}</span>;
}
