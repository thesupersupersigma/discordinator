import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Loader2, PencilLine, Search } from "lucide-react";
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Field } from "./ui.tsx";

const CUSTOM = "\0custom"; // the "use a custom model ID" row; can't collide with a real ID

export interface Option {
  id: string;
  name: string;
  group?: string; // options of a group must follow each other
  note?: string;
  dot?: string; // shown as a small dot that says this
}

/** Searchable dropdown. */
export function Picker({ label, what, value, options, onPick, disabled, loading, allowCustom, hint, right }: {
  label: string;
  what: string; // "models"
  value: string;
  options: Option[];
  onPick: (id: string) => void;
  disabled?: boolean;
  loading?: boolean;
  allowCustom?: boolean; // ends with a row to type an ID that isn't listed
  hint?: ReactNode;
  right?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const q = query.trim();
  const customRow: Option = { id: CUSTOM, name: "" };
  const rows = [...(custom ? [] : options.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()))), ...(allowCustom ? [customRow] : [])];
  const current = options.find((o) => o.id === value);

  useEffect(() => {
    if (open) search.current?.focus(); // not autoFocus: reopening during the exit animation reuses the input
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setQuery("");
    setCustom(false);
    setActive(Math.max(0, options.findIndex((o) => o.id === value)));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const pick = (row: Option | undefined) => {
    if (!row) return;
    if (row.id === CUSTOM && !q) {
      setCustom(true);
      setActive(0);
      return;
    }
    const picked = row.id === CUSTOM ? q : row.id;
    if (picked !== value) onPick(picked);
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

  const dot = (o: Option | undefined) => o?.dot && <span className="key-dot" role="img" aria-label={o.dot} title={o.dot} />;
  const shown = current?.name ?? value;
  return (
    <Field label={label} hint={hint} right={right}>
      <div className="picker" ref={root} onBlur={(e) => !root.current?.contains(e.relatedTarget) && setOpen(false)}>
        <button type="button" ref={trigger} className="picker-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${shown || "none"}`} onClick={() => (open ? close() : show())} onKeyDown={(e) => e.key === "ArrowDown" && (e.preventDefault(), show())}>
          <span className="picker-value">{shown || `Pick a ${what.slice(0, -1)}`}</span>
          {dot(current)}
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
                  aria-label={custom ? "Custom model ID" : `Search ${what}`}
                  aria-expanded
                  aria-controls={`${id}-list`}
                  aria-activedescendant={`${id}-${active}`}
                  value={query}
                  placeholder={custom ? "Type a model ID, then Enter" : `Search ${what}`}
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
              <div className="picker-list" id={`${id}-list`} role="listbox" aria-label={what} onMouseDown={(e) => e.preventDefault()}>
                {loading && !options.length && <div className="empty">Loading {what}…</div>}
                {!rows.length && <div className="empty">Nothing matches.</div>}
                {rows.map((o, i) => (
                  <Fragment key={o.id}>
                    {o.group && o.group !== rows[i - 1]?.group && <div className="picker-group" role="presentation">{o.group}</div>}
                    <div id={`${id}-${i}`} role="option" aria-selected={o.id === value} className={`picker-opt ${i === active ? "active" : ""} ${o.id === CUSTOM ? "custom" : ""}`} onMouseMove={() => setActive(i)} onClick={() => pick(o)}>
                      {o.id === CUSTOM ? (
                        <>
                          <PencilLine size={14} /> {q ? `Use “${q}” as a custom model ID` : "Use a custom model ID…"}
                        </>
                      ) : (
                        <>
                          <span className="picker-value">{o.name}</span>
                          {o.note && <span className="hint">{o.note}</span>}
                          {dot(o)}
                          {o.id === value && <Check size={14} />}
                        </>
                      )}
                    </div>
                  </Fragment>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Field>
  );
}
