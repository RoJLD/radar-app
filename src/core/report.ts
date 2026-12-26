// A follow's report: what a week or a month brought, ready without asking. Its favourite, a selection of podcasts and
// articles, the topics on the rise and the sources gone silent. Pure: the store gives the items and keeps the result.
import { DIGEST_TIME_ZONE, wallClock, zonedMidnight, type Period } from "./digest.ts";
import { InputError, type Item } from "./model.ts";
import { escapeRe, found, isRepeat, plain } from "./relevance.ts";
import type { Signal } from "./signals.ts";
import { figuresLine, type Debate } from "./debates.ts";
import { isContested, type Story } from "./stories.ts";
import { trialFrom, type TrialIdea } from "./trials.ts";

export const REPORT_FREQUENCIES = ["weekly", "monthly"] as const;
export type ReportFrequency = (typeof REPORT_FREQUENCIES)[number];

/** How a follow wants its reports. */
export interface ReportSettings {
  every: ReportFrequency;
  /** Sent by e-mail, when the host can (core/delivery.ts). */
  email: boolean;
  /** A notification on the user's devices when it is ready. */
  notify: boolean;
  /** Opened by a few lines an AI writes, when the host has one (core/report-summary.ts). */
  summary: boolean;
}

export interface ReportEntry {
  itemId: string;
  title: string;
  url: string | null;
  audioUrl: string | null;
  /** Who published it, and an episode's length. */
  detail: string;
  summary: string;
  date: string;
  score: number | null;
}

export interface ReportContent {
  /** The follow's name when the report was built. */
  name: string;
  /** How many items the period brought. */
  found: number;
  favourite: ReportEntry | null;
  podcasts: ReportEntry[];
  articles: ReportEntry[];
  /** The topics in more titles than the period before. */
  rising: { word: string; count: number; before: number }[];
  /** The subjects on the rise that no keyword of the follow names (core/signals.ts). */
  emerging?: { word: string; count: number; publishers: number }[];
  silent: { name: string; why: string }[];
  /** A source to discover for this follow, when one waits. */
  discovery?: { title: string; url: string | null; why: string };
  /** The facts several publishers tell (core/stories.ts), the most told first. */
  told?: ReportStory[];
  /** Two titles that take opposite sides on one subject (core/debates.ts). */
  debates?: { subject: string; for: ReportView; against: ReportView }[];
  /** Set when the follow is a question (its name ends with « ? »): the answer of the period before, when there was one. */
  question?: { before: string | null };
  /** One thing to try, from one of its articles (core/trials.ts). */
  trial?: TrialIdea;
  /** An AI's few lines, when asked; the answer, when the follow is a question. */
  summary?: string;
}

export interface ReportView {
  title: string;
  url: string | null;
  detail: string;
}

export interface ReportStory {
  title: string;
  url: string | null;
  publishers: string[];
  disputed: boolean;
  /** The figures its titles do not agree on, one line for each thing counted. */
  figures?: string[];
}

/** A follow whose name is a question: its reports answer it, each from the one before. */
export const isQuestion = (name: string): boolean => /\?\s*$/.test(name);

export interface Report extends Period {
  id: string;
  followId: string;
  every: ReportFrequency;
  /** False for the running period's, replaced when the period ends. */
  final: boolean;
  content: ReportContent;
  createdAt: string;
  /** Its e-mail: null when it does not go by e-mail. */
  mail: { sentAt: string | null; error: string | null } | null;
}

/** The most entries of each kind, and of one publisher among them. */
const MAX_ENTRIES = 6;
const PER_PUBLISHER = 2;
const MAX_RISING = 5;
const MAX_TOLD = 5;
/** The contested facts added to them, and the opposite views. */
const MAX_CONTESTED = 3;
const MAX_DEBATES = 3;
const SUMMARY_LENGTH = 220;
/** A source without anything new for this long is silent. */
export const SILENT_DAYS = 60;
/** A finished period is reported this long after its end, once the sources were read past it. */
export const REPORT_DELAY_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

