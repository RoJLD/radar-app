// The reports in the store: those due built from the items, kept as they were built, and read back by their user.
import type { SqlDb } from "@hub/web-kit/store";
import { MAIL_TRIES, mailDueAt } from "../core/delivery.ts";
import type { Relevance } from "../core/relevance.ts";
import { REPORT_DELAY_MS, SILENT_DAYS, buildReport, dateOf, isQuestion, itemsOf, reportPeriod, type Report, type ReportContent, type ReportFrequency, type ReportSettings } from "../core/report.ts";
import { DEFAULT_SIGNALS, emergingOf, type SignalSettings } from "../core/signals.ts";
import type { Algorithm } from "../core/algorithm.ts";
import type { Category } from "../core/model.ts";
import { isHidden, tasteScorer } from "../core/ranking.ts";
import { debatesOf } from "../core/debates.ts";
import { storiesOf } from "../core/stories.ts";
import type { Reason } from "../core/suggest.ts";
import type { TrialIdea } from "../core/trials.ts";
import { toItem, type ItemRow } from "./store.ts";
import type { Period } from "../core/digest.ts";

interface FollowRow {
  id: string;
  user_id: string;
  name: string;
  category: Category;
  relevance: string | null;
  report: string;
  created_at: string;
}

interface ReportRow {
  id: string;
  follow_id: string;
  period_start: string;
  period_end: string;
  every: ReportFrequency;
  final: number;
  content: string;
  created_at: string;
  email: number;
  mail_tries: number;
  mailed_at: string | null;
  mail_error: string | null;
}

const toReport = (r: ReportRow): Report => ({
  id: r.id,
  followId: r.follow_id,
  start: r.period_start,
  end: r.period_end,
  every: r.every,
  final: r.final === 1,
  content: JSON.parse(r.content) as ReportContent,
  createdAt: r.created_at,
  mail: r.email === 1 ? { sentAt: r.mailed_at, error: r.mail_error } : null,
});

const FOLLOW = "SELECT id, user_id, name, category, relevance, report, created_at FROM follows";

