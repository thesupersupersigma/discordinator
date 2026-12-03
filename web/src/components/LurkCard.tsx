import { Eye } from "lucide-react";
import type { AppState } from "../../../shared/types.ts";
import { Card, Field, Slider, Switch } from "./ui.tsx";

/** Lurker mode per channel, and reactions. */
export function LurkCard({ state, set }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const c = state.config;
  const servers = c.watched.filter((w) => w.guildId);
  return (
    <Card title="Lurker mode" icon={<Eye size={18} />} delay={0.153}>
      <Switch checked={c.reactions} onChange={(v) => set({ reactions: v })} label="Reactions" hint="The model may react with an emoji instead of writing, or as well: plain emoji, or custom ones it has seen used in that server. Not in Drafts mode." />
      {servers.length > 0 && (
        <Field label="Chime in on its own in" hint="Only in “Pinged” mode, only while it's around, only in a busy conversation. The model is told it's joining uninvited and may SKIP.">
          {servers.map((w) => (
            <Switch key={w.id} checked={c.lurk.includes(w.id)} onChange={(v) => set({ lurk: v ? [...c.lurk, w.id] : c.lurk.filter((x) => x !== w.id) })} label={`${w.guildName} › #${w.name}`} />
          ))}
        </Field>
      )}
      {c.lurk.length > 0 && (
        <>
          <Slider label="Chance to chime in" value={c.lurkChance} min={0} max={50} unit="%" onCommit={(v) => set({ lurkChance: v })} hint="Per message, while the conversation is busy." />
          {c.reactions && <Slider label="Chance to only react" value={c.lurkReactChance} min={0} max={50} unit="%" onCommit={(v) => set({ lurkReactChance: v })} />}
          <Slider label="Busy means at least" value={c.lurkMinMessages} min={1} max={30} unit=" messages" onCommit={(v) => set({ lurkMinMessages: v })} hint="From 2 or more people." />
          <Slider label="…within" value={c.lurkWindowMin} min={1} max={60} unit=" min" onCommit={(v) => set({ lurkWindowMin: v })} />
          <Slider label="At most once per channel every" value={c.lurkEveryMin} min={0} max={240} step={5} unit=" min" onCommit={(v) => set({ lurkEveryMin: v })} />
        </>
      )}
    </Card>
  );
}
