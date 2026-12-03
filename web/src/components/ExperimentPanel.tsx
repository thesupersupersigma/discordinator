import { Download, FlaskConical, Play, Square, Trash2, UserRoundCheck, UserRoundX } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, RunInfo, RunSummary, SuspicionLevel } from "../../../shared/types.ts";
import { api, size } from "../api.ts";
import { Button, Card, Field, Switch, useAction, useToast } from "./ui.tsx";

const LEVELS: SuspicionLevel[] = ["hint", "question", "accusation", "probe"];
const WHY = { kill: "killed by you", pause: "paused: people pressed it", takeover: "you took over" };

function ago(ms: number | null) {
  if (ms === null) return "never";
  const min = Math.floor(ms / 60_000);
  const [d, h, m] = [Math.floor(min / 1440), Math.floor(min / 60) % 24, min % 60];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${Math.floor(ms / 1000)}s`;
}

export function ExperimentPanel({ state, onState }: { state: AppState; onState: (s: AppState) => void }) {
  const act = useAction();
  const { run, people } = state.live;
  const c = state.config;
  const set = (fn: () => Promise<AppState>) => act(async () => onState(await fn()));
  const stopped = Object.entries(c.stoppedChannels);
  const others = people.filter((p) => !c.killedUsers.some((u) => u.id === p.id));

  return (
    <Card className="experiment" title="Experiment" icon={<FlaskConical size={18} />}>
      {run ? (
        <>
          <div className="exp-head">
            <div>
              <div className="exp-name">{run.name}</div>
              <Ticker since={run.startedAt} />
              {run.notes && <div className="hint exp-notes">{run.notes}</div>}
            </div>
            <Button onClick={set(api.stopRun)}>
              <Square size={14} /> Stop run
            </Button>
          </div>
          <Counters s={run.summary} />
          {run.timeline.length > 0 && (
            <ol className="timeline" aria-label="Suspicion events, newest first">
              {[...run.timeline].reverse().map((e, i) => (
                <li key={run.timeline.length - i}>
                  <span className="muted">{new Date(e.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className={`lvl lvl-${e.level}`}>{e.level}</span>
                  <span className="timeline-who">{e.name}</span>
                  <span className="muted">{e.rule}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      ) : (
        <StartForm onStart={(name, notes) => set(() => api.startRun(name, notes))()} />
      )}

      {stopped.length > 0 && (
        <Field label="AI is out of these channels">
          {stopped.map(([id, why]) => {
            const w = c.watched.find((x) => x.id === id);
            return (
              <div key={id} className="exp-row">
                <span className="exp-row-name">{w ? (w.guildId ? `${w.guildName} › #${w.name}` : w.name) : "a channel you no longer watch"}</span>
                <span className="muted">{WHY[why]}</span>
                <Button onClick={set(() => api.kill("channel", false, { id }))}>Resume</Button>
              </div>
            );
          })}
        </Field>
      )}

      {(others.length > 0 || c.killedUsers.length > 0) && (
        <Field label="People" hint="The AI never answers someone you switch off, and doesn't see what they write.">
          <div className="people">
            {c.killedUsers.map((u) => (
              <button key={u.id} className="person off" title="Let the AI answer them again" aria-label={`Let the AI answer ${u.name} again`} onClick={set(() => api.kill("user", false, u))}>
                <UserRoundX size={14} /> {u.name}
              </button>
            ))}
            {others.map((u) => (
              <button key={u.id} className="person" title="Never answer them" aria-label={`Never answer ${u.name}`} onClick={set(() => api.kill("user", true, u))}>
                <UserRoundCheck size={14} /> {u.name}
              </button>
            ))}
          </div>
        </Field>
      )}

      <PastRuns activeId={run?.id} />
    </Card>
  );
}

