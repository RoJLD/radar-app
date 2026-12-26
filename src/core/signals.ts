// The subjects on the rise: words, and pairs of words, that the titles hold much more than before. The titles are
// compared, nothing else: a fact ten publishers tell counts once, and what the user already asked for (their keywords)
// is told apart from what they did not. Pure: GET /api/signals and the reports read it.
import { InputError, type Follow, type Item } from "./model.ts";
import { found, plain } from "./relevance.ts";
import { dateOf, publisherOf } from "./report.ts";
import { storiesOf } from "./stories.ts";
import { titleOf, tokens } from "./words.ts";

/** What makes a signal. data/signals.json on the host changes any of them, without a new version. */
export const DEFAULT_SIGNALS = {
  /** The window that is read, and the one before it that it is compared with. */
  recentDays: 14,
  beforeDays: 56,
  /** The least facts and publishers in the window. */
  facts: 3,
  publishers: 3,
  /** How far above what was expected: 3 lets 3 facts in when there was none before, 6 when one was expected. */
  strength: 3,
  /** A follow with fewer titles than this in the window before is left out: all of it would be new. */
  history: 15,
  /** How far back the opposite views on one subject are looked for (core/debates.ts). */
  viewDays: 60,
  /** The most subjects shown. */
  shown: 6,
};
export type SignalSettings = typeof DEFAULT_SIGNALS;

/** Checks data/signals.json: the thresholds it names, the others as they are. */
export function parseSignals(v: unknown): SignalSettings {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new InputError("signals", "the signals' settings must be an object");
  const out = { ...DEFAULT_SIGNALS };
  for (const [k, n] of Object.entries(v)) {
    if (!(k in out)) throw new InputError(k, `${k} is not one of ${Object.keys(out).join(", ")}`);
    if (typeof n !== "number" || !(n > 0) || n > 1000) throw new InputError(k, `${k} must be a number above 0, at most 1000`);
    out[k as keyof SignalSettings] = n;
  }
  return out;
}

export interface Signal {
  /** The subject as the titles write it most. */
  term: string;
  /** Its words without their endings: what names it from one day to the next. */
  key: string;
  /** The facts that hold it, in the window and before. */
  count: number;
  before: number;
  publishers: string[];
  /** One of the user's keywords already names it. */
  yours: boolean;
  /** The items, newest first. */
  items: Item[];
}