export class ReportStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly signals: () => SignalSettings = () => DEFAULT_SIGNALS,
  ) {}

  /** The user's reports, newest period first. */
  async list(userId: string): Promise<Report[]> {
    return (await this.db.all<ReportRow>("SELECT * FROM reports WHERE user_id = ? ORDER BY period_start DESC, created_at DESC", [userId])).map(toReport);
  }

  async get(userId: string, id: string): Promise<Report | null> {
    const r = await this.db.first<ReportRow>("SELECT * FROM reports WHERE user_id = ? AND id = ?", [userId, id]);
    return r && toReport(r);
  }

  /** The report of the period under way, as it stands; null when the follow is not the user's or wants no report. */
  async buildNow(userId: string, followId: string): Promise<Report | null> {
    const f = await this.db.first<FollowRow>(`${FOLLOW} WHERE user_id = ? AND id = ? AND report IS NOT NULL`, [userId, followId]);
    return f && this.build(f, 0);
  }

  /** Builds every user's reports whose period ended and that are not built yet; those built. */
  async buildDue(): Promise<{ userId: string; report: Report; settings: ReportSettings }[]> {
    const now = this.now();
    const built: { userId: string; report: Report; settings: ReportSettings }[] = [];
    for (const f of await this.db.all<FollowRow>(`${FOLLOW} WHERE report IS NOT NULL AND status = 'active'`)) {
      const settings = JSON.parse(f.report) as ReportSettings;
      const { every } = settings;
      const last = reportPeriod(now, every, 1);
      if (f.created_at >= last.end || now.getTime() < Date.parse(last.end) + REPORT_DELAY_MS) continue;
      const done = await this.db.first("SELECT id FROM reports WHERE follow_id = ? AND every = ? AND period_start = ? AND final = 1", [f.id, every, last.start]);
      if (!done) built.push({ userId: f.user_id, report: await this.build(f, 1), settings });
    }
    return built;
  }

  /** Adds the AI's lines to a report. */
  async addSummary(r: Report, summary: string): Promise<Report> {
    const content = { ...r.content, summary };
    await this.db.run("UPDATE reports SET content = ? WHERE id = ?", [JSON.stringify(content), r.id]);
    return { ...r, content };
  }

  /** Adds what the AI proposes to try. */
  async addTrial(r: Report, trial: TrialIdea): Promise<Report> {
    const content = { ...r.content, trial };
    await this.db.run("UPDATE reports SET content = ? WHERE id = ?", [JSON.stringify(content), r.id]);
    return { ...r, content };
  }

  /** The final reports to send by e-mail now: not sent yet, and their next try due. */
  async mailDue(): Promise<{ userId: string; report: Report }[]> {
    const rows = await this.db.all<ReportRow & { user_id: string }>("SELECT * FROM reports WHERE email = 1 AND final = 1 AND mailed_at IS NULL AND mail_tries < ? ORDER BY created_at", [MAIL_TRIES]);
    const now = this.now().getTime();
    return rows.filter((r) => now >= mailDueAt(r.created_at, r.mail_tries)).map((r) => ({ userId: r.user_id, report: toReport(r) }));
  }

  /** Counts a try before it is made: a crash in the middle never sends for ever. */
  async mailTried(id: string): Promise<void> {
    await this.db.run("UPDATE reports SET mail_tries = mail_tries + 1 WHERE id = ?", [id]);
  }

  async mailEnded(id: string, error: string | null): Promise<void> {
    await this.db.run("UPDATE reports SET mailed_at = ?, mail_error = ? WHERE id = ?", [error ? null : this.now().toISOString(), error?.slice(0, 300) ?? null, id]);
  }

  private async build(f: FollowRow, back: 0 | 1): Promise<Report> {
    const now = this.now();
    const { every, email } = JSON.parse(f.report) as ReportSettings;
    const { period, content } = await this.contentOf(f, every, back);
    const id = this.newId();
    // the running period's report is replaced each time, and at last by the final one
    await this.db.run(
      `INSERT INTO reports (id, user_id, follow_id, period_start, period_end, every, final, content, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (follow_id, every, period_start) DO UPDATE SET final = excluded.final, content = excluded.content, email = excluded.email, created_at = excluded.created_at`,
      [id, f.user_id, f.id, period.start, period.end, every, back, JSON.stringify(content), back && email ? 1 : 0, now.toISOString()],
    );
    return toReport((await this.db.first<ReportRow>("SELECT * FROM reports WHERE follow_id = ? AND every = ? AND period_start = ?", [f.id, every, period.start]))!);
  }

  /**
   * What a month brought to each theme the user follows, with a report or not; nothing is stored. A month reported
   * already is as its report, its AI's lines included. `back`: 0 the month under way, 1 the last one.
   */
  async monthOf(userId: string, back: 0 | 1): Promise<{ period: Period; contents: ReportContent[] }> {
    const period = reportPeriod(this.now(), "monthly", back);
    const contents: ReportContent[] = [];
    for (const f of await this.db.all<FollowRow>(`${FOLLOW} WHERE user_id = ? AND status = 'active' AND category = 'theme' ORDER BY created_at, rowid`, [userId])) {
      const kept = await this.db.first<{ content: string }>("SELECT content FROM reports WHERE follow_id = ? AND every = 'monthly' AND period_start = ? AND final = 1", [f.id, period.start]);
      contents.push(kept ? (JSON.parse(kept.content) as ReportContent) : (await this.contentOf(f, "monthly", back)).content);
    }
    return { period, contents: contents.filter((c) => c.found > 0) };
  }

  private async contentOf(f: FollowRow, every: ReportFrequency, back: 0 | 1): Promise<{ period: Period; content: ReportContent }> {
    const now = this.now();
    const period = reportPeriod(now, every, back);
    const before = reportPeriod(now, every, back + 1);
    const previous = await this.db.first<{ created_at: string; content: string }>("SELECT created_at, content FROM reports WHERE follow_id = ? AND every = ? AND period_start = ? AND final = 1", [f.id, every, before.start]);
    const rows = await this.db.all<ItemRow & { summary: string }>("SELECT * FROM items WHERE follow_id = ?", [f.id]);
    const items = rows.map((r) => ({ ...toItem(r), summary: r.summary }));
    const read = itemsOf(items, period, previous?.created_at ?? null);
    const relevance = f.relevance ? (JSON.parse(f.relevance) as Relevance) : null;
    const saved = await this.db.first<{ algorithm: string | null }>("SELECT algorithm FROM settings WHERE user_id = ?", [f.user_id]);
    const algorithm = saved?.algorithm ? (JSON.parse(saved.algorithm) as Algorithm) : null;
    // the tastes come from all the user rated, not from this follow alone
    const rated = algorithm?.on ? (await this.db.all<ItemRow>("SELECT * FROM items WHERE user_id = ? AND feedback IS NOT NULL", [f.user_id])).map(toItem) : [];
    const follows = algorithm?.on ? (await this.db.all<Pick<FollowRow, "id" | "name" | "category" | "relevance">>("SELECT id, name, category, relevance FROM follows WHERE user_id = ?", [f.user_id])).map((x) => ({ ...x, relevance: x.relevance ? (JSON.parse(x.relevance) as Relevance) : null })) : [];
    const emerging = emergingOf(read, items, period.start, { keywords: [f.name, ...(relevance ? [...relevance.topics, ...relevance.context] : [])], settings: this.signals(), hidden: (key) => isHidden(algorithm, key) });
    const content = buildReport({
      name: f.name,
      items: read,
      stories: storiesOf(read),
      before: items.filter((i) => inPeriod(dateOf(i), before)),
      topics: relevance?.topics ?? [],
      emerging,
      taste: tasteScorer(rated, follows, algorithm, now.getTime()),
      debates: debatesOf(read, relevance?.topics ?? [], emerging),
      silent: await this.silent(f.id, now),
    });
    if (isQuestion(f.name)) content.question = { before: previous ? ((JSON.parse(previous.content) as ReportContent).summary ?? null) : null };
    const waiting = await this.db.all<{ title: string; url: string | null; reasons: string }>("SELECT title, url, reasons FROM suggestions WHERE user_id = ? AND kind = 'feed' AND state = 'new' ORDER BY created_at DESC", [f.user_id]);
    for (const s of waiting) {
      const reason = (JSON.parse(s.reasons) as Reason[]).find((r) => r.followId === f.id);
      if (!reason) continue;
      content.discovery = { title: s.title, url: s.url, why: reason.why[0]! };
      break;
    }
    return { period, content };
  }

  /** The follow's sources that fail, or gave nothing new for SILENT_DAYS. */
  private async silent(followId: string, now: Date): Promise<ReportContent["silent"]> {
    const rows = await this.db.all<{ name: string | null; ref: string; last_error: string | null; last_checked_at: string | null; last_entry_at: string | null }>(
      "SELECT name, ref, last_error, last_checked_at, last_entry_at FROM follow_sources WHERE follow_id = ? ORDER BY rowid",
      [followId],
    );
    const since = new Date(now.getTime() - SILENT_DAYS * 86_400_000).toISOString();
    return rows.flatMap((s) => {
      const name = s.name ?? s.ref;
      if (s.last_error) return [{ name, why: "ne répond plus" }];
      if (!s.last_checked_at || (s.last_entry_at && s.last_entry_at >= since)) return [];
      return [{ name, why: s.last_entry_at ? `rien depuis le ${new Date(s.last_entry_at).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })}` : "n’a encore rien donné" }];
    });
  }
}

const inPeriod = (d: string, p: Period): boolean => d >= p.start && d < p.end;
