// The digest (SPEC §7): one summary per period instead of one notification per item. Pure: the periods in a time
// zone's calendar (Monday's midnight in Paris, daylight-saving changes included) and the digest of a period's items.
import { DIGEST_FREQUENCIES, PRIORITIES, type DigestFrequency, type Item, type Priority } from "./model.ts";

export { DIGEST_FREQUENCIES, type DigestFrequency };

/** The zone whose calendar cuts the periods: the owner's, until a user has a zone of their own. */
export const DIGEST_TIME_ZONE = "Europe/Paris";

/** A period [start, end): two instants, ISO in UTC, as the store stamps its rows. */
export interface Period {
  start: string;
  end: string;
}

export interface Digest {
  id: string;
  periodStart: string;
  periodEnd: string;
  counts: Record<Priority, number>;
  /** The period's items, by priority (now, week, later), newest first within one. */
  itemIds: string[];
  createdAt: string;
}

const DAY_MS = 86_400_000;

interface Day {
  y: number;
  m: number; // 1..12
  d: number;
}

export function wallClock(instant: Date, zone: string): Day & { h: number; min: number; s: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: n("year"), m: n("month"), d: n("day"), h: n("hour"), min: n("minute"), s: n("second") };
}

/** The zone's offset from UTC at an instant, in milliseconds (Paris: +1 h in winter, +2 h in summer). */
function offsetMs(instant: Date, zone: string): number {
  const w = wallClock(instant, zone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a calendar day starts in the zone (its local midnight). */
export function zonedMidnight(day: Day, zone: string = DIGEST_TIME_ZONE): Date {
  const asUtc = Date.UTC(day.y, day.m - 1, day.d);
  let t = asUtc - offsetMs(new Date(asUtc), zone);
  t = asUtc - offsetMs(new Date(t), zone); // once more: the offset at the day's own midnight, across a change
  return new Date(t);
}

function addDays(day: Day, n: number): Day {
  const t = new Date(Date.UTC(day.y, day.m - 1, day.d) + n * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/**
 * The last finished period at `now`: weekly, the week from Monday 00:00 to the next Monday 00:00 (the zone's
 * calendar); daily, yesterday; off, none. `next` is when the following period ends, its digest then ready.
 */
export function lastPeriod(now: Date, frequency: DigestFrequency, zone: string = DIGEST_TIME_ZONE): (Period & { next: string }) | null {
  if (frequency === "off") return null;
  const w = wallClock(now, zone);
  const today: Day = { y: w.y, m: w.m, d: w.d };
  const length = frequency === "daily" ? 1 : 7;
  const sinceMonday = (new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay() + 6) % 7;
  const endDay = frequency === "daily" ? today : addDays(today, -sinceMonday);
  return {
    start: zonedMidnight(addDays(endDay, -length), zone).toISOString(),
    end: zonedMidnight(endDay, zone).toISOString(),
    next: zonedMidnight(addDays(endDay, length), zone).toISOString(),
  };
}

/**
 * The digest of a period: the items that arrived in it and are still unseen, by priority then newest first, and
 * their counts. The caller stores it with an id and a date.
 */
export function buildDigest(items: readonly Item[], period: Period): Omit<Digest, "id" | "createdAt"> {
  const rank = (p: Priority) => PRIORITIES.indexOf(p);
  const chosen = items
    .filter((i) => !i.seen && i.createdAt >= period.start && i.createdAt < period.end)
    .sort((a, b) => rank(a.priority) - rank(b.priority) || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const counts: Record<Priority, number> = { now: 0, week: 0, later: 0 };
  for (const i of chosen) counts[i.priority]++;
  return { periodStart: period.start, periodEnd: period.end, counts, itemIds: chosen.map((i) => i.id) };
}
