import { ExternalLink, Radar, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, LocalServer, ProviderId } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Picker } from "./Picker.tsx";
import { Button, Field, SecretInput, Switch, useToast } from "./ui.tsx";

type SetConfig = (patch: Record<string, unknown>) => Promise<void>;
const GROUPS = { cloud: "Cloud", local: "Local (your own PCs)", custom: "Custom" };

export function ProviderPicker({ state, value, label, stt = false, hint, onPick }: { state: AppState; value: ProviderId; label: string; stt?: boolean; hint?: string; onPick: (id: ProviderId) => void }) {
  const fits = Object.entries(state.providers).filter(([, p]) => (stt ? p.stt : !p.sttOnly));
  const options = fits.map(([id, p]) => ({ id, name: p.label, group: GROUPS[p.group], dot: state.config.has.providerKeys[id] ? "key saved" : undefined }));
  return <Picker label={label} what="providers" value={value} options={options} onPick={onPick} hint={hint} />;
}

/** Everything a provider needs before it can be used: name, address, key. */
export function ProviderSetup({ state, id, set }: { state: AppState; id: ProviderId; set: SetConfig }) {
  const p = state.providers[id];
  return (
    <>
      {p.group === "custom" && <TextField label="Name" value={p.label} onSave={(v) => set({ providerLabels: { [id]: v } })} />}
      {p.group !== "cloud" && <AddressField key={id} state={state} id={id} set={set} />}
      <Field
        label={`${p.label} API key`}
        right={p.docs && (
          <a className="link" href={p.docs} target="_blank" rel="noreferrer">
            <ExternalLink size={13} /> {p.group === "cloud" ? "get a key" : "how to set it up"}
          </a>
        )}
      >
        <SecretInput key={`${id} ${p.url}`} saved={!!state.config.has.providerKeys[id]} placeholder={p.group === "cloud" ? "API key" : "only if the server needs one"} onSave={(v) => set({ providerKeys: { [id]: v } })} />
      </Field>
    </>
  );
}

const UNENCRYPTED = (host: string) => `The API key and chat messages travel unencrypted to ${host}.`;

function AddressField({ state, id, set }: { state: AppState; id: ProviderId; set: SetConfig }) {
  const p = state.providers[id];
  const [text, setText] = useState(p.url);
  useEffect(() => setText(p.url), [p.url]);
  const url = text.trim();
  const host = URL.canParse(url) && new URL(url).protocol === "http:" ? new URL(url).host : "";
  const allowed = !!state.config.plainHttp[host];
  const save = () => url !== p.url && set({ providerUrls: { [id]: url || null } });
  return (
    <div className="stack" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && save()}>
      <Field label={`${p.label} address`} hint={`OpenAI-compatible. http:// works on this PC and private networks. Changing the server forgets its key.${p.group === "local" ? " Empty = the usual address." : ""} ${p.lan}`}>
        <input aria-label={`${p.label} address`} value={text} placeholder="https://… or http://localhost:8000/v1" spellCheck={false} onChange={(e) => setText(e.target.value)} />
      </Field>
      {p.own && url === p.url && <div className="hint">This is your own PC's address, treated like localhost.</div>}
      {host && (allowed || url !== p.url || !p.ready) && (
        <div onMouseDown={(e) => e.preventDefault() /* keeps the focus in the field, or it would be saved before the tick */}>
          <Switch
            checked={allowed}
            onChange={(on) => set({ plainHttp: { [host]: on }, ...(on && { providerUrls: { [id]: url } }) })}
            label="Allow plain http:// to this address"
            hint={`${UNENCRYPTED(host)} ${allowed ? "Turning this off also forgets the address and its key." : "Only needed outside private networks, for example with Radmin VPN or Hamachi."}`}
          />
        </div>
      )}
    </div>
  );
}

function TextField({ label, value, placeholder, hint, onSave }: { label: string; value: string; placeholder?: string; hint?: string; onSave: (v: string) => Promise<void> }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => text.trim() !== value && onSave(text.trim());
  return (
    <Field label={label} hint={hint}>
      <input aria-label={label} value={text} placeholder={placeholder} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={save} />
    </Field>
  );
}

export function SavedKeys({ state, set }: { state: AppState; set: SetConfig }) {
  const saved = Object.entries(state.config.has.providerKeys).filter(([, has]) => has);
  if (!saved.length) return null;
  return (
    <Field label="API keys">
      {saved.map(([id]) => {
        const { label } = state.providers[id];
        return (
          <div className="key-row" key={id}>
            <span className="picker-value">{label}</span>
            <button type="button" className="icon-btn" title="Remove this key" aria-label={`Remove the ${label} key`} onClick={() => confirm(`Remove the ${label} API key?`) && set({ providerKeys: { [id]: null } })}>
              <Trash2 size={15} />
            </button>
          </div>
        );
      })}
    </Field>
  );
}

export function LocalScan({ state, set }: { state: AppState; set: SetConfig }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState("");
  const [found, setFound] = useState<LocalServer[] | null>(null);
  const scan = async () => {
    setBusy(true);
    try {
      setFound(await api.scanLocal(host));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const use = ({ url, providers: [id], plain }: LocalServer) => {
    const at = new URL(url).host;
    const ask = plain && !state.config.plainHttp[at];
    if (ask && !confirm(`Allow plain http:// to this address?\n\n${UNENCRYPTED(at)}`)) return;
    return set({ provider: id, providerUrls: { [id]: url }, ...(ask && { plainHttp: { [at]: true } }) });
  };
  return (
    <>
      <Field label="Scan this address">
        <input aria-label="Scan this address" value={host} placeholder="optional: another PC, like 192.168.1.20" spellCheck={false} onChange={(e) => setHost(e.target.value)} />
      </Field>
      <Button onClick={scan} loading={busy}>
        <Radar size={16} /> {host.trim() ? "Scan that PC" : "Scan for local servers"}
      </Button>
      {found && (
        <div role="status">
          {!found.length && <div className="hint">Nothing answered on the usual ports.</div>}
          {found.map((s) => (
            <div className="key-row" key={s.url}>
              <span className="picker-value" title={s.models.join("\n")}>
                {s.providers.map((id) => state.providers[id].label).join(" / ")} at {new URL(s.url).host}
                <span className="hint">{s.locked ? "needs its API key" : s.models.join(", ") || "no model loaded"}</span>
              </span>
              <button type="button" className="link" onClick={() => use(s)}>
                use it
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
