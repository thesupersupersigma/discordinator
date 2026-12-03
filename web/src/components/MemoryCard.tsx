import { NotebookText, RefreshCw, RotateCcw, Trash2, UserRoundCheck, UserRoundX } from "lucide-react";
import { useEffect, useState } from "react";
import { PERSON_SECTIONS, SERVER_SECTIONS } from "../../../shared/memory.ts";
import type { AppState, MemoryScope, Note, SelfFact } from "../../../shared/types.ts";
import { api, size } from "../api.ts";
import { ModelPicker, ReasoningPicker } from "./ModelPicker.tsx";
import { ProviderPicker, ProviderSetup } from "./Providers.tsx";
import { Button, Card, Field, Slider, Switch, useAction, useToast } from "./ui.tsx";

export function MemoryCard({ state, onState, set, keyRev }: { state: AppState; onState: (s: AppState) => void; set: (patch: Record<string, unknown>) => Promise<void>; keyRev: number }) {
  const c = state.config;
  const act = useAction();
  const toast = useToast();
  const [scopes, setScopes] = useState<MemoryScope[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () => api.memory().then(setScopes, () => {});
  const remember = (u: { id: string; name: string }, on: boolean) => act(async () => (onState(await api.dontRemember(u, on)), await load()));
  useEffect(() => void load(), [c.watched, c.killedUsers, c.dontRemember, state.live.run?.id]);

  const refresh = (s: MemoryScope) =>
    act(async () => {
      setBusy(true);
      try {
        setScopes(await api.refreshMemory(s));
      } finally {
        setBusy(false);
      }
    }, "notes updated");
  const provider = state.providers[c.memProvider];
  const others = state.live.people.filter((p) => !c.dontRemember.some((u) => u.id === p.id));

  return (
    <Card title="Server profiles & notes" icon={<NotebookText size={18} />} delay={0.145}>
      <Switch checked={c.profiles} onChange={(v) => set({ profiles: v })} label="Server profiles" hint="What a server is about, its jokes, slang and tone, from its watched channels." />
      <Switch checked={c.notes} onChange={(v) => set({ notes: v })} label="Notes on people" hint="What people in watched channels are into and how they talk. Not when they're around, where they are, who they really are, or anything sensitive." />
      {(c.profiles || c.notes) && (
        <>
          <div className="hint">New messages in watched channels are sent to this provider every few hours while the AI is on.</div>
          <ProviderPicker state={state} label="Written by" value={c.memProvider} onPick={(v) => set({ memProvider: v })} />
          {c.memProvider !== c.provider && <ProviderSetup state={state} id={c.memProvider} set={set} />}
          <ModelPicker key={`mem ${c.memProvider} ${provider.url} ${keyRev}`} of={c.memProvider} value={c.memModel} ready={provider.ready} onPick={(m) => set({ memModel: m })} />
          <ReasoningPicker state={state} of={c.memProvider} model={c.memModel} set={set} />
          <Slider label="Update every" value={c.refreshHours} min={1} max={24} unit=" h" onCommit={(v) => set({ refreshHours: v })} />
          <Switch checked={c.wipeNotes} onChange={(v) => set({ wipeNotes: v })} label="Delete notes on people when a run ends" />
        </>
      )}

      {scopes.map((s) => (
        <details key={s.kind + s.id} className="mem">
          <summary>
            {s.name} <span className="muted">{s.people.length ? `${s.people.length} ${s.people.length === 1 ? "person" : "people"}` : ""}</span>
          </summary>
          <div className="stack">
            <div className="exp-actions">
              <Button loading={busy} onClick={refresh(s)}>
                <RefreshCw size={14} /> Refresh now
              </Button>
              {s.people.length > 0 && (
                <Button variant="danger" onClick={() => confirm(`Delete the notes on all ${s.people.length} people in ${s.name}?`) && void act(async () => setScopes(await api.forget(s, null)))()}>
                  <Trash2 size={14} /> Forget everyone
                </Button>
              )}
              <Button variant="danger" onClick={() => confirm(`Delete everything kept about ${s.name}: its profile and all notes?`) && void act(async () => (toast(`Deleted ${size(await api.deleteScope(s))}`, "ok"), await load()))()}>
                <Trash2 size={14} /> Delete its folder
              </Button>
            </div>
            <div className="hint">{s.updatedAt ? `Last updated ${new Date(s.updatedAt).toLocaleString()}` : "Not read yet"}</div>
            {s.kind === "servers" && (
              <>
                <Switch checked={!c.profilesOff.includes(s.id)} onChange={(v) => set({ profilesOff: v ? c.profilesOff.filter((x) => x !== s.id) : [...c.profilesOff, s.id] })} label="Give this profile to the AI" />
                <Sections note={s} sections={SERVER_SECTIONS} onSave={(key, text) => act(async () => setScopes(await api.editMemory(s, null, key, text)))()} />
                {s.hours.some(Boolean) && <Hours hours={s.hours} />}
              </>
            )}
            {s.self.length > 0 && <SelfFacts facts={s.self} onSave={(facts) => act(async () => setScopes(await api.setSelf(s, facts)))()} />}
            {s.people.map((p) => (
              <details key={p.id} className="mem">
                <summary>{p.name}</summary>
                <div className="stack">
                  <Sections note={p} sections={PERSON_SECTIONS} onSave={(key, text) => act(async () => setScopes(await api.editMemory(s, p.id, key, text)))()} />
                  <div className="exp-actions">
                    <Button variant="danger" onClick={() => confirm(`Delete the note on ${p.name}?`) && void act(async () => setScopes(await api.forget(s, p.id)))()}>
                      <Trash2 size={14} /> Delete note
                    </Button>
                    <Button onClick={remember(p, true)}>
                      <UserRoundX size={14} /> Don't remember {p.name}
                    </Button>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </details>
      ))}

      {(others.length > 0 || c.dontRemember.length > 0) && (
        <Field label="Don't remember" hint="Someone you switch off here gets no notes, and what there is about them is deleted. People who say they're under 18 are added by themselves; people on your kill list get no notes either.">
          <div className="people">
            {c.dontRemember.map((u) => (
              <button key={u.id} className="person off" title="Allow notes on them again" aria-label={`Allow notes on ${u.name} again`} onClick={remember(u, false)}>
                <UserRoundX size={14} /> {u.name}
              </button>
            ))}
            {others.map((u) => (
              <button key={u.id} className="person" title="Don't keep notes on them" aria-label={`Don't remember ${u.name}`} onClick={remember(u, true)}>
                <UserRoundCheck size={14} /> {u.name}
              </button>
            ))}
          </div>
        </Field>
      )}
    </Card>
  );
}

function Sections({ note, sections, onSave }: { note: Note; sections: Record<string, [string, string]>; onSave: (key: string, text: string | null) => Promise<unknown> }) {
  return Object.entries(sections).map(([key, [title]]) => (
    <Field
      key={key}
      label={title}
      right={
        Object.hasOwn(note.hand, key) ? (
          <button type="button" className="link" title="Drop your version" onClick={() => onSave(key, null)}>
            <RotateCcw size={13} /> edited by you, undo
          </button>
        ) : undefined
      }
    >
      <SectionText key={note.hand[key] ?? note.auto[key] ?? ""} label={title} value={note.hand[key] ?? note.auto[key] ?? ""} onSave={(text) => onSave(key, text)} />
    </Field>
  ));
}

/** Remounted when the saved text changes. */
function SectionText({ label, value, onSave }: { label: string; value: string; onSave: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState(value);
  return <textarea rows={2} aria-label={label} placeholder="(nothing yet)" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && void onSave(text)} />;
}

/** What the account said about itself there. Editing one clears its conflict: you decided. Emptying one deletes it. */
function SelfFacts({ facts, onSave }: { facts: SelfFact[]; onSave: (facts: SelfFact[]) => Promise<unknown> }) {
  return (
    <Field label="What it said about itself" hint="Given to the model next to the persona, so it doesn't contradict itself. One that contradicts the persona sheet isn't: the sheet wins.">
      {facts.map((f, i) => (
        <div key={`${i} ${f.text}`} className="stack">
          <div className="exp-actions">
            <FactText value={f.text} onSave={(text) => onSave(facts.map((x, j) => (j === i ? { text, conflict: null } : x)))} />
            <button type="button" className="icon-btn" title="Delete" aria-label={`Delete “${f.text}”`} onClick={() => void onSave(facts.filter((_, j) => j !== i))}>
              <Trash2 size={14} />
            </button>
          </div>
          {f.conflict && <div className="hint">⚠ Contradicts the persona sheet ({f.conflict}), so the model doesn't get it.</div>}
        </div>
      ))}
    </Field>
  );
}

function FactText({ value, onSave }: { value: string; onSave: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState(value);
  return <input aria-label="Fact" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && void onSave(text)} />;
}

function Hours({ hours }: { hours: number[] }) {
  const max = Math.max(...hours);
  return (
    <Field label="Messages by hour" hint="Everyone together.">
      <div className="hours" role="img" aria-label={hours.map((n, h) => `${h}:00 ${n}`).join(", ")}>
        {hours.map((n, h) => (
          <span key={h} title={`${h}:00 · ${n}`} style={{ height: `${Math.max(4, (n / max) * 100)}%` }} />
        ))}
      </div>
    </Field>
  );
}