export function parseReportSettings(v: unknown): ReportSettings | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new InputError("report", "report must be an object {every, email, notify, summary}");
  const { every, email = false, notify = false, summary = false } = v as Record<string, unknown>;
  if (!REPORT_FREQUENCIES.includes(every as ReportFrequency)) throw new InputError("report.every", `report.every must be one of ${REPORT_FREQUENCIES.join(", ")}`);
  if (typeof email !== "boolean") throw new InputError("report.email", "report.email must be a boolean");
  if (typeof notify !== "boolean") throw new InputError("report.notify", "report.notify must be a boolean");
  if (typeof summary !== "boolean") throw new InputError("report.summary", "report.summary must be a boolean");
  return { every: every as ReportFrequency, email, notify, summary };
}

/** The week (from Monday) or the month under way at `now`, `back` periods earlier, in the zone's calendar. */
export function reportPeriod(now: Date, every: ReportFrequency, back = 0, zone: string = DIGEST_TIME_ZONE): Period {
  const w = wallClock(now, zone);
  const at = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y, m - 1, d)); // the calendar carries a month 0 or a day -3
    return zonedMidnight({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }, zone).toISOString();
  };
  if (every === "monthly") return { start: at(w.y, w.m - back, 1), end: at(w.y, w.m - back + 1, 1) };
  const monday = w.d - ((new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay() + 6) % 7) - 7 * back;
  return { start: at(w.y, w.m, monday), end: at(w.y, w.m, monday + 7) };
}

/** When an item counts: its publication, else its arrival. */
export const dateOf = (i: Pick<Item, "publishedAt" | "createdAt">): string => i.publishedAt ?? i.createdAt;

/**
 * The items a period's report reads: those dated in it, and those dated before it that arrived after the previous
 * report was built (a search finds an article late).
 */
export function itemsOf<T extends Pick<Item, "publishedAt" | "createdAt">>(items: readonly T[], period: Period, previousBuiltAt: string | null): T[] {
  const late = new Date(Date.parse(period.start) - 35 * DAY_MS).toISOString();
  return items.filter((i) => {
    const d = dateOf(i);
    return d < period.end && (d >= period.start || (previousBuiltAt !== null && i.createdAt > previousBuiltAt && d >= late));
  });
}

const shorten = (s: string): string => (s.length <= SUMMARY_LENGTH ? s : `${s.slice(0, SUMMARY_LENGTH).replace(/\s+\S*$/, "")}…`);

/** Who published an item: its detail without the length of an episode. */
export const publisherOf = (i: Pick<Item, "detail" | "audioUrl">): string => (i.audioUrl ? i.detail.replace(/ · (\d+ min|\d+ h \d\d)$/, "") : i.detail);

const toEntry = (i: Item & { summary: string }): ReportEntry => ({
  itemId: i.id,
  title: i.title,
  url: i.url,
  audioUrl: i.audioUrl,
  detail: i.detail,
  summary: shorten(i.summary),
  date: dateOf(i),
  score: i.score,
});

/** What ranks an item in a report: its relevance, and what the user said of it. */
const rankOf = (i: Item): number => (i.score ?? 0) + (i.feedback === "useful" || i.savedAt ? 3 : 0);

