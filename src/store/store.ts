// Radar's store: every read and write takes the user it acts for, so one user never reaches another's rows.
import { buildDigest, lastPeriod, type Digest } from "../core/digest.ts";
import { afterSeen, entryNumber, highest } from "../core/progress.ts";
import {
  DEFAULT_SETTINGS,
  DIGEST_FREQUENCIES,
  type Category,
  type DigestFrequency,
  type Follow,
  type FollowPatch,
  type Item,
  type ItemPatch,
  type NewFollow,
  type Settings,
} from "../core/model.ts";
import type { Relevance } from "../core/relevance.ts";
import type { Algorithm } from "../core/algorithm.ts";
import type { RecallItem } from "../core/recall.ts";
import type { ReportSettings } from "../core/report.ts";
import { NO_BRIDGE, unlocks, unlockUntil, type BridgeStatus, type FocusSession, type RewardState } from "../core/reward.ts";
import type { SqlDb } from "@hub/web-kit/store";

/** App Focus unlocks are kept a month past their end, then pruned. */
const PRUNE_DAYS = 30;

interface FollowRow {
  id: string;
  name: string;
  category: Category;
  kind: string | null;
  progress_done: number | null;
  progress_total: number | null;
  progress_unit: string | null;
  link: string | null;
  status: string | null;
  relevance: string | null;
  report: string | null;
  created_at: string;
}

export interface ItemRow {
  id: string;
  follow_id: string;
  source: string;
  external_id: string;
  title: string;
  detail: string;
  url: string | null;
  audio_url: string | null;
  published_at: string | null;
  minutes: number | null;
  priority: Item["priority"];
  score: number | null;
  feedback: Item["feedback"];
  saved_at: string | null;
  seen: number;
  seen_at: string | null;
  created_at: string;
}

const toFollow = (r: FollowRow): Follow => ({
  id: r.id,
  name: r.name,
  category: r.category,
  kind: r.kind,
  progress:
    r.progress_total !== null
      ? { done: r.progress_done ?? 0, total: r.progress_total, unit: r.progress_unit ?? "" }
      : null,
  link: r.link ?? null,
  status: r.status === "watchlist" ? "watchlist" : "active",
  relevance: r.relevance ? (JSON.parse(r.relevance) as Relevance) : null,
  report: r.report ? (JSON.parse(r.report) as ReportSettings) : null,
  createdAt: r.created_at,
});

export const toItem = (r: ItemRow): Item => ({
  id: r.id,
  followId: r.follow_id,
  source: r.source,
  externalId: r.external_id,
  title: r.title,
  detail: r.detail,
  url: r.url,
  audioUrl: r.audio_url,
  publishedAt: r.published_at,
  minutes: r.minutes,
  priority: r.priority,
  score: r.score,
  feedback: r.feedback,
  savedAt: r.saved_at,
  seen: r.seen === 1,
  seenAt: r.seen_at,
  createdAt: r.created_at,
});

interface DigestRow {
  id: string;
  period_start: string;
  period_end: string;
  counts: string;
  item_ids: string;
  created_at: string;
}

const toDigest = (r: DigestRow): Digest => ({
  id: r.id,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  counts: JSON.parse(r.counts) as Digest["counts"],
  itemIds: JSON.parse(r.item_ids) as string[],
  createdAt: r.created_at,
});

/** What GET /api/digest answers: the user's frequency, the last finished period's digest, when the next one ends. */
export interface DigestAnswer {
  frequency: DigestFrequency;
  digest: Digest | null;
  nextAt: string | null;
}

export interface NewItem {
  followId: string;
  source: string;
  externalId: string;
  contentHash?: string | null;
  title: string;
  detail?: string;
  url?: string | null;
  publishedAt?: string | null;
  minutes?: number | null;
  /** What its author says of it. */
  summary?: string;
  priority: Item["priority"];
}

