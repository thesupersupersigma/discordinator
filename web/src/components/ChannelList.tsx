import { AnimatePresence, motion } from "motion/react";
import { AtSign, Circle, Eye, EyeOff, Hash, Megaphone, Search, Users, Volume2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { ChannelInfo, WatchedChannel } from "../../../shared/types.ts";

const ICON: Record<number, React.ReactNode> = {
  0: <Hash size={16} />,
  2: <Volume2 size={16} />,
  5: <Megaphone size={16} />,
  1: <AtSign size={16} />,
  3: <Users size={16} />,
};

export function ChannelList({
  title,
  channels,
  error,
  watched,
  recording,
  onToggle,
  onRecord,
}: {
  title: string;
  channels: ChannelInfo[] | null;
  error: string | null;
  watched: WatchedChannel[];
  recording: string[];
  onToggle: (c: ChannelInfo, on: boolean) => void;
  onRecord: (c: ChannelInfo, on: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const watchedIds = new Set(watched.map((w) => w.id));

  const groups = useMemo(() => {
    const list = (channels ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
    const out: { category: string | null; items: ChannelInfo[] }[] = [];
    for (const c of list) {
      const cat = c.category ?? null;
      const last = out[out.length - 1];
      if (last && last.category === cat) last.items.push(c);
      else out.push({ category: cat, items: [c] });
    }
    return out;
  }, [channels, q]);

  let i = 0;
  return (
    <aside className="channels">
      <div className="channels-head">
        <AnimatePresence mode="wait">
          <motion.h3 key={title} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }}>
            {title}
          </motion.h3>
        </AnimatePresence>
        <div className="search">
          <Search size={14} />
          <input placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="channels-scroll">
        {error && <div className="empty err">{error}</div>}
        {!error && channels === null && Array.from({ length: 10 }, (_, k) => <div key={k} className="chan skeleton" style={{ width: `${55 + ((k * 37) % 40)}%` }} />)}
        {!error && channels?.length === 0 && <div className="empty">Nothing here.</div>}
        {groups.map((g) => (
          <div key={(g.category ?? "") + g.items[0].id}>
            {g.category && <div className="chan-cat">{g.category}</div>}
            {g.items.map((c) => {
              const on = watchedIds.has(c.id);
              const delay = Math.min(i++ * 0.012, 0.4);
              const rec = recording.includes(c.id);
              return (
                <div key={c.id} className="chan-row">
                <motion.button
                  className={`chan ${on ? "watched" : ""}`}
                  onClick={() => onToggle(c, !on)}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay }}
                  whileTap={{ scale: 0.98 }}
                  title={on ? "Click to stop watching" : "Click to let the AI watch this channel"}
                >
                  <span className="chan-icon">{ICON[c.type] ?? <Hash size={16} />}</span>
                  <span className="chan-name">{c.name}</span>
                  <motion.span className="chan-eye" animate={{ scale: on ? 1 : 0.85, opacity: on ? 1 : 0.35 }}>
                    {on ? <Eye size={15} /> : <EyeOff size={15} />}
                  </motion.span>
                </motion.button>
                {on && c.type !== 1 && c.type !== 3 && ( // a sibling, not inside the row's button: a click here never toggles watching
                  <button className={`icon-btn chan-rec ${rec ? "on" : ""}`} aria-pressed={rec} aria-label={`${rec ? "Stop recording" : "Record"} #${c.name}`} title={rec ? "Stop recording this channel" : "Start a study recording of this channel"} onClick={() => onRecord(c, !rec)}>
                    <Circle size={12} fill={rec ? "currentColor" : "none"} />
                  </button>
                )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </aside>
  );
}
