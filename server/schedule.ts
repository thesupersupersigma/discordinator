// Weekly schedule: the hours the account is "around", in a timezone, shifted a little every day so it isn't robotic.
import { createHash } from "node:crypto";
import type { Config } from "../shared/types.ts";

export type Around = "on" | "edge" | "off"; // edge = within EDGE of coming or going: idle
const EDGE = 15 * 60_000;
const DAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const formats = new Map<string, Intl.DateTimeFormat>();

/** Weekday (0 = Monday), hour and date at `t`, in `tz` (null = this PC's). */
function parts(t: number, tz: string | null) {
  const key = tz ?? "";
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat("en-US", { timeZone: tz ?? undefined, weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }));
  const p = Object.fromEntries(formats.get(key)!.formatToParts(t).map((x) => [x.type, x.value]));
  return { day: DAYS[p.weekday], hour: Number(p.hour), date: `${p.year}-${p.month}-${p.day}` };
}

/** The same number in [0, 1) all day: today's shift and day off don't change from one minute to the next. */
const seeded = (s: string) => createHash("sha256").update(s).digest().readUInt32BE(0) / 2 ** 32;

export function around(cfg: Pick<Config, "scheduleGrid" | "scheduleJitterMin" | "dayOffChance">, tz: string | null, t = Date.now()): Around {
  const { date } = parts(t, tz);
  if (seeded(`${date} off`) * 100 < cfg.dayOffChance) return "off";
  const shift = (seeded(`${date} shift`) * 2 - 1) * cfg.scheduleJitterMin * 60_000;
  const on = (dt: number) => {
    const p = parts(t - shift + dt, tz);
    return cfg.scheduleGrid[p.day]?.[p.hour] === "1";
  };
  if (!on(0)) return "off";
  return on(-EDGE) && on(EDGE) ? "on" : "edge";
}

/** Weekdays 17–24, weekends 11–24. */
export const DEFAULT_GRID = [..."01234"].map(() => "0".repeat(17) + "1".repeat(7)).concat(["0".repeat(11) + "1".repeat(13), "0".repeat(11) + "1".repeat(13)]);
