import { AnimatePresence, motion } from "motion/react";
import { Hand, OctagonX, Play, ShieldOff, TriangleAlert, X } from "lucide-react";
import type { AppState } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Button, useAction } from "./ui.tsx";

/** Sits on top of everything until it's dealt with. */
export function AlertBanner({ state, onState }: { state: AppState; onState: (s: AppState) => void }) {
  const act = useAction();
  return (
    <div className="alerts" role="alert">
      <AnimatePresence>
        {[...state.live.alerts].reverse().map((a) => {
          const on = (action: "dismiss" | "takeover" | "pause" | "resume") => act(async () => onState(await api.alert(a.id, action)));
          const user = a.user;
          const killed = !!user && state.config.killedUsers.some((u) => u.id === user.id);
          return (
            <motion.section key={a.id} layout className={`alert alert-${a.kind}`} initial={{ opacity: 0, y: -30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -30 }}>
              <TriangleAlert size={22} />
              <div className="alert-body">
                <div className="alert-title">{a.reason}</div>
                <div className="alert-where">
                  {a.channelLabel} · {new Date(a.t).toLocaleTimeString()}
                </div>
                {a.messages.length > 0 && (
                  <ul className="alert-msgs">
                    {a.messages.map((m, i) => (
                      <li key={i}>
                        <b>{m.author}</b> {m.text}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="alert-actions">
                  {a.kind === "pressing" || a.kind === "loop" ? (
                    <>
                      <Button variant="primary" onClick={on("takeover")}>
                        <Hand size={15} /> I'll take over
                      </Button>
                      <Button onClick={on("resume")}>
                        <Play size={15} /> Resume AI
                      </Button>
                    </>
                  ) : a.kind === "question" ? (
                    <>
                      <Button variant="primary" onClick={on("takeover")}>
                        <Hand size={15} /> I'll take over
                      </Button>
                      <Button variant="danger" onClick={on("pause")}>
                        <OctagonX size={15} /> Pause channel
                      </Button>
                      <Button onClick={on("dismiss")}>Dismiss</Button>
                    </>
                  ) : (
                    <Button onClick={on("dismiss")}>Got it</Button>
                  )}
                  {user && !killed && (a.kind === "minor" || a.kind === "dm") && (
                    <Button variant="danger" onClick={act(async () => onState(await api.kill("user", true, user)))}>
                      <ShieldOff size={15} /> Never answer {user.name}
                    </Button>
                  )}
                  {user && killed && a.kind === "minor" && (
                    <Button onClick={act(async () => onState(await api.kill("user", false, user)))}>
                      <Play size={15} /> Keep answering {user.name}
                    </Button>
                  )}
                </div>
              </div>
              {(a.kind === "pressing" || a.kind === "loop") && (
                <button className="icon-btn" title="Hide this (the channel stays paused)" aria-label="Hide this alert" onClick={on("dismiss")}>
                  <X size={16} />
                </button>
              )}
            </motion.section>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/** Three short beeps. Silent until the page has been clicked once (browser rule); the Windows toast covers that. */
export function beep() {
  try {
    const ctx = new AudioContext();
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.2;
      osc.frequency.value = 880;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.25);
      osc.stop(ctx.currentTime + i * 0.25 + 0.15);
    }
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // no audio device
  }
}
