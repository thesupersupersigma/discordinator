import { AnimatePresence, motion } from "motion/react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

const spring = { type: "spring", stiffness: 600, damping: 35 } as const;

// ---------- Switch ----------
export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="row-toggle">
      <span className="row-text">
        <span className="row-label">{label}</span>
        {hint && <span className="hint">{hint}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} className={`switch ${checked ? "on" : ""}`} onClick={() => onChange(!checked)}>
        <motion.span className="knob" layout transition={spring} />
      </button>
    </label>
  );
}

// ---------- Segmented control ----------
export function Segmented<T extends string>({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: T;
  options: { value: T; label: ReactNode; icon?: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? "active" : ""} onClick={() => onChange(o.value)}>
          {o.value === value && <motion.span layoutId={`seg-${id}`} className="seg-pill" transition={spring} />}
          <span className="seg-label">
            {o.icon}
            {o.label}
          </span>
        </button>
      ))}
    </div>
  );
}

// ---------- Button ----------
export function Button({
  loading,
  variant = "ghost",
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; variant?: "ghost" | "primary" | "danger" | "subtle" }) {
  return (
    <motion.button whileTap={{ scale: 0.96 }} whileHover={{ y: -1 }} className={`btn btn-${variant} ${className}`} disabled={loading || rest.disabled} {...(rest as object)}>
      {loading ? <Loader2 className="spin" size={16} /> : null}
      {children}
    </motion.button>
  );
}

// ---------- Field ----------
export function Field({ label, hint, children, right }: { label: ReactNode; hint?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="field">
      <div className="field-head">
        <span className="field-label">{label}</span>
        {right}
      </div>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

// ---------- Secret input (never shows the stored value; empty = keep current) ----------
export function SecretInput({ saved, placeholder, onSave }: { saved: boolean; placeholder: string; onSave: (v: string) => Promise<void> | void }) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    if (!value.trim()) return;
    setBusy(true);
    try {
      await onSave(value.trim());
      setValue("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="secret">
      <input
        type={show ? "text" : "password"}
        value={value}
        placeholder={saved ? "•••••••• saved — paste to replace" : placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        onBlur={commit}
        spellCheck={false}
        autoComplete="off"
      />
      <AnimatePresence>
        {saved && !value && (
          <motion.span className="badge ok" initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }}>
            saved
          </motion.span>
        )}
      </AnimatePresence>
      <button type="button" className="icon-btn" onClick={() => setShow((s) => !s)} title={show ? "Hide" : "Show"}>
        {busy ? <Loader2 className="spin" size={16} /> : show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

// ---------- Slider (commits after you stop dragging) ----------
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  hint,
  onCommit,
}: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  hint?: ReactNode;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => setV(value), [value]);
  const pct = ((v - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <div className="field-head">
        <span className="field-label">{label}</span>
        <motion.span key={v} className="slider-val" initial={{ y: -4, opacity: 0.4 }} animate={{ y: 0, opacity: 1 }}>
          {v}
          {unit}
        </motion.span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        style={{ ["--pct" as string]: `${pct}%` }}
        onChange={(e) => {
          const n = Number(e.target.value);
          setV(n);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => onCommit(n), 350);
        }}
      />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

// ---------- Card ----------
export function Card({ title, icon, right, children, className = "", delay = 0 }: { title?: ReactNode; icon?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.section
      className={`card ${className}`}
      initial={{ opacity: 0, y: 16, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.45, delay, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {title && (
        <header className="card-head">
          <h2>
            {icon}
            {title}
          </h2>
          {right}
        </header>
      )}
      {children}
    </motion.section>
  );
}

// ---------- Toasts ----------
type Toast = { id: number; kind: "error" | "ok" | "info"; text: string };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const n = useRef(0);
  const push = (text: string, kind: Toast["kind"] = "info") => {
    const id = n.current++;
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 4000);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              className={`toast toast-${t.kind}`}
              initial={{ opacity: 0, x: 60, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 60, scale: 0.9 }}
              transition={spring}
              onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

/** Wrap an async action so failures become toasts. */
export function useAction() {
  const toast = useToast();
  return <A extends unknown[]>(fn: (...a: A) => Promise<unknown>, ok?: string) =>
    async (...a: A) => {
      try {
        await fn(...a);
        if (ok) toast(ok, "ok");
      } catch (e) {
        toast((e as Error).message, "error");
      }
    };
}