export class Store {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  private stamp(): string {
    return this.now().toISOString();
  }

  // --- users ---

  async ensureUser(id: string, displayName: string): Promise<void> {
    await this.db.run("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, ?)", [
      id,
      displayName,
      this.stamp(),
    ]);
  }

  /** Erasure: the user and every row of theirs (ON DELETE CASCADE). */
  async deleteUser(userId: string): Promise<boolean> {
    const [, users] = await this.db.batch([
      { sql: "DELETE FROM push_subscriptions WHERE user = ?", params: [userId] }, // the kit's table, without a foreign key
      { sql: "DELETE FROM users WHERE id = ?", params: [userId] },
    ]);
    return users! > 0;
  }

  // --- follows ---

  async listFollows(userId: string): Promise<Follow[]> {
    const rows = await this.db.all<FollowRow>(
      "SELECT * FROM follows WHERE user_id = ? ORDER BY created_at DESC, rowid DESC",
      [userId],
    );
    return rows.map(toFollow);
  }

  async getFollow(userId: string, id: string): Promise<Follow | null> {
    const r = await this.db.first<FollowRow>("SELECT * FROM follows WHERE user_id = ? AND id = ?", [userId, id]);
    return r ? toFollow(r) : null;
  }

  async createFollow(userId: string, f: NewFollow): Promise<Follow> {
    const id = this.newId();
    await this.db.run(
      `INSERT INTO follows (id, user_id, name, category, kind, progress_done, progress_total, progress_unit, link, status, relevance, report, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        userId,
        f.name,
        f.category,
        f.kind,
        f.progress?.done ?? null,
        f.progress?.total ?? null,
        f.progress?.unit ?? null,
        f.link ?? null,
        f.status ?? "active",
        f.relevance ? JSON.stringify(f.relevance) : null,
        f.report ? JSON.stringify(f.report) : null,
        this.stamp(),
      ],
    );
    return (await this.getFollow(userId, id))!;
  }

  async updateFollow(userId: string, id: string, patch: FollowPatch): Promise<Follow | null> {
    const current = await this.getFollow(userId, id);
    if (!current) return null;
    const next = { ...current, ...patch };
    await this.db.run(
      `UPDATE follows SET name = ?, kind = ?, progress_done = ?, progress_total = ?, progress_unit = ?, link = ?, status = ?, relevance = ?, report = ?
       WHERE user_id = ? AND id = ?`,
      [
        next.name,
        next.kind,
        next.progress?.done ?? null,
        next.progress?.total ?? null,
        next.progress?.unit ?? null,
        next.link ?? null,
        next.status,
        next.relevance ? JSON.stringify(next.relevance) : null,
        next.report ? JSON.stringify(next.report) : null,
        userId,
        id,
      ],
    );
    // Other keywords: every source is read again from the start, as on its first check (SourceStore.report).
    if (JSON.stringify(next.relevance) !== JSON.stringify(current.relevance)) {
      await this.db.run("UPDATE follow_sources SET cursor = NULL, last_checked_at = NULL, next_due_at = ? WHERE follow_id = ?", [this.stamp(), id]);
    }
    return this.getFollow(userId, id);
  }

  async deleteFollow(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM follows WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }

  // --- items ---

  /**
   * The user's items, unseen first, newest first: those of the follows they follow (the feed, the digest), or with
   * `watchlist` those of the follows « À voir » too (the account's export).
   */
  async listItems(userId: string, category?: Category, { watchlist = false }: { watchlist?: boolean } = {}): Promise<Item[]> {
    const rows = await this.db.all<ItemRow>(
      `SELECT i.* FROM items i JOIN follows f ON f.id = i.follow_id
       WHERE i.user_id = ?${category ? " AND f.category = ?" : ""}${watchlist ? "" : " AND f.status = 'active'"}
       ORDER BY i.seen, i.created_at DESC, i.rowid DESC`,
      category ? [userId, category] : [userId],
    );
    return rows.map(toItem);
  }

  /** The feed's items, each with what its source says of it. */
  async listItemsWithSummary(userId: string): Promise<(Item & { summary: string })[]> {
    const rows = await this.db.all<{ id: string; summary: string }>("SELECT id, summary FROM items WHERE user_id = ?", [userId]);
    const summaries = new Map(rows.map((r) => [r.id, r.summary]));
    return (await this.listItems(userId)).map((i) => ({ ...i, summary: summaries.get(i.id) ?? "" }));
  }

  /** Every item of the user's, with its summary: the account's export. */
  async everythingWithSummary(userId: string): Promise<(Item & { summary: string })[]> {
    const rows = await this.db.all<ItemRow & { summary: string }>("SELECT * FROM items WHERE user_id = ? ORDER BY seen, created_at DESC, rowid DESC", [userId]);
    return rows.map((r) => ({ ...toItem(r), summary: r.summary }));
  }

  /**
   * Adds an item unless the same (follow, source, external id) is already there: the deduplication.
   * Returns the new item, or null for a duplicate or a follow that is not the user's.
   */
  async addItem(userId: string, n: NewItem): Promise<Item | null> {
    if (!(await this.getFollow(userId, n.followId))) return null;
    const id = this.newId();
    const { changes } = await this.db.run(
      `INSERT OR IGNORE INTO items
         (id, user_id, follow_id, source, external_id, content_hash, title, detail, summary, url, published_at, minutes, priority, seen, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        id,
        userId,
        n.followId,
        n.source,
        n.externalId,
        n.contentHash ?? null,
        n.title,
        n.detail ?? "",
        n.summary ?? "",
        n.url ?? null,
        n.publishedAt ?? null,
        n.minutes ?? null,
        n.priority,
        this.stamp(),
      ],
    );
    if (!changes) return null;
    const r = await this.db.first<ItemRow>("SELECT * FROM items WHERE id = ?", [id]);
    return r ? toItem(r) : null;
  }

