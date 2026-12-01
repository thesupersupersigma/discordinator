import { AnimatePresence, motion } from "motion/react";
import { Eraser, ListX, Terminal, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { api, type LogItem } from "../api.ts";
import { useAction } from "./ui.tsx";

const TAG: Record<string, string> = { info: "info", warn: "warn", error: "err", in: "msg", out: "sent", ai: "ai" };

export function LogFeed({ logs, onClear }: { logs: LogItem[]; onClear: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const act = useAction();
  const remove = (id: string, burst: boolean) => {
    if (confirm(burst ? "Delete every message of this reply on Discord?" : "Delete this message on Discord?")) void act(() => api.deleteMessage(id, burst))();
  };

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [logs]);

  return (
    <section className="card log">
      <header className="card-head">
        <h2>
          <Terminal size={18} /> Activity
        </h2>
        <button className="link" onClick={onClear}>
          <Eraser size={13} /> clear
        </button>
      </header>
      <div
        className="log-scroll"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {logs.length === 0 && <div className="empty">quiet so far…</div>}
        <AnimatePresence initial={false}>
          {logs.map((l) => (
            <motion.div key={l.id} className={`log-line lvl-${l.level} ${l.msg && l.msg.by !== "them" ? `mine-${l.msg.by} tint-${l.msg.tint}` : ""} ${l.msg?.deleted ? "deleted" : ""}`} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2 }}>
              <span className="log-time">{new Date(l.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
              <span className="log-tag">{l.msg?.by === "ai" ? "AI sent" : l.msg?.by === "you" ? "you sent" : (TAG[l.level] ?? l.level)}</span>
              <span className="log-text">
                {l.thinking ? (
                  <details>
                    <summary>{l.text}</summary>
                    {l.thinking}
                  </details>
                ) : (
                  <span className="log-words">{l.text}</span>
                )}
                {l.msg?.deleted && <span className="log-gone"> deleted</span>}
              </span>
              {l.msg && l.msg.by !== "them" && !l.msg.deleted && (
                <span className="log-actions">
                  {l.msg.burst && (
                    <button className="icon-btn" title="Delete the whole burst" aria-label="Delete the whole burst" onClick={() => remove(l.msg!.id, true)}>
                      <ListX size={14} />
                    </button>
                  )}
                  <button className="icon-btn" title="Delete this message" aria-label="Delete this message" onClick={() => remove(l.msg!.id, false)}>
                    <Trash2 size={14} />
                  </button>
                </span>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
}
