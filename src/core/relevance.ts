// The sort by relevance of a follow's entries: keywords the user sets per follow, scored on an entry's title and
// summary. An entry under the follow's least score is not kept; one far above it comes « this week », the others can
// wait. Pure, and applied by the store on each report, so it is the same for a local and a remote ingestor.
import { InputError, type Priority } from "./model.ts";

/** Keywords are the starts of words, compared without accents nor case. */
export interface Relevance {
  /** What the follow is about: 3 points each in the title, 1 in the summary (at most 3 from the summary). */
  topics: string[];
  /** At least one must appear, in the title or the summary (2 points in the title); none listed, nothing is asked. */
  context: string[];
  /** One of these in the title sets the entry aside; those of 5 letters or fewer match whole words only. */
  excluded: string[];
  /** The least score an entry is kept with. */
  minimum: number;
}

export const DEFAULT_MINIMUM = 4;
const MAX_KEYWORDS = 100;
const MAX_KEYWORD_LENGTH = 80;
const SHORT = 5;
/** Paid content, said in the summary. */
const SPONSORED = ["article sponsorise", "contenu sponsorise", "publi-redactionnel", "en partenariat commercial"];
/** An episode aired again: kept, but it can always wait. */
const REPEATS = ["rediff", "best of"];

/** The text as it is compared: lower case, without accents, straight apostrophes. */
export const plain = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");

export const escapeRe = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function found(text: string, words: readonly string[], whole = false): string[] {
  return words.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(w)}${whole ? "(?![\\p{L}\\p{N}_])" : ""}`, "u").test(text));
}

/** An entry's score; 0 sets it aside whatever the minimum. */
export function scoreOf(r: Relevance, title: string, summary = ""): number {
  const t = plain(title);
  const s = plain(summary);
  const [topics, context, excluded] = [r.topics, r.context, r.excluded].map((l) => [...new Set(l.map(plain))]) as [string[], string[], string[]];
  if (found(t, excluded.filter((w) => w.length > SHORT)).length || found(t, excluded.filter((w) => w.length <= SHORT), true).length) return 0;
  if (found(s, SPONSORED).length) return 0;
  if (context.length && !found(`${t} ${s}`, context).length) return 0;
  const inTitle = found(t, topics);
  const inSummary = found(s, topics).filter((w) => !inTitle.includes(w));
  return 3 * inTitle.length + Math.min(inSummary.length, 3) + (found(t, context).length ? 2 : 0);
}

export const isRepeat = (title: string): boolean => found(plain(title), REPEATS).length > 0;

/** A kept entry's priority: twice the minimum or more is for this week, the rest and the repeats can wait. */
export function relevancePriority(r: Relevance, score: number, title: string): Priority {
  return score >= 2 * r.minimum && !isRepeat(title) ? "week" : "later";
}

function keywords(v: unknown, field: string): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_KEYWORDS) throw new InputError(field, `${field} must be a list of at most ${MAX_KEYWORDS} keywords`);
  const out = v.map((w) => {
    if (typeof w !== "string" || !w.trim() || w.trim().length > MAX_KEYWORD_LENGTH) throw new InputError(field, `${field}: a keyword is a text of 1 to ${MAX_KEYWORD_LENGTH} characters`);
    return w.trim();
  });
  return [...new Set(out)];
}

/** Checks a follow's relevance as the API or an export gives it; null for none. */
export function parseRelevance(v: unknown): Relevance | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new InputError("relevance", "relevance must be an object {topics, context, excluded, minimum}");
  const o = v as Record<string, unknown>;
  const topics = keywords(o.topics, "relevance.topics");
  if (!topics.length) throw new InputError("relevance.topics", "relevance.topics needs at least one keyword");
  const minimum = o.minimum ?? DEFAULT_MINIMUM;
  if (!Number.isInteger(minimum) || (minimum as number) < 1 || (minimum as number) > 30) throw new InputError("relevance.minimum", "relevance.minimum must be an integer from 1 to 30");
  return { topics, context: keywords(o.context, "relevance.context"), excluded: keywords(o.excluded, "relevance.excluded"), minimum: minimum as number };
}