  /** Marks an item seen, dated the first time (or not seen); seeing an episode or a chapter moves its follow's progress (core/progress.ts). */
  async setSeen(userId: string, id: string, seen: boolean): Promise<Item | null> {
    const { changes } = await this.db.run(`UPDATE items SET seen = ?, seen_at = ${seen ? "COALESCE(seen_at, ?)" : "?"} WHERE user_id = ? AND id = ?`, [
      seen ? 1 : 0,
      seen ? this.stamp() : null,
      userId,
      id,
    ]);
    if (!changes) return null;
    const r = await this.db.first<ItemRow>("SELECT * FROM items WHERE user_id = ? AND id = ?", [userId, id]);
    if (r && seen) await this.progressFromSeen(userId, r);
    return r ? toItem(r) : null;
  }

  /** What the user does of an item (parseItemPatch): seen, useful or not, kept. */
  async updateItem(userId: string, id: string, p: ItemPatch): Promise<Item | null> {
    if (p.feedback !== undefined) await this.db.run("UPDATE items SET feedback = ? WHERE user_id = ? AND id = ?", [p.feedback, userId, id]);
    if (p.saved !== undefined) await this.db.run(`UPDATE items SET saved_at = ${p.saved ? "COALESCE(saved_at, ?)" : "?"} WHERE user_id = ? AND id = ?`, [p.saved ? this.stamp() : null, userId, id]);
    if (p.seen !== undefined) return this.setSeen(userId, id, p.seen);
    const r = await this.db.first<ItemRow>("SELECT * FROM items WHERE user_id = ? AND id = ?", [userId, id]);
    return r ? toItem(r) : null;
  }

  async forgetFeedback(userId: string): Promise<void> {
    await this.db.run("UPDATE items SET feedback = NULL WHERE user_id = ? AND feedback IS NOT NULL", [userId]);
  }

