import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ProviderId } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Picker } from "./Picker.tsx";

/** Model dropdown. Loads the provider's list when it mounts (remount it when the provider, its key or its address changes). */
export function ModelPicker({ of, stt = false, value, ready, onPick, label = "Model", suggest, noneText }: {
  of: ProviderId;
  stt?: boolean;
  value: string;
  ready: boolean; // the provider can be asked for its list
  onPick: (model: string) => void;
  label?: string;
  suggest?: RegExp; // matching models are listed first
  noneText?: string; // shown when none match
}) {
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.models(of, stt, refresh);
      if (alive.current) setModels(list);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    if (ready) void load();
    return () => void (alive.current = false);
  }, [ready]);

  const fits = (m: string) => !!suggest?.test(m);
  const listed = models.includes(value) || !value ? models : [value, ...models];
  const all = suggest ? [...listed.filter(fits), ...listed.filter((m) => !fits(m))] : listed;
  return (
    <Picker
      label={label}
      what="models"
      value={value}
      options={all.map((m) => ({ id: m, name: m, note: fits(m) ? "suggested" : undefined }))}
      onPick={onPick}
      disabled={!ready}
      loading={loading}
      allowCustom
      hint={!ready ? "Set up the provider above to pick a model." : error ? <span className="err-text" role="alert">Couldn't load models: {error}</span> : noneText && models.length > 0 && !models.some(fits) ? noneText : undefined}
      right={
        <button type="button" className="link" onClick={() => load(true)} disabled={!ready || loading} title="Fetch the provider's model list again">
          <RefreshCw size={13} className={loading ? "spin" : ""} /> refresh
        </button>
      }
    />
  );
}
