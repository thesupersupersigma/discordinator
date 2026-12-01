import { AnimatePresence, motion } from "motion/react";
import { CornerDownRight, PencilLine, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Draft } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Button, useAction } from "./ui.tsx";

function DraftCard({ d }: { d: Draft }) {
  const [text, setText] = useState(d.content);
  const [sending, setSending] = useState(false);
  const act = useAction();
  const send = act(async () => {
    setSending(true);
    try {
      await api.sendDraft(d.id, text);
    } finally {
      setSending(false);
    }
  });
  return (
    <motion.div
      layout
      className={`draft ${d.held ? "held" : ""}`}
      initial={{ opacity: 0, y: 20, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 80, transition: { duration: 0.25 } }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
    >
      <div className="draft-head">
        <span className="draft-where">{d.channelLabel}</span>
        <span className="muted">{new Date(d.createdAt).toLocaleTimeString()}</span>
      </div>
      {d.held && <div className="draft-held">Possible crisis message. Only sent if you send it.</div>}
      {d.replyToText && (
        <div className="draft-reply">
          <CornerDownRight size={13} /> {d.replyToText}
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(6, Math.max(2, Math.ceil(text.length / 60)))} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && send()} />
      <div className="draft-actions">
        <span className="hint">Ctrl+Enter to send</span>
        <Button variant="subtle" onClick={act(() => api.discardDraft(d.id))}>
          <Trash2 size={15} /> Toss
        </Button>
        <Button variant="primary" loading={sending} onClick={send}>
          <Send size={15} /> Send
        </Button>
      </div>
    </motion.div>
  );
}

export function DraftsPanel({ drafts }: { drafts: Draft[] }) {
  return (
    <AnimatePresence>
      {drafts.length > 0 && (
        <motion.section className="card drafts" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
          <header className="card-head">
            <h2>
              <PencilLine size={18} /> Drafts
              <motion.span key={drafts.length} className="count" initial={{ scale: 1.6 }} animate={{ scale: 1 }}>
                {drafts.length}
              </motion.span>
            </h2>
          </header>
          <div className="drafts-list">
            <AnimatePresence initial={false}>
              {[...drafts].reverse().map((d) => (
                <DraftCard key={d.id} d={d} />
              ))}
            </AnimatePresence>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
