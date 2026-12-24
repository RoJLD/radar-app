// Where the user stands in a follow (wi-radar-progress-tracking, SPEC §4.1): « Vu » on an episode or a chapter moves
// the follow's progress to that number, and the releases a check finds raise its total, so « N de retard » counts what
// came out since. the owner's choice, 2026-12-07 (« Oui, dans Radar »; ADR « Radar tracks where its user stands »).
import type { Progress } from "./model.ts";

export type Step = "ep" | "ch";

const UNITS: Record<Step, string> = { ep: "épisodes", ch: "chapitres" };

/** An entry's number and step, from its external id (`…:ep12`, `…:ch105` or `…:ch105.5`); null for the others. */
export function entryNumber(externalId: string): { step: Step; n: number } | null {
  const m = /:(ep|ch)(\d{1,6})(?:\.\d+)?$/.exec(externalId);
  return m ? { step: m[1] as Step, n: Number(m[2]) } : null;
}

/** The step a progress counts in, from its unit (free text: « épisodes », « chapters »…); null when it counts neither. */
export function stepOf(unit: string): Step | null {
  const u = unit.trim().toLowerCase();
  if (/^(é|e)p/.test(u)) return "ep";
  if (/^ch/.test(u)) return "ch";
  return null;
}

/**
 * The progress after seeing an entry numbered n: done moves up to n (never down: seeing an old one changes nothing),
 * the total is at least what was released. A follow without progress starts counting in the entry's step; one that
 * counts in another unit (a volume, a season) is left as it is.
 */
export function afterSeen(p: Progress | null, step: Step, n: number, released: number): Progress | null {
  if (p && stepOf(p.unit) !== step) return p;
  const done = Math.max(p?.done ?? 0, n);
  return { done, total: Math.max(p?.total ?? 0, released, done), unit: p?.unit ?? UNITS[step] };
}

/** The progress after a check released entries up to `released`: its total raised, nothing else. */
export function afterReleased(p: Progress | null, step: Step, released: number): Progress | null {
  if (!p || stepOf(p.unit) !== step || released <= p.total) return p;
  return { ...p, total: released };
}

/** The highest number among entries of a step. */
export function highest(externalIds: string[], step: Step): number {
  let max = 0;
  for (const id of externalIds) {
    const e = entryNumber(id);
    if (e && e.step === step && e.n > max) max = e.n;
  }
  return max;
}
