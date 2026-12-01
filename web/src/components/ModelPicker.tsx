import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppState, ProviderId, ReasoningLevel } from "../../../shared/types.ts";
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

const LEVEL_NAMES: Record<ReasoningLevel, string> = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", max: "Max" };

/** How much this model thinks before it answers: only what its provider documents for it. */
export function ReasoningPicker({ state, of, model, set }: { state: AppState; of: ProviderId; model: string; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const { reasoning, noReasoning, thinkingBudget } = state.config;
  const { ready } = state.providers[of];
  const key = `${of}:${model}`;
  const [levels, setLevels] = useState<ReasoningLevel[]>([]);
  useEffect(() => {
    let live = true;
    setLevels([]);
    if (model) api.reasoning(of, model).then((l) => live && setLevels(l), () => {});
    return () => void (live = false);
  }, [key, ready]);

  if (!model) return null;
  const level = levels.includes(reasoning[key]) && !noReasoning[key] ? reasoning[key] : "";
  return (
    <Picker
      label="Reasoning"
      what="levels"
      value={level}
      options={[{ id: "", name: "Default" }, ...levels.map((l) => ({ id: l, name: LEVEL_NAMES[l] }))]}
      onPick={(l) => set({ reasoning: { [key]: l || null } })}
      hint={
        noReasoning[key] ? "This model doesn't take a reasoning setting. Picking a level tries again."
        : !levels.length ? "No documented setting for this model: it decides by itself."
        : level === "off" ? "No thinking, or as little as the model allows."
        : level ? `Gets ${thinkingBudget} tokens for thinking on top of the reply's.`
        : "The model decides by itself. Its thinking counts as reply tokens."
      }
    />
  );
}
