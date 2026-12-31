// Where each follow is watched, and the ingestor's side of the store: the sources due, and what a check found.
import type { Statement, SqlDb } from "@hub/web-kit/store";
import type { UpcomingRelease } from "../core/agenda.ts";
import { ALERT_SITES, ALERT_SITES_SQL } from "../core/inbox.ts";
import type { DueSource, Report, Sink } from "../core/ingest.ts";
import { InputError } from "../core/model.ts";
import { sameName, type Product } from "../core/products.ts";
import { afterReleased, highest, stepOf } from "../core/progress.ts";
import { isRepeat, plain, relevancePriority, scoreOf, type Relevance } from "../core/relevance.ts";

export interface FollowSource {
  id: string;
  followId: string;
  source: string;
  ref: string;
  /** What it calls itself, once read. */
  name: string | null;
  settings: Record<string, unknown>;
  lastCheckedAt: string | null;
  nextDueAt: string | null;
  lastError: string | null;
  errorCount: number;
}

interface Row {
  id: string;
  follow_id: string;
  source: string;
  ref: string;
  name: string | null;
  settings: string;
  cursor: string | null;
  last_checked_at: string | null;
  next_due_at: string | null;
  last_error: string | null;
  error_count: number;
}

const toSource = (r: Row): FollowSource => ({
  id: r.id,
  followId: r.follow_id,
  source: r.source,
  ref: r.ref,
  name: r.name,
  settings: JSON.parse(r.settings) as Record<string, unknown>,
  lastCheckedAt: r.last_checked_at,
  nextDueAt: r.next_due_at,
  lastError: r.last_error,
  errorCount: r.error_count,
});

export const CHECK_EVERY_MS = 3 * 3_600_000; // SPEC §5: every 3 h
/** The alerts of a site come by e-mail and what they tell does not wait: their mailbox is read at each turn. */
const SOONER_MS: Record<string, number> = Object.fromEntries(ALERT_SITES.map((s) => [s, 10 * 60_000]));
/** What a first check leaves unseen of a follow sorted by relevance: its best recent entries, this many per source. */
const FIRST_DAYS = 35;
const FIRST_PER_SOURCE = 2;
const BACKOFF_MAX_MS = 24 * 3_600_000;

type ReportedEntry = Report["entries"][number];
type KeptEntry = ReportedEntry & { score: number | null };

/** The entries a first check leaves unseen: the most relevant of the last days, the repeats last. */
function firstPicks(entries: KeptEntry[], now: Date): Set<string> {
  const since = new Date(now.getTime() - FIRST_DAYS * 86_400_000).toISOString();
  const recent = entries.filter((e) => e.publishedAt && e.publishedAt >= since);
  recent.sort((a, b) => Number(isRepeat(a.title)) - Number(isRepeat(b.title)) || b.score! - a.score! || b.publishedAt!.localeCompare(a.publishedAt!));
  return new Set(recent.slice(0, FIRST_PER_SOURCE).map((e) => e.externalId));
}

/** After a failure: 1 h, 2 h, 4 h... at most a day. */
export function backoffMs(errorCount: number): number {
  return Math.min(3_600_000 * 2 ** Math.max(0, errorCount - 1), BACKOFF_MAX_MS);
}

