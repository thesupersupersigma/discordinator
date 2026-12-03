import { CalendarClock, TriangleAlert } from "lucide-react";
import type { AppState } from "../../../shared/types.ts";
import { Card, Slider, Switch } from "./ui.tsx";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The hours the account is around, and its status to match. */
export function ScheduleCard({ state, set }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const c = state.config;
  const flip = (d: number, h: number) => set({ scheduleGrid: c.scheduleGrid.map((row, i) => (i === d ? row.slice(0, h) + (row[h] === "1" ? "0" : "1") + row.slice(h + 1) : row)) });
  return (
    <Card title="Schedule" icon={<CalendarClock size={18} />} delay={0.152}>
      <Switch
        checked={c.schedule}
        onChange={(v) => set({ schedule: v })}
        label="Only around at these hours"
        hint="Outside them it doesn't answer on its own. Pings and DMs that come in meanwhile are answered when it's back, if they're still fresh. ⚡ and what you do yourself ignore it. In each server's persona timezone, or this PC's."
      />
      {c.schedule && (
        <>
          <div className="week" role="group" aria-label="Hours it's around, Monday to Sunday">
            {DAYS.map((d, i) => (
              <div key={d} className="week-row">
                <span>{d}</span>
                {[...c.scheduleGrid[i]].map((on, h) => (
                  <button key={h} type="button" className={on === "1" ? "on" : ""} aria-pressed={on === "1"} aria-label={`${d} ${h}:00`} title={`${d} ${h}:00–${h + 1}:00`} onClick={() => void flip(i, h)} />
                ))}
              </div>
            ))}
            <div className="week-row week-hours" aria-hidden>
              <span />
              {Array.from({ length: 24 }, (_, h) => <i key={h}>{h % 6 ? "" : h}</i>)}
            </div>
          </div>
          <Slider label="Shift the hours every day by up to ±" value={c.scheduleJitterMin} min={0} max={120} step={5} unit=" min" onCommit={(v) => set({ scheduleJitterMin: v })} />
          <Slider label="Chance of a day off" value={c.dayOffChance} min={0} max={50} unit="%" onCommit={(v) => set({ dayOffChance: v })} />
          <Slider label="When back, answer pings from the last" value={c.awayMaxAgeMin} min={0} max={720} step={10} unit=" min" onCommit={(v) => set({ awayMaxAgeMin: v })} hint="Older ones are dropped. The model is told how long ago they were sent." />
          <Switch checked={c.presence} onChange={(v) => set({ presence: v })} label="Set my status to match" hint="Online while around, idle near the edges, invisible while away." />
          {c.presence && (
            <div className="warn-box">
              <TriangleAlert size={16} /> This changes the account's status everywhere, in every server and for every friend: it's a user account. Turning it off leaves the status as it was last set.
            </div>
          )}
        </>
      )}
    </Card>
  );
}