const DAY_MS = 86_400_000;
/** Two subjects that share this much of their titles are one. */
const ALIKE = 0.6;
/** Words that say nothing alone (their stems). */
const GENERIC = new Set("annonc lance lancer lancen decouv consei guide etude enquet rappor chiffr expert questi repons episod podcas video articl direct janvie fevrie mars avril juin juille aout septem octobr novemb decemb premie dernie grand grande grands petit petite cinq quatre dix mieux jamais toujou aujour demain monde entrep social".split(" "));
/** Between two words of one phrase: spaces, small words, apostrophes and hyphens, no punctuation. */
const LINK = /^[\p{L}\s'’-]{1,12}$/u;

/** A title's subjects, each once: its words, and its pairs of neighbours. */
export function termsOf(title: string): Map<string, string> {
  const list = tokens(title);
  const text = titleOf(title);
  const out = new Map<string, string>();
  const word = (t: (typeof list)[number]) => !/^\d+$/.test(t.stem);
  list.forEach((t, i) => {
    if (word(t) && !GENERIC.has(t.stem)) out.set(t.stem, t.text);
    const next = list[i + 1];
    if (next && (word(t) || word(next)) && !(GENERIC.has(t.stem) && GENERIC.has(next.stem)) && LINK.test(text.slice(t.end, next.at))) out.set(`${t.stem} ${next.stem}`, text.slice(t.at, next.end));
  });
  return out;
}

interface Seen {
  facts: Set<string>;
  items: Item[];
  names: Map<string, number>;
}

function read(items: readonly Item[]): { terms: Map<string, Seen>; facts: number } {
  const factOf = new Map(storiesOf(items).flatMap((s) => s.items.map((i) => [i.id, s.items[0]!.id] as const)));
  const terms = new Map<string, Seen>();
  const facts = new Set<string>();
  for (const i of items) {
    const fact = factOf.get(i.id) ?? i.id;
    facts.add(fact);
    for (const [key, name] of termsOf(i.title)) {
      const t: Seen = terms.get(key) ?? { facts: new Set(), items: [], names: new Map() };
      t.facts.add(fact);
      t.items.push(i);
      t.names.set(name, (t.names.get(name) ?? 0) + 1);
      terms.set(key, t);
    }
  }
  return { terms, facts: facts.size };
}

export interface Reading {
  /** The user's own, to tell their subjects apart. */
  keywords?: readonly string[];
  settings?: SignalSettings;
  /** Whether the user hid a subject, by its key. */
  hidden?: (key: string) => boolean;
}

/** The subjects of `recent` that `before` held much less, the strongest first. */
export function risingOf(recent: readonly Item[], before: readonly Item[], { keywords = [], settings = DEFAULT_SIGNALS, hidden = () => false }: Reading = {}): Signal[] {
  const [now, then] = [read(recent), read(before)];
  if (!then.facts) return [];
  const words = keywords.map(plain);
  const all = [...now.terms].flatMap(([key, t]) => {
    const publishers = [...new Set(t.items.map(publisherOf).filter(Boolean))];
    if (t.facts.size < settings.facts || publishers.length < settings.publishers) return [];
    const was = then.terms.get(key)?.facts.size ?? 0;
    const expected = (was * now.facts) / then.facts;
    const strength = (t.facts.size - expected) / Math.sqrt(expected + 1);
    if (strength < settings.strength) return [];
    const term = [...t.names].sort((a, b) => b[1] - a[1])[0]![0];
    const items = [...t.items].sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
    return [{ strength, signal: { term, key, count: t.facts.size, before: was, publishers, yours: found(plain(term), words).length > 0, items } }];
  });
  all.sort((a, b) => b.strength - a.strength || b.signal.key.length - a.signal.key.length || a.signal.key.localeCompare(b.signal.key));
  const kept: Signal[] = [];
  for (const { signal: s } of all) {
    const ids = new Set(s.items.map((i) => i.id));
    const twin = kept.findIndex((k) => k.items.filter((i) => ids.has(i.id)).length >= ALIKE * Math.min(k.items.length, ids.size));
    if (twin < 0) kept.push(s);
    // « semaine de quatre jours » says more than « quatre »
    else if (s.key.includes(" ") && !kept[twin]!.key.includes(" ") && s.count >= 0.7 * kept[twin]!.count) kept[twin] = s;
  }
  return kept.filter((s) => !hidden(s.key)).slice(0, settings.shown);
}

/** The feeds' items dated in the `days` before `end` (an instant). */
export const within = (items: readonly Item[], end: number, days: number): Item[] =>
  items.filter((i) => {
    const at = Date.parse(dateOf(i));
    return i.source === "rss" && at < end && at >= end - days * DAY_MS;
  });

/** The subjects on the rise among what the user follows; `enough` is false while no follow has a past to compare with. */
export function signalsOf(items: readonly Item[], follows: readonly Follow[], now: Date, settings: SignalSettings = DEFAULT_SIGNALS, hidden?: Reading["hidden"]): { enough: boolean; rising: Signal[] } {
  const start = now.getTime() - settings.recentDays * DAY_MS;
  const before = within(items, start, settings.beforeDays);
  const known = new Set(follows.filter((f) => before.filter((i) => i.followId === f.id).length >= settings.history).map((f) => f.id));
  const of = (list: Item[]) => list.filter((i) => known.has(i.followId));
  const keywords = follows.flatMap((f) => [f.name, ...(f.relevance ? [...f.relevance.topics, ...f.relevance.context] : [])]);
  return { enough: known.size > 0, rising: risingOf(of(within(items, now.getTime(), settings.recentDays)), of(before), { keywords, settings, hidden }) };
}

/** The same in a report's period, without what its follow's keywords name (the report counts those itself). */
export function emergingOf(read: readonly Item[], all: readonly Item[], start: string, { keywords = [], settings = DEFAULT_SIGNALS, hidden }: Reading = {}): Signal[] {
  const before = within(all, Date.parse(start), settings.beforeDays);
  return before.length < settings.history ? [] : risingOf(read.filter((i) => i.source === "rss"), before, { keywords, settings, hidden }).filter((s) => !s.yours);
}
