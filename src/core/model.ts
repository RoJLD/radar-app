// Radar's data model (SPEC.md §4), shared by the API, the ingestor and the page. No runtime dependency.
import { parseRelevance, type Relevance } from "./relevance.ts";
import { parseAlgorithm, type Algorithm } from "./algorithm.ts";
import { parseReportSettings, type ReportSettings } from "./report.ts";

export const CATEGORIES = ["oeuvre", "personne", "lieu", "theme"] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ["now", "week", "later"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const FILTERS = ["all", ...CATEGORIES] as const;
export type Filter = (typeof FILTERS)[number];

/** How often the digest comes (SPEC §7): weekly on Monday by default (the owner, 2026-12-07), daily, or never. */
export const DIGEST_FREQUENCIES = ["weekly", "daily", "off"] as const;
export type DigestFrequency = (typeof DIGEST_FREQUENCIES)[number];

/**
 * A follow's status (SPEC §4.2, ADR « Radar's watchlist »): `active` is followed; `watchlist` is « À voir », not started
 * yet, its items kept out of the feed and the digest until the user starts it.
 */
export const FOLLOW_STATUSES = ["active", "watchlist"] as const;
export type FollowStatus = (typeof FOLLOW_STATUSES)[number];

export interface Progress {
  done: number;
  total: number;
  unit: string;
}

export interface Follow {
  id: string;
  name: string;
  category: Category;
  kind: string | null;
  progress: Progress | null;
  /** Where the user reads or watches it (an http(s) address the page opens on a click; Radar never reads it). */
  link: string | null;
  /** `watchlist`: « À voir », not started yet (its items stay out of the feed); `active` otherwise. */
  status: FollowStatus;
  /** Its sort by relevance (core/relevance.ts); null keeps everything its sources give. */
  relevance: Relevance | null;
  /** The reports it wants (core/report.ts); null for none. */
  report: ReportSettings | null;
  createdAt: string;
}

export const FEEDBACKS = ["useful", "not"] as const;
export type Feedback = (typeof FEEDBACKS)[number];

export interface Item {
  id: string;
  followId: string;
  source: string;
  externalId: string;
  title: string;
  detail: string;
  url: string | null;
  /** The audio of a podcast's episode, to listen to it. */
  audioUrl: string | null;
  publishedAt: string | null;
  /** How long a video lasts, in minutes; null when its source does not say. */
  minutes: number | null;
  priority: Priority;
  /** Its relevance when it was kept; null when its follow does not sort by relevance. */
  score: number | null;
  /** What the user said of it, on their click. */
  feedback: Feedback | null;
  /** When they kept it in their library; null: not kept. */
  savedAt: string | null;
  seen: boolean;
  /** When they saw it; null: not seen, or seen without a known date (migrations/0017_seen_at.sql). */
  seenAt: string | null;
  createdAt: string;
}

export interface Settings {
  filter: Filter;
  reward: boolean;
  digestFrequency: DigestFrequency;
  /** the reward mode unlocked by App Focus's completed sessions (the hub's bus) rather than the page's own timer */
  focusBridge: boolean;
  /** Their feed's algorithm; null: never set. */
  algorithm: Algorithm | null;
  /** Looks for things to follow, from what they follow (core/suggest.ts); off until they ask. */
  discover: boolean;
}

export const DEFAULT_SETTINGS: Settings = { filter: "all", reward: false, digestFrequency: "weekly", focusBridge: false, algorithm: null, discover: false };

/** A refusal of the input, with the field it is about: the API answers it as HTTP 400. */
export class InputError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new InputError(field, `${field} must be a non-empty string`);
  const s = v.trim();
  if (s.length > max) throw new InputError(field, `${field} is longer than ${max} characters`);
  return s;
}

function optionalText(v: unknown, field: string, max: number): string | null {
  if (v === undefined || v === null || v === "") return null;
  return text(v, field, max);
}

export function parseProgress(v: unknown): Progress | null {
  if (v === undefined || v === null) return null;
  if (!isObject(v)) throw new InputError("progress", "progress must be an object {done, total, unit}");
  const { done, total } = v;
  if (!Number.isInteger(done) || (done as number) < 0) throw new InputError("progress.done", "progress.done must be an integer >= 0");
  if (!Number.isInteger(total) || (total as number) < 1) throw new InputError("progress.total", "progress.total must be an integer >= 1");
  if ((done as number) > (total as number)) throw new InputError("progress.done", "progress.done cannot exceed progress.total");
  return { done: done as number, total: total as number, unit: text(v.unit, "progress.unit", 40) };
}

export interface NewFollow {
  name: string;
  category: Category;
  kind: string | null;
  progress: Progress | null;
  link?: string | null;
  status?: FollowStatus;
  relevance?: Relevance | null;
  report?: ReportSettings | null;
}

