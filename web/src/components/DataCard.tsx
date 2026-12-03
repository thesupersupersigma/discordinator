import { Trash2, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import type { Wiped } from "../../../shared/types.ts";
import { api, size } from "../api.ts";
import { Button, Card, Switch, useAction, useToast } from "./ui.tsx";

export function DataCard() {
  const act = useAction();
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const [word, setWord] = useState("");
  const [secrets, setSecrets] = useState(false);
  const [settings, setSettings] = useState(false);
  const [personas, setPersonas] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Wiped | null>(null);

  const open = () => {
    setWord("");
    setSecrets(false);
    setSettings(false);
    setPersonas(false);
    dialog.current?.showModal();
  };
  const go = act(async () => {
    setBusy(true);
    try {
      setDone(await api.deleteAll(word, secrets, settings, personas));
      dialog.current?.close();
    } finally {
      setBusy(false);
    }
  });

  return (
    <Card title="Data" icon={<Trash2 size={18} />} delay={0.17}>
      <div className="exp-actions">
        <Button onClick={() => confirm("Delete all saved transcripts and captions?") && void act(async () => toast(`Deleted ${size(await api.deleteMediaCache())}`, "ok"))()}>Delete media cache</Button>
        <Button variant="danger" onClick={open}>
          <Trash2 size={14} /> Delete all data
        </Button>
      </div>
      {done && (
        <div className="hint" role="status">
          Deleted {done.runs} run{done.runs === 1 ? "" : "s"}, {done.recordings} recording{done.recordings === 1 ? "" : "s"}, {done.servers} server or DM folder{done.servers === 1 ? "" : "s"}, notes on {done.people} {done.people === 1 ? "person" : "people"}, {done.drafts} draft{done.drafts === 1 ? "" : "s"}{done.personas ? `, ${done.personas} persona${done.personas === 1 ? "" : "s"}` : ""}: {size(done)} in all.
        </div>
      )}
      <dialog ref={dialog} className="confirm" aria-labelledby="delete-all">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <h2 id="delete-all">
            <TriangleAlert size={18} /> Delete all data
          </h2>
          <div>Stops the AI and any run, then deletes every run and export, the media cache, server profiles, notes on people, what the account said about itself, drafts and the activity log. It can't be undone.</div>
          <div className="warn-box">
            <TriangleAlert size={16} /> The kill list, the don't-remember list and paused channels are emptied too. If you start again, add people back first.
          </div>
          <Switch checked={secrets} onChange={setSecrets} label="Also remove my token and API keys" hint="Ones set as environment variables come back with the next start." />
          <Switch checked={settings} onChange={setSettings} label="Also reset settings" hint="Prompts, toggles and watched channels." />
          <Switch checked={personas} onChange={setPersonas} label="Also delete my persona sheets" hint="What the account said about itself is deleted either way." />
          <label className="field">
            <span className="field-label">Type delete to confirm</span>
            <input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <div className="exp-actions">
            <Button variant="danger" type="submit" loading={busy} disabled={word.trim().toLowerCase() !== "delete"}>
              Delete everything
            </Button>
            <Button type="button" onClick={() => dialog.current?.close()}>Cancel</Button>
          </div>
        </form>
      </dialog>
    </Card>
  );
}
