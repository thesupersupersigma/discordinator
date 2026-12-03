import { Plus, Save, Trash2, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { PERSONA_TEMPLATE } from "../../../shared/memory.ts";
import type { AppState, Persona } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Button, Card, Field, useAction } from "./ui.tsx";

/** Persona sheets in data/personas/, and which one each server (and DMs) gets. */
export function PersonaCard({ state, set }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const c = state.config;
  const act = useAction();
  const [list, setList] = useState<Persona[]>([]);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  useEffect(() => void api.personas().then(setList, () => {}), []);
  const open = (n: string, l = list) => (setName(n), setText(l.find((p) => p.name === n)?.text ?? ""));
  const places = [...new Map(c.watched.map((w) => [w.guildId ?? "dm", w.guildId ? w.guildName : "DMs"])).entries()];
  const saved = list.find((p) => p.name === name);

  const create = act(async () => {
    const n = window.prompt("Name of the new persona (letters, digits, spaces, - or _)")?.trim();
    if (!n) return;
    const l = await api.savePersona(n, PERSONA_TEMPLATE);
    setList(l);
    open(n, l);
  });

  return (
    <Card title="Persona" icon={<UserRound size={18} />} delay={0.11}>
      <Field label="Persona sheets" hint="Who the account is: given to the model as “who you are”. 18 or older, or no age at all. Kept when you delete all data, unless you tick it there.">
        <div className="exp-actions">
          <select aria-label="Persona sheet" value={name} onChange={(e) => open(e.target.value)}>
            <option value="">{list.length ? "Pick one to edit" : "(none yet)"}</option>
            {list.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <Button onClick={create}>
            <Plus size={14} /> New
          </Button>
        </div>
      </Field>
      {saved && (
        <>
          <textarea rows={9} aria-label={`Persona ${name}`} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
          <div className="exp-actions">
            <Button variant="primary" disabled={text === saved.text} onClick={act(async () => setList(await api.savePersona(name, text)), "persona saved")}>
              <Save size={14} /> Save
            </Button>
            <Button variant="danger" onClick={() => confirm(`Delete the persona ${name}?`) && void act(async () => (setList(await api.deletePersona(name)), setName("")))()}>
              <Trash2 size={14} /> Delete
            </Button>
          </div>
        </>
      )}
      {places.length > 0 && list.length > 0 && (
        <Field label="Used in" hint="One per server; all DMs share one.">
          {places.map(([key, label]) => (
            <label key={key} className="exp-actions">
              <span>{label}</span>
              <select value={c.personas[key] ?? ""} onChange={(e) => void set({ personas: { [key]: e.target.value || null } })}>
                <option value="">No persona</option>
                {list.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </Field>
      )}
    </Card>
  );
}
