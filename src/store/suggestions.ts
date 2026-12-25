// The proposals in the store: looked for a few follows at a time, kept with their reasons, taken or dismissed.
import type { SqlDb } from "@hub/web-kit/store";
import type { LookContext, Proposal, Reason, Suggestion } from "../core/suggest.ts";
import { LOOKS } from "../sources/looks.ts";
import type { SourceStore } from "./sources.ts";
import type { Store } from "./store.ts";

/** The follows looked from in one turn: polite, and the turn stays short. */
const PER_TURN = 3;
/** The proposals waiting at most for one user: a short list, not another feed. */
export const MAX_WAITING = 12;

interface Row {
  id: string;
  kind: Suggestion["kind"];
  source: string;
  ref: string;
  title: string;
  detail: string;
  url: string | null;
  reasons: string;
  created_at: string;
}

const strengthOf = (reasons: Reason[]): number => reasons.reduce((n, r) => n + r.strength, 0);
const toSuggestion = (r: Row): Suggestion => ({ id: r.id, kind: r.kind, source: r.source, ref: r.ref, title: r.title, detail: r.detail, url: r.url, reasons: JSON.parse(r.reasons) as Reason[], createdAt: r.created_at });

export class SuggestionStore {
  constructor(
    private readonly db: SqlDb,
    private readonly store: Store,
    private readonly sources: SourceStore,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** The user's proposals waiting, the most recommended first, those of a follow since removed left out. */
  async list(userId: string): Promise<Suggestion[]> {
    const follows = new Set((await this.store.listFollows(userId)).map((f) => f.id));
    const rows = await this.db.all<Row>("SELECT * FROM suggestions WHERE user_id = ? AND state = 'new' ORDER BY created_at DESC, rowid", [userId]);
    return rows
      .map(toSuggestion)
      .map((s) => ({ ...s, reasons: s.reasons.filter((r) => follows.has(r.followId)) }))
      .filter((s) => s.reasons.length)
      .sort((a, b) => strengthOf(b.reasons) - strengthOf(a.reasons))
      .slice(0, MAX_WAITING);
  }

  /** Looks from the follows due, for the users who asked for proposals; how many new ones. */
  async lookDue(fetchFn: typeof fetch, log: (line: string) => void): Promise<number> {
    const now = this.now();
    const due = await this.db.all<{ id: string; user_id: string; looked_at: string | null }>(
      `SELECT f.id, f.user_id, f.looked_at FROM follows f JOIN settings s ON s.user_id = f.user_id
       WHERE s.discover = 1 AND f.status = 'active' AND (f.looked_at IS NULL OR f.looked_at <= ?) ORDER BY f.looked_at`,
      [new Date(now.getTime() - Math.min(...LOOKS.map((l) => l.everyDays)) * 86_400_000).toISOString()],
    );
    let looked = 0;
    let added = 0;
    for (const { id, user_id, looked_at } of due) {
      if (looked >= PER_TURN) break;
      const follow = (await this.store.getFollow(user_id, id))!;
      const refs = await this.sources.list(user_id, id);
      const taken = new Set((await this.db.all<{ k: string }>("SELECT s.source || ' ' || s.ref AS k FROM follow_sources s JOIN follows f ON f.id = s.follow_id WHERE f.user_id = ?", [user_id])).map((r) => r.k));
      const offered = new Set((await this.db.all<{ k: string }>("SELECT source || ' ' || ref AS k FROM suggestions WHERE user_id = ?", [user_id])).map((r) => r.k));
      const titles = (await this.db.all<{ title: string }>("SELECT title FROM items WHERE follow_id = ?", [id])).map((i) => i.title);
      const ctx: LookContext = { follow, refs, titles, known: (s, r) => taken.has(`${s} ${r}`) || offered.has(`${s} ${r}`), fetch: fetchFn, now };
      let lookedAt: number | null = null;
      for (const { look, everyDays } of LOOKS) {
        if (looked_at && now.getTime() - Date.parse(looked_at) < everyDays * 86_400_000) continue;
        const found = look(ctx);
        if (!found) continue;
        lookedAt = now.getTime();
        try {
          for (const p of await found) if (!taken.has(`${p.source} ${p.ref}`) && (await this.keep(user_id, id, p))) added++;
        } catch (e) {
          lookedAt = now.getTime() - (everyDays - 1) * 86_400_000; // again tomorrow
          log(`radar: no proposal from a follow this time: ${(e as Error).message}`);
        }
      }
      if (lookedAt !== null) {
        looked++;
        await this.db.run("UPDATE follows SET looked_at = ? WHERE id = ?", [new Date(lookedAt).toISOString(), id]);
      }
    }
    return added;
  }

  /** Keeps a proposal, or adds this follow's reasons to the one already there; whether it is new. */
  private async keep(userId: string, followId: string, p: Proposal): Promise<boolean> {
    const reason: Reason = { followId, why: p.why, strength: p.strength };
    const had = await this.db.first<Row>("SELECT * FROM suggestions WHERE user_id = ? AND source = ? AND ref = ?", [userId, p.source, p.ref]);
    if (had) {
      const reasons = [...(JSON.parse(had.reasons) as Reason[]).filter((r) => r.followId !== followId), reason];
      await this.db.run("UPDATE suggestions SET reasons = ? WHERE id = ?", [JSON.stringify(reasons), had.id]);
      return false;
    }
    await this.db.run("INSERT INTO suggestions (id, user_id, kind, source, ref, title, detail, url, reasons, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
      this.newId(), userId, p.kind, p.source, p.ref, p.title, p.detail, p.url, JSON.stringify([reason]), this.now().toISOString(),
    ]);
    return true;
  }

  /**
   * The user's answer: `follow` (or `watchlist`, « À voir ») makes a work a follow and adds a feed to its theme;
   * `dismiss` sets it aside for good, `restore` takes that back. False when it is not theirs or not waiting.
   */
  async answer(userId: string, id: string, action: "follow" | "watchlist" | "dismiss" | "restore"): Promise<boolean> {
    const row = await this.db.first<Row>("SELECT * FROM suggestions WHERE user_id = ? AND id = ? AND state = ?", [userId, id, action === "restore" ? "dismissed" : "new"]);
    if (!row) return false;
    const s = toSuggestion(row);
    if (action === "follow" || action === "watchlist") {
      let followId: string;
      if (s.kind === "work") {
        followId = (await this.store.createFollow(userId, { name: s.title.slice(0, 200), category: "oeuvre", kind: "Anime", progress: null, status: action === "watchlist" ? "watchlist" : "active" })).id;
      } else followId = s.reasons[0]!.followId;
      const settings = s.source === "rss" ? { kind: "article" } : {};
      if (!(await this.sources.add(userId, followId, { source: s.source, ref: s.ref, settings }))) return false;
    }
    const state = action === "dismiss" ? "dismissed" : action === "restore" ? "new" : "added";
    await this.db.run("UPDATE suggestions SET state = ? WHERE id = ?", [state, id]);
    return true;
  }
}
