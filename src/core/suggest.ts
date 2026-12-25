// What Radar proposes to follow, and why: works close to an anime followed (AniList's own recommendations) and, for a
// theme sorted by relevance, a podcast whose last episodes pass that sort. Each proposal says its reasons; the user
// takes it or not, and nothing is followed by itself.
import type { Follow } from "./model.ts";
import { plain, scoreOf, type Relevance } from "./relevance.ts";
import { wordIn } from "./report.ts";
import type { Entry } from "./sources.ts";

export interface Proposal {
  /** `work`: a follow of its own; `feed`: a source for the theme it was found for. */
  kind: "work" | "feed";
  source: string;
  ref: string;
  title: string;
  detail: string;
  url: string | null;
  /** Why, for the follow it was found from. */
  why: string[];
  /** How strongly its source recommends it, to order the proposals. */
  strength: number;
}

/** Why a proposal is there: the follow it comes from, the words for it, the strength. */
export interface Reason {
  followId: string;
  why: string[];
  strength: number;
}

export interface Suggestion extends Omit<Proposal, "why" | "strength"> {
  id: string;
  reasons: Reason[];
  createdAt: string;
}

export interface LookContext {
  follow: Follow;
  /** The follow's sources' references, by adapter id. */
  refs: { source: string; ref: string }[];
  /** The titles the follow kept, for its words as they are written. */
  titles: string[];
  /** Whether the user already follows it, or was already offered it. */
  known: (source: string, ref: string) => boolean;
  fetch: typeof fetch;
  now: Date;
}

/** Looks for something close to a follow; null when it has nothing to say of that kind of follow. */
export type Look = (ctx: LookContext) => Promise<Proposal[]> | null;

/** What to search a theme with: its most frequent topics as its titles write them, each with its context. */
export function searchesOf(r: Relevance, titles: string[], max = 3): string[] {
  const count = (w: string) => titles.filter((t) => scoreOf({ topics: [w], context: [], excluded: [], minimum: 1 }, t) > 0).length;
  const seen = r.topics.map((w) => ({ w, n: count(w) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  // without a title yet, the keywords that read as whole words: the longest say the most
  const words = seen.length ? seen.map((x) => wordIn(x.w, titles)) : [...r.topics].sort((a, b) => b.length - a.length);
  const context = r.context.map((w) => ({ w, n: count(w) })).sort((a, b) => b.n - a.n)[0];
  const around = context?.n ? wordIn(context.w, titles) : "";
  return words.slice(0, max).map((w) => (around && !plain(w).includes(plain(around)) ? `${w} ${around}` : w));
}

const LAST = 10;
const RECENT_DAYS = 45;
const LEAST = 3;

/** How well a feed suits a theme: how many of its last ten entries pass the sort; null when too few, or when it sleeps. */
export function fitOf(r: Relevance, entries: Entry[], now: Date): { passing: number; of: number; last: string } | null {
  const last = entries.slice(0, LAST);
  const newest = last[0]?.publishedAt;
  if (!newest || now.getTime() - Date.parse(newest) > RECENT_DAYS * 86_400_000) return null;
  const passing = last.filter((e) => scoreOf(r, e.title, e.summary) >= r.minimum).length;
  return passing >= LEAST ? { passing, of: last.length, last: newest } : null;
}