  /** The items the user kept, newest kept first, with their follow's name and what their source says of them. */
  async library(userId: string): Promise<(Item & { follow: string; summary: string })[]> {
    const rows = await this.db.all<ItemRow & { follow: string; summary: string }>(
      "SELECT i.*, f.name AS follow FROM items i JOIN follows f ON f.id = i.follow_id WHERE i.user_id = ? AND i.saved_at IS NOT NULL ORDER BY i.saved_at DESC, i.rowid DESC",
      [userId],
    );
    return rows.map((r) => ({ ...toItem(r), follow: r.follow, summary: r.summary }));
  }

  /** Every item Radar holds for the user, those of the follows « À voir » too, to look into (core/recall.ts). */
  async everything(userId: string): Promise<RecallItem[]> {
    const rows = await this.db.all<ItemRow & { follow: string; summary: string }>("SELECT i.*, f.name AS follow FROM items i JOIN follows f ON f.id = i.follow_id WHERE i.user_id = ?", [userId]);
    return rows.map((r) => ({ ...toItem(r), follow: r.follow, summary: r.summary }));
  }

  private async progressFromSeen(userId: string, item: ItemRow): Promise<void> {
    const e = entryNumber(item.external_id);
    const follow = e && (await this.getFollow(userId, item.follow_id));
    if (!e || !follow) return;
    const ids = await this.db.all<{ external_id: string }>("SELECT external_id FROM items WHERE user_id = ? AND follow_id = ?", [userId, item.follow_id]);
    const next = afterSeen(follow.progress, e.step, e.n, highest(ids.map((x) => x.external_id), e.step));
    if (next !== follow.progress) await this.updateFollow(userId, follow.id, { progress: next });
  }

  // --- settings ---

  async getSettings(userId: string): Promise<Settings> {
    const r = await this.db.first<{ filter: Settings["filter"]; reward: number; digest_frequency: string; focus_bridge: number; algorithm: string | null; discover: number }>(
      "SELECT filter, reward, digest_frequency, focus_bridge, algorithm, discover FROM settings WHERE user_id = ?",
      [userId],
    );
    if (!r) return { ...DEFAULT_SETTINGS };
    // A value written before the frequencies were checked reads as the default.
    const digestFrequency = DIGEST_FREQUENCIES.includes(r.digest_frequency as DigestFrequency)
      ? (r.digest_frequency as DigestFrequency)
      : DEFAULT_SETTINGS.digestFrequency;
    return { filter: r.filter, reward: r.reward === 1, digestFrequency, focusBridge: r.focus_bridge === 1, algorithm: r.algorithm ? (JSON.parse(r.algorithm) as Algorithm) : null, discover: r.discover === 1 };
  }

