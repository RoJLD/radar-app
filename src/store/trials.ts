// The things to try the user took from their reports, and the balance of their months (core/trials.ts), for their
// user only.
import type { SqlDb } from "@hub/web-kit/store";
import { dayOf } from "../core/deadlines.ts";
import { reportPeriod } from "../core/report.ts";
import type { MonthBalance, Trial, TrialPatch } from "../core/trials.ts";

const MONTHS = 6;

interface Row {
  id: string;
  report_id: string | null;
  title: string;
  article: string;
  url: string | null;
  ask_on: string;
  outcome: Trial["outcome"];
  lesson: string;
  created_at: string;
  answered_at: string | null;
}
const toTrial = (r: Row): Trial => ({ id: r.id, reportId: r.report_id, title: r.title, article: r.article, url: r.url, askOn: r.ask_on, outcome: r.outcome, lesson: r.lesson, createdAt: r.created_at, answeredAt: r.answered_at });

export class TrialStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** Those under way, the first to ask about first, then those answered, newest first. */
  async list(userId: string): Promise<Trial[]> {
    return (await this.db.all<Row>("SELECT * FROM trials WHERE user_id = ? ORDER BY answered_at IS NOT NULL, answered_at DESC, ask_on, created_at", [userId])).map(toTrial);
  }

  private async get(userId: string, id: string): Promise<Trial | null> {
    const r = await this.db.first<Row>("SELECT * FROM trials WHERE user_id = ? AND id = ?", [userId, id]);
    return r && toTrial(r);
  }

  async add(userId: string, t: Pick<Trial, "reportId" | "title" | "article" | "url" | "askOn">): Promise<Trial> {
    const id = this.newId();
    await this.db.run("INSERT INTO trials (id, user_id, report_id, title, article, url, ask_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, userId, t.reportId, t.title, t.article, t.url, t.askOn, this.now().toISOString()]);
    return (await this.get(userId, id))!;
  }

  async patch(userId: string, id: string, p: TrialPatch): Promise<Trial | null> {
    if ("askOn" in p) await this.db.run("UPDATE trials SET ask_on = ?, lesson = COALESCE(?, lesson), asked_at = NULL, outcome = NULL, answered_at = NULL WHERE user_id = ? AND id = ?", [p.askOn, p.lesson ?? null, userId, id]);
    else await this.db.run("UPDATE trials SET outcome = ?, lesson = ?, answered_at = COALESCE(answered_at, ?) WHERE user_id = ? AND id = ?", [p.outcome, p.lesson, this.now().toISOString(), userId, id]);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM trials WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }

  /** Those whose day came and that no notification asked about yet. */
  async toAsk(): Promise<{ userId: string; trial: Trial }[]> {
    const rows = await this.db.all<Row & { user_id: string }>("SELECT * FROM trials WHERE answered_at IS NULL AND asked_at IS NULL AND ask_on <= ? ORDER BY ask_on", [dayOf(this.now())]);
    return rows.map((r) => ({ userId: r.user_id, trial: toTrial(r) }));
  }

  async asked(id: string): Promise<void> {
    await this.db.run("UPDATE trials SET asked_at = ? WHERE id = ?", [this.now().toISOString(), id]);
  }

  /** The month under way and those before it, the months without anything left out. */
  async balance(userId: string): Promise<MonthBalance[]> {
    const count = async (table: string, date: string, start: string, end: string, more = "") =>
      (await this.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND ${date} >= ? AND ${date} < ?${more}`, [userId, start, end]))!.n;
    const out: MonthBalance[] = [];
    for (let back = 0; back < MONTHS; back++) {
      const { start, end } = reportPeriod(this.now(), "monthly", back);
      const [seen, kept, done, tried, worked] = await Promise.all([
        count("items", "seen_at", start, end),
        count("items", "saved_at", start, end),
        count("actions", "done_at", start, end),
        count("trials", "answered_at", start, end),
        count("trials", "answered_at", start, end, " AND outcome = 'worked'"),
      ]);
      if (!back || seen + kept + done + tried) out.push({ start, seen, kept, done, tried, worked });
    }
    return out;
  }
}