function parseStatus(v: unknown): FollowStatus {
  if (!FOLLOW_STATUSES.includes(v as FollowStatus)) throw new InputError("status", `status must be one of ${FOLLOW_STATUSES.join(", ")}`);
  return v as FollowStatus;
}

/** A follow's link: empty for none, else a full http(s) address without a user or a password. */
export function parseLink(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const s = text(v, "link", 2000);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new InputError("link", "link must be a full http(s) address");
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) {
    throw new InputError("link", "link must be a full http(s) address, without a user or a password");
  }
  return u.toString();
}

export function parseNewFollow(body: unknown): NewFollow {
  if (!isObject(body)) throw new InputError("body", "the body must be a JSON object");
  const category = body.category;
  if (!CATEGORIES.includes(category as Category)) throw new InputError("category", `category must be one of ${CATEGORIES.join(", ")}`);
  return {
    name: text(body.name, "name", 200),
    category: category as Category,
    kind: optionalText(body.kind, "kind", 60),
    progress: parseProgress(body.progress),
    link: parseLink(body.link),
    status: body.status === undefined ? "active" : parseStatus(body.status),
    relevance: parseRelevance(body.relevance),
    report: parseReportSettings(body.report),
  };
}

export type FollowPatch = Partial<Pick<NewFollow, "name" | "kind" | "progress" | "link" | "status" | "relevance" | "report">>;

export function parseFollowPatch(body: unknown): FollowPatch {
  if (!isObject(body)) throw new InputError("body", "the body must be a JSON object");
  const patch: FollowPatch = {};
  if ("name" in body) patch.name = text(body.name, "name", 200);
  if ("kind" in body) patch.kind = optionalText(body.kind, "kind", 60);
  if ("progress" in body) patch.progress = parseProgress(body.progress);
  if ("link" in body) patch.link = parseLink(body.link);
  if ("status" in body) patch.status = parseStatus(body.status);
  if ("relevance" in body) patch.relevance = parseRelevance(body.relevance);
  if ("report" in body) patch.report = parseReportSettings(body.report);
  if (!Object.keys(patch).length) throw new InputError("body", "nothing to change: name, kind, progress, link, status, relevance or report");
  return patch;
}

export interface ItemPatch {
  seen?: boolean;
  feedback?: Feedback | null;
  saved?: boolean;
}

/** What the user does of an item: seen, useful or not, kept. Saying something of it makes it seen. */
export function parseItemPatch(body: unknown): ItemPatch {
  const b = isObject(body) ? body : {};
  const patch: ItemPatch = {};
  if ("feedback" in b) {
    if (b.feedback !== null && !FEEDBACKS.includes(b.feedback as Feedback)) throw new InputError("feedback", `feedback must be null or one of ${FEEDBACKS.join(", ")}`);
    patch.feedback = b.feedback as Feedback | null;
  }
  if ("saved" in b) {
    if (typeof b.saved !== "boolean") throw new InputError("saved", "saved must be a boolean");
    patch.saved = b.saved;
  }
  if ("seen" in b || !Object.keys(patch).length) {
    if (typeof b.seen !== "boolean") throw new InputError("seen", "seen must be a boolean");
    patch.seen = b.seen;
  } else if (patch.feedback || patch.saved) patch.seen = true;
  return patch;
}

export function parseSettingsPatch(body: unknown): Partial<Settings> {
  if (!isObject(body)) throw new InputError("body", "the body must be a JSON object");
  const patch: Partial<Settings> = {};
  if ("filter" in body) {
    if (!FILTERS.includes(body.filter as Filter)) throw new InputError("filter", `filter must be one of ${FILTERS.join(", ")}`);
    patch.filter = body.filter as Filter;
  }
  if ("reward" in body) {
    if (typeof body.reward !== "boolean") throw new InputError("reward", "reward must be a boolean");
    patch.reward = body.reward;
  }
  if ("digestFrequency" in body) {
    if (!DIGEST_FREQUENCIES.includes(body.digestFrequency as DigestFrequency)) {
      throw new InputError("digestFrequency", `digestFrequency must be one of ${DIGEST_FREQUENCIES.join(", ")}`);
    }
    patch.digestFrequency = body.digestFrequency as DigestFrequency;
  }
  if ("focusBridge" in body) {
    if (typeof body.focusBridge !== "boolean") throw new InputError("focusBridge", "focusBridge must be a boolean");
    patch.focusBridge = body.focusBridge;
  }
  if ("algorithm" in body) patch.algorithm = parseAlgorithm(body.algorithm);
  if ("discover" in body) {
    if (typeof body.discover !== "boolean") throw new InputError("discover", "discover must be a boolean");
    patch.discover = body.discover;
  }
  if (!Object.keys(patch).length) throw new InputError("body", "nothing to change: filter, reward, digestFrequency, focusBridge, algorithm or discover");
  return patch;
}

/** A refusal the API answers with its status. */
export class HttpRefusal extends Error {
  constructor(
    public readonly status: 401 | 403 | 404,
    message: string,
  ) {
    super(message);
  }
}