  async updateSettings(userId: string, patch: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.getSettings(userId)), ...patch };
    await this.db.run(
      `INSERT INTO settings (user_id, filter, reward, digest_frequency, focus_bridge, algorithm, discover) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET filter = excluded.filter, reward = excluded.reward,
         digest_frequency = excluded.digest_frequency, focus_bridge = excluded.focus_bridge, algorithm = excluded.algorithm,
         discover = excluded.discover`,
      [userId, next.filter, next.reward ? 1 : 0, next.digestFrequency, next.focusBridge ? 1 : 0, next.algorithm && JSON.stringify(next.algorithm), next.discover ? 1 : 0],
    );
    return next;
  }

  // --- digests (SPEC §7) ---

  /**
   * The digest of the user's last finished period, built from their items and stored on its first read: stored once,
   * it stays as it was built (a later « seen » changes the feed, not the digest). None when the frequency is off.
   */
  async digestFor(userId: string): Promise<DigestAnswer> {
    const { digestFrequency: frequency } = await this.getSettings(userId);
    const period = lastPeriod(this.now(), frequency);
    if (!period) return { frequency, digest: null, nextAt: null };
    const row = await this.db.first<DigestRow>("SELECT * FROM digests WHERE user_id = ? AND period_start = ?", [userId, period.start]);
    if (row && row.period_end === period.end) return { frequency, digest: toDigest(row), nextAt: period.next };
    // None yet, or one of another frequency that started the same day: (re)built for this period.
    const built = buildDigest(await this.listItems(userId), period);
    const digest: Digest = { id: this.newId(), ...built, createdAt: this.stamp() };
    await this.db.run(
      `INSERT INTO digests (id, user_id, period_start, period_end, counts, item_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, period_start) DO UPDATE SET id = excluded.id, period_end = excluded.period_end,
         counts = excluded.counts, item_ids = excluded.item_ids, created_at = excluded.created_at`,
      [digest.id, userId, digest.periodStart, digest.periodEnd, JSON.stringify(digest.counts), JSON.stringify(digest.itemIds), digest.createdAt],
    );
    return { frequency, digest, nextAt: period.next };
  }

  // --- the reward mode's bridge with App Focus (SPEC §5.5) ---

  /**
   * A completed App Focus session unlocks the feed of every user who has the bridge on, until `unlockUntil` (once per
   * user and session event: a message delivered twice unlocks once). Unlocks a month past their end are pruned. The
   * users newly unlocked.
   */
  async unlockFromFocus(s: FocusSession): Promise<string[]> {
    if (!unlocks(s)) return [];
    const now = this.now();
    const until = unlockUntil(s.endedAt, now);
    await this.db.run("DELETE FROM reward_unlocks WHERE until < ?", [new Date(now.getTime() - PRUNE_DAYS * 86_400_000).toISOString()]);
    const users = await this.db.all<{ user_id: string }>("SELECT user_id FROM settings WHERE focus_bridge = 1 ORDER BY user_id", []);
    const unlocked: string[] = [];
    for (const { user_id } of users) {
      const { changes } = await this.db.run(
        `INSERT INTO reward_unlocks (user_id, event_id, session_id, minutes, ended_at, until, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, event_id) DO NOTHING`,
        [user_id, s.eventId, s.sessionId, s.minutes, s.endedAt, until, now.toISOString()],
      );
      if (changes > 0) unlocked.push(user_id);
    }
    return unlocked;
  }

  /** The user's reward state: their settings, the bridge's status, and the unlock that lasts longest, if one lasts. */
  async rewardFor(userId: string, bridge: BridgeStatus = NO_BRIDGE): Promise<RewardState> {
    const { reward, focusBridge } = await this.getSettings(userId);
    const r = await this.db.first<{ minutes: number; ended_at: string; until: string }>(
      "SELECT minutes, ended_at, until FROM reward_unlocks WHERE user_id = ? AND until > ? ORDER BY until DESC LIMIT 1",
      [userId, this.now().toISOString()],
    );
    const on = focusBridge && Boolean(r);
    return { reward, focusBridge, bridge, unlocked: on, until: on ? r!.until : null, session: on ? { minutes: r!.minutes, endedAt: r!.ended_at } : null };
  }

  /** The user's App Focus unlocks, newest first (the account's export). */
  async listUnlocks(userId: string): Promise<{ sessionId: string; minutes: number; endedAt: string; until: string }[]> {
    const rows = await this.db.all<{ session_id: string; minutes: number; ended_at: string; until: string }>(
      "SELECT session_id, minutes, ended_at, until FROM reward_unlocks WHERE user_id = ? ORDER BY ended_at DESC",
      [userId],
    );
    return rows.map((r) => ({ sessionId: r.session_id, minutes: r.minutes, endedAt: r.ended_at, until: r.until }));
  }

  /** The user's stored digests, newest period first (the account's export). */
  async listDigests(userId: string): Promise<Digest[]> {
    const rows = await this.db.all<DigestRow>("SELECT * FROM digests WHERE user_id = ? ORDER BY period_start DESC", [userId]);
    return rows.map(toDigest);
  }
}
