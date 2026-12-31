// The restore of a GitHub export into a Radar store (SPEC §8.1): the files `radar/follows.json` and `radar/history.json`
// (format radar-github-export/1) read back, checked, and merged into the user's data without deleting anything.
//
// - the format: only radar-github-export/1; another version, or a malformed entry, is refused with the file and field;
// - the keys: a follow by the export's id, else by its category and name when exactly one of the user's follows has
//   them; a source by (source, ref) under its follow; a seen item by the store's key (follow, source, external id);
// - the merge: what the store lacks is added, nothing is deleted or renamed; on a follow both have, the larger
//   progress, an empty kind, link, sort by relevance or report filled, « À voir » moved to followed when the export has it followed; an item the
//   store has unseen is marked seen. A second restore of the same files plans nothing.
//
// Portable (no node:fs): the CLI reads a folder, `readGithubExport` reads the repo through the export's client.
import { CATEGORIES, FEEDBACKS, FOLLOW_STATUSES, InputError, parseLink, parseProgress, type Category, type Feedback, type FollowStatus, type Item, type Progress } from "../core/model.ts";
import { parseRelevance, type Relevance } from "../core/relevance.ts";
import { parseReportSettings, type ReportSettings } from "../core/report.ts";
import type { SqlDb, Statement } from "@hub/web-kit/store";
import { EXPORT_DIR, EXPORT_FORMAT, GithubError, client, refusal, type ExportSource, type GithubConfig } from "./github.ts";

export const FOLLOWS_FILE = `${EXPORT_DIR}/follows.json`;
export const HISTORY_FILE = `${EXPORT_DIR}/history.json`;

/** The export cannot be restored: the message names the file and the field, and what to do. */
export class RestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RestoreError";
  }
}

export interface ExportedFollow {
  id: string;
  name: string;
  category: Category;
  kind: string | null;
  status: FollowStatus;
  progress: Progress | null;
  link: string | null;
  relevance: Relevance | null;
  report: ReportSettings | null;
  createdAt: string;
  sources: ExportSource[];
}

export interface ExportedSeen {
  id: string;
  followId: string;
  source: string;
  externalId: string;
  title: string;
  detail: string;
  url: string | null;
  publishedAt: string | null;
  createdAt: string;
  feedback: Feedback | null;
  savedAt: string | null;
  audioUrl: string | null;
  /** What the account's own export says besides (./account.ts); a history's item is seen, and nothing more is known. */
  more?: Pick<Item, "seen" | "seenAt" | "priority" | "score" | "minutes"> & { summary: string };
}

export interface ExportData {
  follows: ExportedFollow[];
  seen: ExportedSeen[];
}