/** A keyword as the titles write it (« coopérati » gives « coopération »), its most frequent form. */
export function wordIn(keyword: string, titles: string[]): string {
  const forms = new Map<string, number>();
  for (const title of titles) {
    const t = title.normalize("NFC").toLowerCase();
    const p = plain(t);
    if (p.length !== t.length) continue;
    const at = found(p, [plain(keyword)]).length ? p.search(new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(plain(keyword))}`, "u")) : -1;
    if (at < 0) continue;
    const form = t.slice(at, at + keyword.length) + /^[\p{L}\p{N}]*/u.exec(t.slice(at + keyword.length))![0];
    forms.set(form, (forms.get(form) ?? 0) + 1);
  }
  return [...forms].sort((a, b) => b[1] - a[1])[0]?.[0] ?? keyword;
}

export function buildReport({
  name,
  items,
  before,
  topics,
  silent,
  stories = [],
  emerging = [],
  debates = [],
  taste = () => 0,
}: {
  name: string;
  items: readonly (Item & { summary: string })[];
  /** The items of the period before, to tell the topics on the rise. */
  before: readonly Item[];
  topics: readonly string[];
  silent: ReportContent["silent"];
  /** What several publishers tell among the items. */
  stories?: readonly Story[];
  emerging?: readonly Signal[];
  debates?: readonly Debate[];
  /** What the user's tastes add to an item's rank (core/ranking.ts). */
  taste?: (item: Item) => number;
}): ReportContent {
  // « pas pour moi » leaves the report
  const rank = new Map(items.map((i) => [i.id, rankOf(i) + taste(i)]));
  const ranked = items.filter((i) => i.feedback !== "not").sort(
    (a, b) => Number(isRepeat(a.title)) - Number(isRepeat(b.title)) || rank.get(b.id)! - rank.get(a.id)! || dateOf(b).localeCompare(dateOf(a)),
  );
  const favourite = ranked[0] ?? null;
  const storyOf = new Map(stories.flatMap((s, n) => s.items.map((i) => [i.id, n] as const)));
  const told = new Set(favourite && storyOf.has(favourite.id) ? [storyOf.get(favourite.id)!] : []);
  const perPublisher = new Map<string, number>();
  const pick = (list: typeof ranked) => {
    const out: ReportEntry[] = [];
    for (const i of list) {
      const who = publisherOf(i);
      const n = perPublisher.get(who) ?? 0;
      const story = storyOf.get(i.id);
      // one article is enough for a fact
      if (out.length >= MAX_ENTRIES || (who && n >= PER_PUBLISHER) || (story !== undefined && told.has(story))) continue;
      if (story !== undefined) told.add(story);
      perPublisher.set(who, n + 1);
      out.push(toEntry(i));
    }
    return out;
  };
  const rest = ranked.slice(1);
  const count = (list: readonly Item[], topic: string) => list.filter((i) => found(plain(i.title), [plain(topic)]).length).length;
  const rising = topics
    .map((t) => ({ topic: t, count: count(items, t), before: count(before, t) }))
    .filter((t) => t.count >= 2 && t.count > t.before)
    .sort((a, b) => b.count - b.before - (a.count - a.before) || b.count - a.count)
    .slice(0, MAX_RISING)
    .map((t) => ({ word: wordIn(t.topic, items.map((i) => i.title)), count: t.count, before: t.before }));
  const refused = new Set(items.filter((i) => i.feedback === "not").map((i) => i.id));
  const kept = stories
    .filter((s) => !s.items.some((i) => refused.has(i.id)))
    .filter((s, n) => n < MAX_TOLD || isContested(s))
    .slice(0, MAX_TOLD + MAX_CONTESTED)
    .map((s) => ({ title: s.items[0]!.title, url: s.items[0]!.url, publishers: s.publishers, disputed: s.disputed, ...(s.figures.length && { figures: s.figures.map(figuresLine) }) }));
  const view = (i: Item): ReportView => ({ title: i.title, url: i.url, detail: publisherOf(i) });
  const entries = {
    favourite: favourite && toEntry(favourite),
    podcasts: pick(rest.filter((i) => i.audioUrl)),
    articles: pick(rest.filter((i) => !i.audioUrl)),
  };
  const trial = trialFrom(entries);
  return {
    name,
    found: ranked.length,
    ...entries,
    ...(trial && { trial }),
    rising,
    silent,
    ...(emerging.length && { emerging: emerging.map((s) => ({ word: s.term, count: s.count, publishers: s.publishers.length })) }),
    ...(debates.length && { debates: debates.slice(0, MAX_DEBATES).map((d) => ({ subject: d.subject, for: view(d.for[0]!), against: view(d.against[0]!) })) }),
    ...(kept.length && { told: kept }),
  };
}
