// What the user lets others read: the channels with their publications, and the addresses that open one recipe's feed
// or one channel, each cut on its own.
import type { SqlDb } from "@hub/web-kit/store";
import { InputError } from "../core/model.ts";
import type { Report } from "../core/report.ts";
import { ReportStore } from "./reports.ts";

/** What an address opens: the feed in the order of a recipe of the user's algorithm, or a channel. */
export type Target = { recipe: string } | { channelId: string };

export interface Access {
  id: string;
  name: string;
  recipe: string | null;
  channelId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ChannelPublication {
  id: string;
  visibility: "private" | "link";
  report: Report;
}

export interface Channel {
  id: string;
  name: string;
  /** Newest first. */
  publications: ChannelPublication[];
}

interface AccessRow {
  id: string;
  user_id: string;
  name: string;
  recipe: string | null;
  channel_id: string | null;
  created_at: string;
  last_used_at: string | null;
}

const MAX_ACCESSES = 50;
/** The last use is written at most this often. */
const USE_STEP_MS = 3_600_000;

const toAccess = (r: AccessRow): Access => ({ id: r.id, name: r.name, recipe: r.recipe, channelId: r.channel_id, createdAt: r.created_at, lastUsedAt: r.last_used_at });

/** 256 random bits, for an address nobody can guess. */
function newToken(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const hashOf = async (token: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class SharingStore {
  constructor(
    private readonly db: SqlDb,
    private readonly reports: ReportStore,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  // --- the channels ---

  /** The user's channels: one per theme that has a report, its finished reports in it, private at first. */
  async channels(userId: string): Promise<Channel[]> {
    const created = this.now().toISOString();
    for (const f of await this.db.all<{ id: string }>("SELECT id FROM follows WHERE user_id = ? AND report IS NOT NULL AND id NOT IN (SELECT follow_id FROM channels)", [userId])) {
      await this.db.run("INSERT OR IGNORE INTO channels (id, user_id, follow_id, created_at) VALUES (?, ?, ?, ?)", [this.newId(), userId, f.id, created]);
    }
    const rows = await this.db.all<{ id: string; follow_id: string; name: string; reported: number }>(
      "SELECT c.id, c.follow_id, f.name, f.report IS NOT NULL AS reported FROM channels c JOIN follows f ON f.id = c.follow_id WHERE c.user_id = ? ORDER BY c.created_at, c.rowid",
      [userId],
    );
    const reports = (await this.reports.list(userId)).filter((r) => r.final);
    const published = await this.publicationRows(userId);
    const out: Channel[] = [];
    for (const c of rows) {
      const publications: ChannelPublication[] = [];
      for (const report of reports.filter((r) => r.followId === c.follow_id)) {
        let p = published.get(report.id);
        if (!p) {
          p = { id: this.newId(), report_id: report.id, visibility: "private" };
          // another request may have added it in between: its id is the one that stays
          await this.db.run("INSERT OR IGNORE INTO publications (id, channel_id, report_id) VALUES (?, ?, ?)", [p.id, c.id, report.id]);
          p = (await this.publicationRows(userId)).get(report.id) ?? p;
        }
        publications.push({ id: p.id, visibility: p.visibility, report });
      }
      if (c.reported || publications.length) out.push({ id: c.id, name: c.name, publications });
    }
    return out;
  }

  private async publicationRows(userId: string): Promise<Map<string, { id: string; report_id: string; visibility: "private" | "link" }>> {
    const rows = await this.db.all<{ id: string; report_id: string; visibility: "private" | "link" }>(
      "SELECT p.id, p.report_id, p.visibility FROM publications p JOIN channels c ON c.id = p.channel_id WHERE c.user_id = ?",
      [userId],
    );
    return new Map(rows.map((r) => [r.report_id, r]));
  }

  /** Shares a publication with those who hold its channel's link, or takes it back; false when it is not the user's. */
  async setVisibility(userId: string, id: string, visibility: "private" | "link"): Promise<boolean> {
    const { changes } = await this.db.run("UPDATE publications SET visibility = ?, shared_at = ? WHERE id = ? AND channel_id IN (SELECT id FROM channels WHERE user_id = ?)", [visibility, visibility === "link" ? this.now().toISOString() : null, id, userId]);
    return changes > 0;
  }

  /** What a channel's link shows: the publications shared, newest first, each with when it was shared. */
  async shared(channelId: string): Promise<{ name: string; publications: (ChannelPublication & { sharedAt: string })[] } | null> {
    const c = await this.db.first<{ user_id: string; name: string }>("SELECT c.user_id, f.name FROM channels c JOIN follows f ON f.id = c.follow_id WHERE c.id = ?", [channelId]);
    if (!c) return null;
    const rows = await this.db.all<{ id: string; report_id: string; shared_at: string }>("SELECT id, report_id, shared_at FROM publications WHERE channel_id = ? AND visibility = 'link'", [channelId]);
    const byReport = new Map(rows.map((r) => [r.report_id, r]));
    const publications = (await this.reports.list(c.user_id)).flatMap((report) => {
      const p = byReport.get(report.id);
      return p ? [{ id: p.id, visibility: "link" as const, report, sharedAt: p.shared_at }] : [];
    });
    return { name: c.name, publications };
  }

  // --- the addresses ---

  async accesses(userId: string): Promise<Access[]> {
    return (await this.db.all<AccessRow>("SELECT * FROM accesses WHERE user_id = ? ORDER BY created_at, rowid", [userId])).map(toAccess);
  }

  /** A new address, its token given this once; null when the channel is not the user's. */
  async open(userId: string, name: string, target: Target): Promise<{ access: Access; token: string } | null> {
    if ("channelId" in target && !(await this.db.first("SELECT id FROM channels WHERE id = ? AND user_id = ?", [target.channelId, userId]))) return null;
    if ((await this.accesses(userId)).length >= MAX_ACCESSES) throw new InputError("accesses", `at most ${MAX_ACCESSES} addresses: cut one first`);
    const token = newToken();
    const id = this.newId();
    await this.db.run("INSERT INTO accesses (id, user_id, name, recipe, channel_id, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      id,
      userId,
      name,
      "recipe" in target ? target.recipe : null,
      "channelId" in target ? target.channelId : null,
      await hashOf(token),
      this.now().toISOString(),
    ]);
    return { access: toAccess((await this.db.first<AccessRow>("SELECT * FROM accesses WHERE id = ?", [id]))!), token };
  }

  async cut(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM accesses WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }

  /** Whose address a token opens, and what; null for a wrong or a cut one. */
  async resolve(token: string): Promise<{ userId: string; target: Target } | null> {
    if (!/^[\w-]{43}$/.test(token)) return null;
    const r = await this.db.first<AccessRow>("SELECT * FROM accesses WHERE token_hash = ?", [await hashOf(token)]);
    if (!r) return null;
    const now = this.now();
    if (!r.last_used_at || now.getTime() - Date.parse(r.last_used_at) >= USE_STEP_MS) await this.db.run("UPDATE accesses SET last_used_at = ? WHERE id = ?", [now.toISOString(), r.id]);
    return { userId: r.user_id, target: r.recipe !== null ? { recipe: r.recipe } : { channelId: r.channel_id! } };
  }
}