// --- reading and checking the files ---

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function document(file: string, text: string, key: string): unknown[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new RestoreError(`${file} is not valid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  if (!isObject(v)) throw new RestoreError(`${file} is not a Radar export: not a JSON object`);
  const format = v.format;
  if (format !== EXPORT_FORMAT) {
    if (typeof format === "string" && format.startsWith("radar-github-export/")) {
      throw new RestoreError(`${file} is in format ${format}, which this Radar cannot read (it reads ${EXPORT_FORMAT}): update Radar, then restore`);
    }
    throw new RestoreError(`${file} is not a Radar export: its format is ${JSON.stringify(format ?? null)}, expected ${EXPORT_FORMAT}`);
  }
  const list = v[key];
  if (!Array.isArray(list)) throw new RestoreError(`${file}: ${key} must be a list`);
  return list;
}

/** A field's reader: its value checked, or a RestoreError naming the file and the field. */
export function fields(file: string, at: string, o: unknown) {
  if (!isObject(o)) throw new RestoreError(`${file}: ${at} must be an object`);
  const bad = (field: string, what: string): never => {
    throw new RestoreError(`${file}: ${at}.${field} ${what}`);
  };
  const str = (field: string, max = 2000): string => {
    const v = o[field];
    if (typeof v !== "string" || !v.trim()) return bad(field, "must be a non-empty string");
    if (v.length > max) return bad(field, `is longer than ${max} characters`);
    return v;
  };
  const optional = (field: string, max = 2000): string | null => (o[field] === null || o[field] === undefined ? null : str(field, max));
  const anyText = (field: string): string => (typeof o[field] === "string" ? (o[field] as string) : bad(field, "must be a string"));
  const parsed = <T>(field: string, parse: (v: unknown) => T): T => {
    try {
      return parse(o[field]);
    } catch (e) {
      return bad(field, e instanceof InputError ? `is refused: ${e.message}` : "is refused");
    }
  };
  return { o, bad, str, optional, anyText, parsed };
}

/** The two files read and checked: their format first, then each entry. Throws a RestoreError on the first fault. */
export function parseExport(followsText: string, historyText: string): ExportData {
  const follows = readFollows(FOLLOWS_FILE, document(FOLLOWS_FILE, followsText, "follows"));
  return { follows, seen: document(HISTORY_FILE, historyText, "seen").map((raw, i) => readSeen(HISTORY_FILE, `seen[${i}]`, raw)) };
}

export function readFollows(file: string, list: unknown[]): ExportedFollow[] {
  const ids = new Set<string>();
  return list.map((raw, i): ExportedFollow => {
    const f = fields(file, `follows[${i}]`, raw);
    const id = f.str("id", 200);
    if (ids.has(id)) f.bad("id", `repeats ${id}`);
    ids.add(id);
    const category = f.o.category as Category;
    if (!CATEGORIES.includes(category)) f.bad("category", `must be one of ${CATEGORIES.join(", ")}`);
    const status = f.o.status as FollowStatus;
    if (!FOLLOW_STATUSES.includes(status)) f.bad("status", `must be one of ${FOLLOW_STATUSES.join(", ")}`);
    if (!Array.isArray(f.o.sources)) f.bad("sources", "must be a list");
    const sources = (f.o.sources as unknown[]).map((rawS, j): ExportSource => {
      const s = fields(file, `follows[${i}].sources[${j}]`, rawS);
      if (!isObject(s.o.settings)) s.bad("settings", "must be an object");
      return { source: s.str("source", 100), ref: s.str("ref"), settings: s.o.settings as Record<string, unknown> };
    });
    return {
      id,
      name: f.str("name", 200).trim(),
      category,
      kind: f.optional("kind", 100),
      status,
      progress: f.parsed("progress", parseProgress),
      link: f.parsed("link", parseLink),
      relevance: f.parsed("relevance", parseRelevance),
      report: f.parsed("report", parseReportSettings),
      createdAt: f.str("createdAt", 40),
      sources,
    };
  });
}

export function readSeen(file: string, at: string, raw: unknown): ExportedSeen {
  const s = fields(file, at, raw);
  const feedback = (s.o.feedback ?? null) as Feedback | null;
  if (feedback && !FEEDBACKS.includes(feedback)) s.bad("feedback", `must be one of ${FEEDBACKS.join(", ")}`);
  return {
    id: s.str("id", 200),
    followId: s.str("followId", 200),
    source: s.str("source", 100),
    externalId: s.str("externalId"),
    title: s.anyText("title"),
    detail: s.anyText("detail"),
    url: s.optional("url"),
    publishedAt: s.optional("publishedAt", 40),
    createdAt: s.str("createdAt", 40),
    feedback,
    savedAt: s.optional("savedAt", 40),
    audioUrl: s.optional("audioUrl"),
  };
}

// --- reading the files from the repo ---

interface Contents {
  type?: string;
  encoding?: string;
  content?: string;
  sha?: string;
}

/** base64 to UTF-8 text, on Node and Workers alike (GitHub wraps its base64 in lines). */
function unbase64(s: string): string {
  const bin = atob(s.replace(/\s+/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/**
 * The two files read from the configured repo and branch (the contents API, a blob for a file over 1 MB), with the
 * export's token, read only. Missing settings, a refusal or a missing file: a GithubError that says what to do.
 */
export async function readGithubExport(
  config: GithubConfig,
  fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<{ follows: string; history: string }> {
  if (config.missing.length || !config.repo || !config.token) throw new GithubError(`the GitHub export is not configured: missing ${config.missing.join(", ")}`, 0);
  const { repo, branch } = config;
  const gh = client(repo, config.token, fetchFn);
  const read = async (path: string): Promise<string> => {
    const r = await gh<Contents>("GET", `/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`);
    if (r.status === 404) {
      const repoAnswer = await gh<unknown>("GET", "");
      if (repoAnswer.status === 200) throw new GithubError(`${repo} (${branch}) has no ${path}: export to it first, or check RADAR_GITHUB_BRANCH`, 404);
      throw refusal(repoAnswer.status, repoAnswer.json, repo, "the repo");
    }
    if (r.status === 403) throw new GithubError(`the token may not read ${repo}: give it Contents: read on that repo`, 403);
    if (r.status !== 200) throw refusal(r.status, r.json, repo, path);
    if (r.json?.type !== "file") throw new GithubError(`${path} in ${repo} is not a file`, 422);
    if (r.json.encoding === "base64" && typeof r.json.content === "string") return unbase64(r.json.content);
    // over 1 MB the contents API leaves the content out: the blob has it
    const blob = await gh<Contents>("GET", `/git/blobs/${encodeURIComponent(r.json.sha ?? "")}`);
    if (blob.status !== 200 || blob.json?.encoding !== "base64" || typeof blob.json.content !== "string") throw refusal(blob.status, blob.json, repo, path);
    return unbase64(blob.json.content);
  };
  return { follows: await read(FOLLOWS_FILE), history: await read(HISTORY_FILE) };
}

// --- the plan and its apply ---

export interface FollowUpdate {
  name: string;
  changes: string[];
}

export interface RestorePlan {
  userId: string;
  follows: { added: string[]; updated: FollowUpdate[]; kept: number };
  sources: { added: number; kept: number };
  /** added: new seen items; marked: items the store had unseen; skipped: their follow is not in follows.json. */
  seen: { added: number; marked: number; kept: number; skipped: number };
  /** The export's ids, and the store's for them: what else points to a follow or an item finds it. */
  ids: { follows: Map<string, string>; items: Map<string, string> };
  /** The writes, in order, applied as one batch. */
  statements: Statement[];
}

interface FollowRow {
  id: string;
  name: string;
  category: Category;
  kind: string | null;
  progress_done: number | null;
  progress_total: number | null;
  progress_unit: string | null;
  link: string | null;
  status: string;
  relevance: string | null;
  report: string | null;
}

const nameKey = (category: string, name: string): string => `${category}\u0000${name.trim().toLowerCase()}`;
const itemKey = (followId: string, source: string, externalId: string): string => `${followId}\u0000${source}\u0000${externalId}`;
const progressOf = (r: FollowRow): Progress | null =>
  r.progress_total !== null ? { done: r.progress_done ?? 0, total: r.progress_total, unit: r.progress_unit ?? "" } : null;
const progressText = (p: Progress | null): string => (p ? `${p.done}/${p.total} ${p.unit}`.trim() : "none");

/** The larger of two progresses: by done, then by total; the store's on a tie. */
export function largerProgress(store: Progress | null, exported: Progress | null): Progress | null {
  if (!exported) return store;
  if (!store) return exported;
  if (exported.done > store.done || (exported.done === store.done && exported.total > store.total)) return exported;
  return store;
}

/**
 * What restoring `data` into the user's data would do, read from the store and written nowhere: the counts, the
 * follows by name, and the writes `applyRestore` runs.
 */
export async function planRestore(
  db: SqlDb,
  userId: string,
  data: ExportData,
  { now = () => new Date(), newId = () => crypto.randomUUID() }: { now?: () => Date; newId?: () => string } = {},
): Promise<RestorePlan> {
  const stamp = now().toISOString();
  const followIds = new Map<string, string>(); // export id -> the store's id, for the history
  const itemIds = new Map<string, string>();
  const plan: RestorePlan = {
    ids: { follows: followIds, items: itemIds },
    userId,
    follows: { added: [], updated: [], kept: 0 },
    sources: { added: 0, kept: 0 },
    seen: { added: 0, marked: 0, kept: 0, skipped: 0 },
    statements: [],
  };
  const rows = await db.all<FollowRow>("SELECT * FROM follows WHERE user_id = ? ORDER BY created_at, rowid", [userId]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byName = new Map<string, FollowRow[]>();
  for (const r of rows) byName.set(nameKey(r.category, r.name), [...(byName.get(nameKey(r.category, r.name)) ?? []), r]);

  // the keys: the export's id first for every follow, then the category and name for those left
  const target = new Map<string, FollowRow>(); // export id -> the store's follow
  const claimed = new Set<string>();
  for (const f of data.follows) {
    const r = byId.get(f.id);
    if (r) {
      target.set(f.id, r);
      claimed.add(r.id);
    }
  }
  for (const f of data.follows) {
    if (target.has(f.id)) continue;
    const same = byName.get(nameKey(f.category, f.name)) ?? [];
    if (same.length === 1 && !claimed.has(same[0]!.id)) {
      target.set(f.id, same[0]!);
      claimed.add(same[0]!.id);
    }
  }

  const idTaken = async (table: "follows" | "items", id: string): Promise<boolean> =>
    Boolean(await db.first<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id]));
  const usedIds = new Set<string>();

  for (const f of data.follows) {
    const r = target.get(f.id);
    if (!r) {
      const id = !usedIds.has(f.id) && !(await idTaken("follows", f.id)) ? f.id : newId();
      usedIds.add(id);
      followIds.set(f.id, id);
      plan.follows.added.push(f.name);
      plan.statements.push({
        sql: `INSERT INTO follows (id, user_id, name, category, kind, progress_done, progress_total, progress_unit, link, status, relevance, report, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [id, userId, f.name, f.category, f.kind, f.progress?.done ?? null, f.progress?.total ?? null, f.progress?.unit ?? null, f.link, f.status, f.relevance && JSON.stringify(f.relevance), f.report && JSON.stringify(f.report), f.createdAt],
      });
      for (const s of f.sources) addSource(plan, id, s, stamp, newId);
      continue;
    }
    followIds.set(f.id, r.id);
    const changes: string[] = [];
    const before = progressOf(r);
    const progress = largerProgress(before, f.progress);
    if (progress !== before) changes.push(`progress ${progressText(before)} -> ${progressText(progress)}`);
    const kind = r.kind ?? f.kind;
    if (kind !== r.kind) changes.push("kind");
    const link = r.link ?? f.link;
    if (link !== r.link) changes.push("link");
    const relevance = r.relevance ?? (f.relevance && JSON.stringify(f.relevance));
    if (relevance !== r.relevance) changes.push("relevance");
    const report = r.report ?? (f.report && JSON.stringify(f.report));
    if (report !== r.report) changes.push("report");
    const status = r.status === "watchlist" && f.status === "active" ? "active" : r.status;
    if (status !== r.status) changes.push("followed (was « À voir »)");
    if (changes.length) {
      plan.follows.updated.push({ name: r.name, changes });
      plan.statements.push({
        sql: "UPDATE follows SET kind = ?, progress_done = ?, progress_total = ?, progress_unit = ?, link = ?, status = ?, relevance = ?, report = ? WHERE user_id = ? AND id = ?",
        params: [kind, progress?.done ?? null, progress?.total ?? null, progress?.unit ?? null, link, status, relevance, report, userId, r.id],
      });
    } else plan.follows.kept++;
    const have = new Set((await db.all<{ source: string; ref: string }>("SELECT source, ref FROM follow_sources WHERE follow_id = ?", [r.id])).map((s) => `${s.source}\u0000${s.ref}`));
    for (const s of f.sources) {
      if (have.has(`${s.source}\u0000${s.ref}`)) plan.sources.kept++;
      else {
        have.add(`${s.source}\u0000${s.ref}`);
        addSource(plan, r.id, s, stamp, newId);
      }
    }
  }

  // the seen history, by the store's own key
  const items = await db.all<{ id: string; follow_id: string; source: string; external_id: string; seen: number; feedback: string | null; saved_at: string | null }>(
    "SELECT id, follow_id, source, external_id, seen, feedback, saved_at FROM items WHERE user_id = ?",
    [userId],
  );
  const known = new Map(items.map((i) => [itemKey(i.follow_id, i.source, i.external_id), i]));
  const planned = new Map<string, string>();
  for (const s of data.seen) {
    const followId = followIds.get(s.followId);
    if (!followId) {
      plan.seen.skipped++;
      continue;
    }
    const key = itemKey(followId, s.source, s.externalId);
    const have = known.get(key);
    const id = planned.get(key) ?? have?.id ?? (!usedIds.has(s.id) && !(await idTaken("items", s.id)) ? s.id : newId());
    itemIds.set(s.id, id);
    if (planned.has(key)) continue;
    planned.set(key, id);
    const { seen = true, seenAt = null, priority = "later", score = null, minutes = null, summary = "" } = s.more ?? {};
    // what the store does not say is filled from the export
    if (have && ((s.feedback && !have.feedback) || (s.savedAt && !have.saved_at))) {
      plan.statements.push({ sql: "UPDATE items SET feedback = COALESCE(feedback, ?), saved_at = COALESCE(saved_at, ?) WHERE user_id = ? AND id = ?", params: [s.feedback, s.savedAt, userId, have.id] });
    }
    if (have && (have.seen === 1 || !seen)) plan.seen.kept++;
    else if (have) {
      plan.seen.marked++;
      plan.statements.push({ sql: "UPDATE items SET seen = 1, seen_at = COALESCE(seen_at, ?) WHERE user_id = ? AND id = ?", params: [seenAt, userId, have.id] });
    } else {
      usedIds.add(id);
      plan.seen.added++;
      plan.statements.push({
        sql: `INSERT OR IGNORE INTO items
                (id, user_id, follow_id, source, external_id, content_hash, title, detail, url, audio_url, published_at, priority, seen, feedback, saved_at, created_at, seen_at, score, minutes, summary)
              VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [id, userId, followId, s.source, s.externalId, s.title, s.detail, s.url, s.audioUrl, s.publishedAt, priority, seen ? 1 : 0, s.feedback, s.savedAt, s.createdAt, seenAt, score, minutes, summary],
      });
    }
  }
  return plan;
}

function addSource(plan: RestorePlan, followId: string, s: ExportSource, stamp: string, newId: () => string): void {
  plan.sources.added++;
  plan.statements.push({
    sql: `INSERT OR IGNORE INTO follow_sources (id, follow_id, source, ref, settings, next_due_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    params: [newId(), followId, s.source, s.ref, JSON.stringify(s.settings), stamp, stamp],
  });
}

/** Writes the plan as one batch: all of it, or nothing when a write fails. */
export async function applyRestore(db: SqlDb, plan: RestorePlan): Promise<void> {
  if (plan.statements.length) await db.batch(plan.statements);
}

/** The plan in a few lines (the CLI's output): what would be, or was, added, updated and kept. */
export function describePlan(plan: RestorePlan, applied: boolean): string[] {
  const names = (list: string[]): string => (list.length ? ` (${list.slice(0, 10).join(", ")}${list.length > 10 ? `, and ${list.length - 10} more` : ""})` : "");
  const lines = [
    plan.statements.length === 0
      ? `radar restore: nothing to restore for ${plan.userId}, the store already has everything in the export`
      : applied
        ? `radar restore: restored into ${plan.userId}'s data`
        : `radar restore: dry run for ${plan.userId}, nothing written (--apply writes it)`,
    `  follows: ${plan.follows.added.length} added${names(plan.follows.added)}, ${plan.follows.updated.length} updated, ${plan.follows.kept} kept`,
    ...plan.follows.updated.map((u) => `    ${u.name}: ${u.changes.join(", ")}`),
    `  sources: ${plan.sources.added} added, ${plan.sources.kept} kept`,
    `  seen: ${plan.seen.added} added, ${plan.seen.marked} marked seen, ${plan.seen.kept} kept` +
      (plan.seen.skipped ? `, ${plan.seen.skipped} skipped (their follow is not in ${FOLLOWS_FILE})` : ""),
  ];
  return lines;
}
