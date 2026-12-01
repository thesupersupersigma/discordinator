import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Loader2, PencilLine, RefreshCw, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { ProviderId } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Field } from "./ui.tsx";

const CUSTOM = "\0custom"; // the "use a custom model ID" row; can't collide with a real ID

/** Searchable model dropdown. Loads the provider's list when it mounts (remount it when the provider or key changes). */
export function ModelPicker({ of, value, keySaved, onPick, label = "Model", suggest, noneText }: {
  of: ProviderId | "stt";
  value: string;
  keySaved: boolean;
  onPick: (model: string) => void;
  label?: string;
  suggest?: RegExp; // matching models are listed first
  noneText?: string; // shown when none match
}) {
  const id = useId();
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  const load = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.models(of, refresh);
      if (alive.current) setModels(list);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    if (keySaved) void load();
    return () => void (alive.current = false);
  }, [keySaved]);

  const q = query.trim();
  const fits = (m: string) => !!suggest?.test(m);
  const listed = models.includes(value) || !value ? models : [value, ...models];
  const all = suggest ? [...listed.filter(fits), ...listed.filter((m) => !fits(m))] : listed;
  const rows = [...(custom ? [] : all.filter((m) => m.toLowerCase().includes(q.toLowerCase()))), CUSTOM];

  useEffect(() => {
    if (open) search.current?.focus(); // not autoFocus: reopening during the exit animation reuses the input
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setQuery("");
    setCustom(false);
    setActive(Math.max(0, all.indexOf(value)));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const pick = (row: string) => {
    if (row === CUSTOM && !q) {
      setCustom(true);
      setActive(0);
      return;
    }
    const model = row === CUSTOM ? q : row;
    if (model !== value) onPick(model);
    close();
  };
  const onKey = (e: KeyboardEvent) => {
    const last = rows.length - 1;
    const to = { ArrowDown: active >= last ? 0 : active + 1, ArrowUp: active <= 0 ? last : active - 1, PageDown: Math.min(last, active + 8), PageUp: Math.max(0, active - 8) }[e.key];
    if (to !== undefined) setActive(to);
    else if (e.key === "Enter") pick(rows[Math.min(active, last)]);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  };

  return (
    <Field
      label={label}
      hint={!keySaved ? "Save an API key above to pick a model." : error ? <span className="err-text" role="alert">Couldn't load models: {error}</span> : noneText && models.length > 0 && !models.some(fits) ? noneText : undefined}
      right={
        <button type="button" className="link" onClick={() => load(true)} disabled={!keySaved || loading} title="Fetch the provider's model list again">
          <RefreshCw size={13} className={loading ? "spin" : ""} /> refresh
        </button>
      }
    >
      <div className="picker" ref={root} onBlur={(e) => !root.current?.contains(e.relatedTarget) && setOpen(false)}>
        <button type="button" ref={trigger} className="picker-btn" disabled={!keySaved} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${value || "none"}`} onClick={() => (open ? close() : show())} onKeyDown={(e) => e.key === "ArrowDown" && (e.preventDefault(), show())}>
          <span className="picker-value">{value || "Pick a model"}</span>
          {loading ? (
            <Loader2 size={16} className="spin" />
          ) : (
            <motion.span className="picker-chevron" animate={{ rotate: open ? 180 : 0 }}>
              <ChevronDown size={16} />
            </motion.span>
          )}
        </button>
        <AnimatePresence>
          {open && (
            <motion.div className="picker-pop" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16 }}>
              <div className="search">
                {custom ? <PencilLine size={14} /> : <Search size={14} />}
                <input
                  ref={search}
                  role="combobox"
                  aria-label={custom ? "Custom model ID" : "Search models"}
                  aria-expanded
                  aria-controls={`${id}-list`}
                  aria-activedescendant={`${id}-${active}`}
                  value={query}
                  placeholder={custom ? "Type a model ID, then Enter" : "Search models"}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKey}
                  spellCheck={false}
                  autoComplete="off"
                />
              </div>
              {/* keep focus in the search box when a row or the scrollbar is clicked */}
              <div className="picker-list" id={`${id}-list`} role="listbox" aria-label="Models" onMouseDown={(e) => e.preventDefault()}>
                {loading && !models.length && <div className="empty">Loading models…</div>}
                {rows.map((m, i) => (
                  <div key={m} id={`${id}-${i}`} role="option" aria-selected={m === value} className={`picker-opt ${i === active ? "active" : ""} ${m === CUSTOM ? "custom" : ""}`} onMouseMove={() => setActive(i)} onClick={() => pick(m)}>
                    {m === CUSTOM ? (
                      <>
                        <PencilLine size={14} /> {q ? `Use “${q}” as a custom model ID` : "Use a custom model ID…"}
                      </>
                    ) : (
                      <>
                        <span className="picker-value">{m}</span>
                        {fits(m) && <span className="hint">suggested</span>}
                        {m === value && <Check size={14} />}
                      </>
                    )}
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Field>
  );
}
