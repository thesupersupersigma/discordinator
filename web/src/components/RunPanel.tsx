import { AnimatePresence, motion } from "motion/react";
import { AtSign, Hash, OctagonX, Play, Radio, Square, X, Zap } from "lucide-react";
import { useState } from "react";
import type { AppState } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useAction } from "./ui.tsx";

const TRIGGER_TEXT = { mention: "replies when pinged / replied to / DM'd", all: "replies to anything", manual: "only replies when you hit ⚡" };

export function RunPanel({ state, onState }: { state: AppState; onState: (s: AppState) => void }) {
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const c = state.config;
  const running = state.running;

  const toggle = act(async () => {
    setBusy(true);
    try {
      onState(await api.run(!running));
    } finally {
      setBusy(false);
    }
  });

  return (
    <motion.section className={`card run ${running ? "is-running" : ""}`} layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
      <div className="run-top">
        <motion.button className={`run-btn ${running ? "on" : ""}`} onClick={toggle} disabled={busy} whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.94 }}>
          {running && (
            <>
              <motion.span className="ring" animate={{ scale: [1, 1.6], opacity: [0.6, 0] }} transition={{ duration: 1.6, repeat: Infinity }} />
              <motion.span className="ring" animate={{ scale: [1, 1.6], opacity: [0.6, 0] }} transition={{ duration: 1.6, repeat: Infinity, delay: 0.8 }} />
            </>
          )}
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={running ? "stop" : "play"} initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0, rotate: 90 }}>
              {running ? <Square size={26} fill="currentColor" /> : <Play size={28} fill="currentColor" />}
            </motion.span>
          </AnimatePresence>
        </motion.button>

        <div className="run-info">
          <AnimatePresence mode="wait">
            <motion.h2 key={`${running} ${c.killAll}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className={c.killAll ? "killed-text" : running ? "accent-text" : ""}>
              {c.killAll ? "Kill switch is on" : running ? "AI is live" : "AI is asleep"}
            </motion.h2>
          </AnimatePresence>
          <div className="chips">
            <span className="chip">
              <Radio size={12} /> {state.providers[c.provider].label} · {c.model || "no model"}
            </span>
            <span className="chip">{TRIGGER_TEXT[c.trigger]}</span>
            <span className={`chip ${c.sendMode === "auto" ? "chip-hot" : ""}`}>{c.sendMode === "auto" ? "auto-sends" : "drafts for approval"}</span>
          </div>
        </div>
      </div>

      <div className="watched">
        <AnimatePresence initial={false}>
          {c.watched.length === 0 && (
            <motion.div className="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              👈 click channels on the left to let the AI watch them
            </motion.div>
          )}
          {c.watched.map((w) => (
            <motion.div
              key={w.id}
              layout
              className={`watch-chip ${c.stoppedChannels[w.id] ? "stopped" : ""}`}
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ type: "spring", stiffness: 500, damping: 30 }}
            >
              {w.guildId ? <Hash size={14} /> : <AtSign size={14} />}
              {state.live.recording.includes(w.id) && <span className="rec-dot" role="img" aria-label="recording" title="Recording" />}
              <span className="watch-name">
                {w.guildId && <span className="muted">{w.guildName} › </span>}
                {w.name}
              </span>
              <button className="icon-btn zap" title="Make the AI reply right now" onClick={act(() => api.replyNow(w.id), "on it…")}>
                <Zap size={14} />
              </button>
              {c.stoppedChannels[w.id] ? (
                <button className="icon-btn resume" title="Let the AI back in here" aria-label={`Resume AI in ${w.name}`} onClick={act(async () => onState(await api.kill("channel", false, w)))}>
                  <Play size={14} />
                </button>
              ) : (
                <button className="icon-btn" title="Kill switch for this channel" aria-label={`Stop the AI in ${w.name}`} onClick={act(async () => onState(await api.kill("channel", true, w)))}>
                  <OctagonX size={14} />
                </button>
              )}
              <button className="icon-btn" title="Stop watching" onClick={act(async () => onState(await api.watch(w, false)))}>
                <X size={14} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}
