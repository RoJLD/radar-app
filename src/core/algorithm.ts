// The user's own feed algorithm, as the server keeps it: profiles of weights they set, and the tastes they corrected.
// The page ranks (web/algo.js), so the feed moves under their eyes before anything is saved; here is only its check.
import { InputError } from "./model.ts";

/** Each criterion with the least and the most its weight may be. */
export const CRITERIA = { urgency: [0, 5], relevance: [0, 5], taste: [0, 5], fresh: [0, 5], length: [-5, 5], diversity: [0, 5], surprise: [0, 5] } as const;
export type Criterion = keyof typeof CRITERIA;

export interface Profile {
  name: string;
  weights: Record<Criterion, number>;
}

export interface Algorithm {
  /** Off, the feed is by priority. */
  on: boolean;
  /** The active profile's name. */
  active: string;
  profiles: Profile[];
  /** The tastes the user set by hand, by key; the others come from their « utile » and « pas pour moi ». */
  tastes: Record<string, number>;
}

const MAX_PROFILES = 12;
const MAX_TASTES = 300;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Checks an algorithm as the API gives it; null goes back to the page's own. */
export function parseAlgorithm(v: unknown): Algorithm | null {
  if (v === null) return null;
  if (!isObject(v)) throw new InputError("algorithm", "algorithm must be an object {on, active, profiles, tastes}");
  if (typeof v.on !== "boolean") throw new InputError("algorithm.on", "algorithm.on must be a boolean");
  if (!Array.isArray(v.profiles) || !v.profiles.length || v.profiles.length > MAX_PROFILES) throw new InputError("algorithm.profiles", `algorithm.profiles must be a list of 1 to ${MAX_PROFILES}`);
  const profiles = v.profiles.map((p: unknown): Profile => {
    if (!isObject(p) || typeof p.name !== "string" || !p.name.trim() || p.name.trim().length > 40) throw new InputError("algorithm.profiles", "a profile has a name of 1 to 40 characters");
    if (!isObject(p.weights)) throw new InputError("algorithm.profiles", "a profile has weights");
    const weights = {} as Profile["weights"];
    for (const [k, [min, max]] of Object.entries(CRITERIA) as [Criterion, readonly [number, number]][]) {
      const w = p.weights[k];
      if (!whole(w, min, max)) throw new InputError(`algorithm.${k}`, `the weight ${k} must be an integer from ${min} to ${max}`);
      weights[k] = w;
    }
    return { name: p.name.trim(), weights };
  });
  if (new Set(profiles.map((p) => p.name)).size !== profiles.length) throw new InputError("algorithm.profiles", "two profiles have the same name");
  if (!profiles.some((p) => p.name === v.active)) throw new InputError("algorithm.active", "algorithm.active must name a profile");
  const tastes = v.tastes ?? {};
  if (!isObject(tastes) || Object.keys(tastes).length > MAX_TASTES || !Object.entries(tastes).every(([k, n]) => k.length <= 400 && whole(n, -5, 5))) {
    throw new InputError("algorithm.tastes", `algorithm.tastes must give at most ${MAX_TASTES} integers from -5 to 5`);
  }
  return { on: v.on, active: v.active as string, profiles, tastes: tastes as Record<string, number> };
}