export class SourceStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly everyMs: number = CHECK_EVERY_MS,
  ) {}

  private iso(offsetMs = 0) {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  // --- the user's side ---

  async list(userId: string, followId: string): Promise<FollowSource[]> {
    const rows = await this.db.all<Row>(
      `SELECT s.* FROM follow_sources s JOIN follows f ON f.id = s.follow_id
       WHERE f.user_id = ? AND s.follow_id = ? ORDER BY s.rowid`,
      [userId, followId],
    );
    return rows.map(toSource);
  }

  /** Attaches a source to the user's follow, due at once; null when the follow is not the user's. */
  async add(userId: string, followId: string, s: { source: string; ref: string; settings: Record<string, unknown> }): Promise<FollowSource | null> {
    const own = await this.db.first<{ id: string }>("SELECT id FROM follows WHERE id = ? AND user_id = ?", [followId, userId]);
    if (!own) return null;
    const id = this.newId();
    const { changes } = await this.db.run(
      `INSERT OR IGNORE INTO follow_sources (id, follow_id, source, ref, settings, next_due_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, followId, s.source, s.ref, JSON.stringify(s.settings), this.iso(), this.iso()],
    );
    if (!changes) throw new InputError("ref", "this follow already watches that source");
    return toSource((await this.db.first<Row>("SELECT * FROM follow_sources WHERE id = ?", [id]))!);
  }

  /** Those that failed for want of a key or of a mailbox are due at once, now that it is there. */
  async retry(sources: readonly string[]): Promise<void> {
    await this.db.run(`UPDATE follow_sources SET next_due_at = ? WHERE error_count > 0 AND source IN (${sources.map(() => "?").join(", ")})`, [this.iso(), ...sources]);
  }

  /**
   * The user's releases to come after `from` (ISO), soonest first, at most `limit`: those of their started follows
   * (a follow « À voir » is left out, as its items are), one per external id (two sources of one follow agreeing).
   */
  async upcoming(userId: string, from: string, limit: number): Promise<UpcomingRelease[]> {
    const rows = await this.db.all<{ external_id: string; kind: string; title: string; detail: string; url: string | null; at: string; follow_id: string; name: string; link: string | null }>(
      `SELECT u.external_id, u.kind, u.title, u.detail, u.url, MIN(u.at) AS at, f.id AS follow_id, f.name, f.link
         FROM upcoming u JOIN follow_sources s ON s.id = u.source_id JOIN follows f ON f.id = s.follow_id
        WHERE f.user_id = ? AND f.status = 'active' AND u.at > ?
        GROUP BY f.id, u.external_id
        ORDER BY at, u.external_id LIMIT ?`,
      [userId, from, limit],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      kind: r.kind,
      title: r.title,
      detail: r.detail,
      url: r.url,
      at: r.at,
      followId: r.follow_id,
      followName: r.name,
      followLink: r.link,
    }));
  }

  /** The products the user follows with a maximum price, one per name: what Radar shares with their other apps. */
  async products(userId: string): Promise<Product[]> {
    const rows = await this.db.all<Row & { follow_name: string }>(
      `SELECT s.*, f.name AS follow_name FROM follow_sources s JOIN follows f ON f.id = s.follow_id
        WHERE f.user_id = ? AND f.status = 'active' AND s.source IN (${ALERT_SITES_SQL}, 'price') ORDER BY s.source = 'price', s.rowid`,
      [userId],
    );
    const out: Product[] = [];
    for (const r of rows) {
      const s = JSON.parse(r.settings) as Record<string, string | undefined>;
      const most = Number(r.source === "price" ? s.target : s.most);
      const name = r.source === "price" ? r.follow_name : r.ref;
      if (!(most > 0) || out.some((p) => sameName(p.name, name))) continue;
      out.push({ id: r.id, name, without: s.without ? s.without.split(", ") : [], least: Number(s.least ?? 0), most, currency: "EUR", new_only: false });
    }
    return out;
  }

  async remove(userId: string, sourceId: string): Promise<boolean> {
    const { changes } = await this.db.run(
      "DELETE FROM follow_sources WHERE id = ? AND follow_id IN (SELECT id FROM follows WHERE user_id = ?)",
      [sourceId, userId],
    );
    return changes > 0;
  }

  // --- the ingestor's side: every user's sources ---

  async due(limit: number): Promise<DueSource[]> {
    const rows = await this.db.all<Row>(
      "SELECT * FROM follow_sources WHERE next_due_at IS NULL OR next_due_at <= ? ORDER BY next_due_at LIMIT ?",
      [this.iso(), limit],
    );
    return rows.map((r) => ({ id: r.id, source: r.source, ref: r.ref, settings: JSON.parse(r.settings) as Record<string, unknown>, cursor: r.cursor }));
  }

  /**
   * Records a check: its new items (deduplicated by the items' unique key; recorded as seen on a source's first
   * check, so that following something does not flood the feed with its past), its cursor, the next check.
   *
   * A follow sorted by relevance (core/relevance.ts) keeps only the entries above its minimum, each title once
   * whichever source gives it. Its first check, or the first since its keywords changed, leaves a few of the best
   * recent ones unseen, and applies the new keywords to the items the sources still give.
   */
  async report(r: Report): Promise<{ added: number }> {
    const src = await this.db.first<Row & { user_id: string; relevance: string | null; last_entry_at: string | null }>(
      "SELECT s.*, f.user_id, f.relevance FROM follow_sources s JOIN follows f ON f.id = s.follow_id WHERE s.id = ?",
      [r.sourceId],
    );
    if (!src) return { added: 0 }; // removed meanwhile
    // One batch (the kit's store): the new items, the follow's progress total and the source's check land together or
    // not at all, so a failure halfway never leaves items whose cursor did not move (they would be found again).
    const writes: Statement[] = [];
    const baseline = src.last_checked_at === null;
    const relevance = src.relevance ? (JSON.parse(src.relevance) as Relevance) : null;
    const { kept, rejected } = r.error ? { kept: [], rejected: [] } : await this.sorted(src.follow_id, r.entries, relevance);
    const unseen = baseline ? (relevance ? firstPicks(kept, this.now()) : new Set<string>()) : new Set(kept.map((e) => e.externalId));
    // A flaw in what one uses today is news, even on a first check.
    for (const e of kept) if (e.kind === "alert") unseen.add(e.externalId);
    if (!r.error) {
      for (const e of kept) {
        writes.push({
          sql: `INSERT OR IGNORE INTO items
             (id, user_id, follow_id, source, external_id, content_hash, title, detail, summary, url, audio_url, published_at, minutes, priority, score, seen, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [this.newId(), src.user_id, src.follow_id, src.source, e.externalId, e.contentHash ?? null, e.title, e.detail ?? "", e.summary ?? "", e.url ?? null, e.audioUrl ?? null, e.publishedAt ?? null, e.minutes ?? null, e.priority, e.score, unseen.has(e.externalId) ? 0 : 1, this.iso()],
        });
      }
      if (baseline && relevance) {
        const item = "follow_id = ? AND source = ? AND external_id = ?";
        for (const e of kept) writes.push({ sql: `UPDATE items SET score = ?, priority = ? WHERE ${item}`, params: [e.score, e.priority, src.follow_id, src.source, e.externalId] });
        for (const e of rejected) writes.push({ sql: `UPDATE items SET seen = 1 WHERE ${item}`, params: [src.follow_id, src.source, e.externalId] });
      }
      const total = await this.raisedTotal(src.follow_id, r.entries.map((e) => e.externalId));
      if (total) writes.push(total);
      // the releases to come, when the check read them: the source's whole list (SPEC §5.6)
      if (r.upcoming) {
        writes.push({ sql: "DELETE FROM upcoming WHERE source_id = ?", params: [src.id] });
        for (const u of r.upcoming) {
          writes.push({
            sql: `INSERT OR REPLACE INTO upcoming (source_id, external_id, kind, title, detail, url, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            params: [src.id, u.externalId, u.kind, u.title, u.detail ?? "", u.url ?? null, u.at],
          });
        }
      }
    }
    const newest = r.entries.reduce((max, e) => (e.publishedAt && e.publishedAt > max ? e.publishedAt : max), src.last_entry_at ?? "");
    const errors = r.error ? src.error_count + 1 : 0;
    writes.push({
      sql: `UPDATE follow_sources SET cursor = ?, last_checked_at = ?, next_due_at = ?, last_error = ?, error_count = ?, name = COALESCE(?, name), last_entry_at = ? WHERE id = ?`,
      params: [r.error ? src.cursor : r.cursor, this.iso(), this.iso(r.error ? backoffMs(errors) : Math.min(this.everyMs, SOONER_MS[src.source] ?? this.everyMs)), r.error ? r.error.slice(0, 300) : null, errors, r.name ?? null, newest || null, src.id],
    });
    const changes = await this.db.batch(writes);
    return { added: kept.filter((e, i) => changes[i]! > 0 && unseen.has(e.externalId)).length };
  }

  /** A check's entries sorted by the follow's relevance: those kept, with their score and priority, and the others. */
  private async sorted(followId: string, entries: ReportedEntry[], relevance: Relevance | null): Promise<{ kept: KeptEntry[]; rejected: ReportedEntry[] }> {
    if (!relevance) return { kept: entries.map((e) => ({ ...e, score: null })), rejected: [] };
    const rows = await this.db.all<{ external_id: string; title: string }>("SELECT external_id, title FROM items WHERE follow_id = ?", [followId]);
    const titles = new Map(rows.map((i) => [plain(i.title), i.external_id]));
    const kept: KeptEntry[] = [];
    const rejected: ReportedEntry[] = [];
    for (const e of entries) {
      const score = scoreOf(relevance, e.title, e.summary);
      if (score < relevance.minimum) {
        rejected.push(e);
        continue;
      }
      const same = titles.get(plain(e.title));
      if (same !== undefined && same !== e.externalId) continue; // another source, or an earlier copy, gave it
      titles.set(plain(e.title), e.externalId);
      kept.push({ ...e, score, priority: relevancePriority(relevance, score, e.title) });
    }
    return { kept, rejected };
  }

  /**
   * The write that raises the follow's progress total by a check's releases, so « N de retard » counts what came out
   * (core/progress.ts); none when it does not move.
   */
  private async raisedTotal(followId: string, externalIds: string[]): Promise<Statement | null> {
    const f = await this.db.first<{ progress_done: number | null; progress_total: number | null; progress_unit: string | null }>(
      "SELECT progress_done, progress_total, progress_unit FROM follows WHERE id = ?",
      [followId],
    );
    if (!f || f.progress_total === null) return null;
    const p = { done: f.progress_done ?? 0, total: f.progress_total, unit: f.progress_unit ?? "" };
    const step = stepOf(p.unit);
    if (!step) return null;
    const next = afterReleased(p, step, highest(externalIds, step));
    return next && next !== p ? { sql: "UPDATE follows SET progress_total = ? WHERE id = ?", params: [next.total, followId] } : null;
  }

  /** The store itself as the ingestor's sink: the local CLI and the Workers cron. */
  sink(): Sink {
    return { due: (limit) => this.due(limit), report: (r) => this.report(r) };
  }
}
