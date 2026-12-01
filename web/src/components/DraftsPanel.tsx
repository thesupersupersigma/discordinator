import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowUp, CornerDownRight, PencilLine, Plus, Send, Trash2, X } from "lucide-react";
import { Fragment, useState, type KeyboardEvent } from "react";
import type { Draft, Part } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Button, useAction } from "./ui.tsx";

function DraftCard({ d, tag }: { d: Draft; tag: string }) {
  const [parts, setParts] = useState(() => d.parts.map((p) => ({ ...p, key: crypto.randomUUID() })));
  const change = (i: number, p: Partial<Part>) => setParts(parts.map((x, n) => (n === i ? { ...x, ...p } : x)));
  const swap = (i: number, j: number) => setParts(parts.map((x, n) => (n === i ? parts[j] : n === j ? parts[i] : x)));
  const onKeyDown = (e: KeyboardEvent) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && send();
  const [sending, setSending] = useState(false);
  const act = useAction();
  const send = act(async () => {
    setSending(true);
    try {
      await api.sendDraft(d.id, parts.map(({ text, edit }) => ({ text, edit })));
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
      {parts.map((p, i) => (
        <Fragment key={p.key}>
        <div className="draft-part">
          <textarea aria-label={`Message ${i + 1}`} value={p.text} onChange={(e) => change(i, { text: e.target.value })} rows={Math.min(6, Math.max(parts.length > 1 ? 1 : 2, Math.ceil(p.text.length / 60), p.text.split("\n").length))} onKeyDown={onKeyDown} />
          {parts.length > 1 && (
            <div className="draft-part-tools">
              <button className="link" title="Move up" aria-label={`Move message ${i + 1} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}><ArrowUp size={14} /></button>
              <button className="link" title="Move down" aria-label={`Move message ${i + 1} down`} disabled={i === parts.length - 1} onClick={() => swap(i, i + 1)}><ArrowDown size={14} /></button>
              <button className="link" title="Remove" aria-label={`Remove message ${i + 1}`} onClick={() => setParts(parts.filter((_, n) => n !== i))}><X size={14} /></button>
            </div>
          )}
        </div>
        {p.edit !== null && (
          <div className="draft-part draft-edit">
            <span className="hint">→ edits to:</span>
            <textarea aria-label={`Message ${i + 1} is edited to`} value={p.edit} rows={1} onChange={(e) => change(i, { edit: e.target.value })} onKeyDown={onKeyDown} />
            <div className="draft-part-tools">
              <button className="link" title="Don't edit it" aria-label={`Don't edit message ${i + 1}`} onClick={() => change(i, { edit: null })}><X size={14} /></button>
            </div>
          </div>
        )}
        </Fragment>
      ))}
      <button className="link draft-add" disabled={parts.length >= 20} onClick={() => setParts([...parts, { text: "", edit: null, key: crypto.randomUUID() }])}>
        <Plus size={13} /> add a message
      </button>
      {tag && <div className="hint">“{tag}” is added to the last one when it's sent.</div>}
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

export function DraftsPanel({ drafts, tag }: { drafts: Draft[]; tag: string }) {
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
                <DraftCard key={d.id} d={d} tag={tag} />
              ))}
            </AnimatePresence>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