function Ticker({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  return <div className="hint">running for {ago(Math.max(0, Date.now() - since))}</div>;
}

function Counters({ s }: { s: RunSummary }) {
  const items: [string, number][] = [["sent", s.messagesOut], ["received", s.messagesIn], ["people", s.people], ...LEVELS.map((l): [string, number] => [`${l}s`, s.suspicion[l]])];
  return (
    <dl className="counters">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function StartForm({ onStart }: { onStart: (name: string, notes: string) => void }) {
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(name, notes);
      }}
    >
      <input aria-label="Run name" placeholder="Run name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      <textarea aria-label="Notes" placeholder="Notes (optional)" rows={2} value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} />
      <Button variant="primary" type="submit" disabled={!name.trim()}>
        <Play size={15} /> Start run
      </Button>
    </form>
  );
}

function PastRuns({ activeId }: { activeId: string | undefined }) {
  const act = useAction();
  const toast = useToast();
  const [runs, setRuns] = useState<RunInfo[]>([]);
  const [picked, setPicked] = useState("");
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [withText, setWithText] = useState(true);
  const [dir, setDir] = useState("");
  const id = runs.some((r) => r.id === picked) ? picked : (runs[0]?.id ?? "");

  useEffect(() => {
    api.runs().then(setRuns, () => {});
  }, [activeId]);
  useEffect(() => {
    setSummary(null);
    setDir("");
  }, [id]);

  if (!runs.length) return null;
  return (
    <Field label="Results">
      <div className="stack">
        <select aria-label="Run" value={id} onChange={(e) => setPicked(e.target.value)}>
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {new Date(r.startedAt).toLocaleDateString()}
              {r.endedAt ? "" : " (running)"}
            </option>
          ))}
        </select>
        <Switch checked={withText} onChange={setWithText} label="Include message text" hint="Ids become hashes and names become “User 1…N”, in the text too. Nicknames and typos it can't know about stay, so read it before sharing." />
        <div className="exp-actions">
          <Button onClick={act(async () => setSummary(await api.runSummary(id)))}>Show summary</Button>
          <Button onClick={act(async () => setDir((await api.exportRun(id, withText)).dir), "exported")}>
            <Download size={15} /> Export
          </Button>
          {id !== activeId && (
            <Button variant="danger" onClick={() => confirm("Delete this run, with its log and exports?") && void act(async () => (toast(`Deleted ${size(await api.deleteRun(id))}`, "ok"), setRuns(await api.runs())))()}>
              <Trash2 size={15} /> Delete run
            </Button>
          )}
        </div>
        {dir && (
          <div className="hint exp-notes" role="status">
            Saved JSON, CSV and summary to <code>{dir}</code>
          </div>
        )}
        {summary && <Summary s={summary} />}
      </div>
    </Field>
  );
}

function Summary({ s }: { s: RunSummary }) {
  const rows: [string, string | number][] = [
    ["Length", ago(s.lengthMs)],
    ["Messages received / sent", `${s.messagesIn} / ${s.messagesOut}`],
    ["Messages per reply, on average", s.partsPerReply?.toFixed(1) ?? "-"],
    ["Replies with several messages", s.multiPartShare === null ? "-" : `${Math.round(s.multiPartShare * 100)}%`],
    ["People who talked to it", s.people],
    ["…more than once", s.repeatPeople],
    ["Replies to its messages", s.repliesToIt],
    ["Lurking: chimed in / skipped / messages / reactions", `${s.lurk.chimeIns} / ${s.lurk.skips} / ${s.lurk.messagesOut} / ${s.lurk.reactions}`],
    ...LEVELS.map((l): [string, string] => [`Time to first ${l}`, ago(s.firstMs[l])]),
    ["Time to first pause", ago(s.firstMs.pause)],
    ...Object.entries(s.suspicionByDay).map(([day, n]): [string, string] => [day, LEVELS.map((l) => `${n[l]} ${l}${n[l] === 1 ? "" : "s"}`).join(", ")]),
    ...s.promptVersions.map((p): [string, string] => [`Prompt ${p.hash}`, `${p.messages} message${p.messages === 1 ? "" : "s"}, since ${new Date(p.firstUsed).toLocaleString()}`]),
  ];
  return (
    <table className="summary">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <th scope="row">{k}</th>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
