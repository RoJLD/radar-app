// The ideas proposed for the user's projects (core/ideas.ts), for their user only.
import type { SqlDb } from "@hub/web-kit/store";
import { touching, type Project } from "../core/actions.ts";
import { IDEA_DAYS, type Idea, type IdeaAnswer, type IdeaSource, type NewIdea } from "../core/ideas.ts";
import { ActionStore } from "./actions.ts";
import { Store } from "./store.ts";

const DAY = 86_400_000;

interface Row {
  id: string;
  project_id: string;
  item_id: string | null;
  title: string;
  test: string;
  article: string;
  url: string | null;
  created_at: string;
  answer: IdeaAnswer | null;
  answered_at: string | null;
}
const toIdea = (r: Row): Idea => ({ id: r.id, projectId: r.project_id, itemId: r.item_id, title: r.title, test: r.test, article: r.article, url: r.url, createdAt: r.created_at, answer: r.answer, answeredAt: r.answered_at });

export class IdeaStore {
  private readonly items: Store;
  private readonly actions: ActionStore;

  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {
    this.items = new Store(db, now, newId);
    this.actions = new ActionStore(db, now, newId);
  }

  /** Newest first. */
  async list(userId: string): Promise<Idea[]> {
    return (await this.db.all<Row>("SELECT * FROM ideas WHERE user_id = ? ORDER BY created_at DESC, rowid", [userId])).map(toIdea);
  }

  /** Taken, it becomes a task of its project; answered already, nothing changes. Null: no such idea waiting. */
  async answer(userId: string, id: string, answer: IdeaAnswer): Promise<Idea | null> {
    const { changes } = await this.db.run("UPDATE ideas SET answer = ?, answered_at = ? WHERE user_id = ? AND id = ? AND answer IS NULL", [answer, this.now().toISOString(), userId, id]);
    if (!changes) return null;
    const idea = toIdea((await this.db.first<Row>("SELECT * FROM ideas WHERE user_id = ? AND id = ?", [userId, id]))!);
    if (answer === "taken") {
      const note = [idea.test && `À tester : ${idea.test}`, `D’après : ${idea.article}`].filter(Boolean).join("\n");
      await this.actions.add(userId, { id: idea.itemId, url: idea.url }, { kind: "task", title: idea.title, note, day: null, time: null, projectId: idea.projectId });
    }
    return idea;
  }

  /** The projects that want ideas and whose week came, each with what was published for it; those without anything new wait. */
  async due(): Promise<{ userId: string; project: Project; items: IdeaSource[] }[]> {
    const now = this.now();
    const rows = await this.db.all<{ id: string; user_id: string }>("SELECT id, user_id FROM projects WHERE ideas = 1 AND (ideas_due IS NULL OR ideas_due <= ?)", [now.toISOString()]);
    const since = new Date(now.getTime() - IDEA_DAYS * DAY).toISOString();
    const out = [];
    for (const userId of new Set(rows.map((r) => r.user_id))) {
      const names = new Map((await this.items.listFollows(userId)).map((f) => [f.id, f.name]));
      const told = new Set((await this.list(userId)).map((i) => `${i.projectId} ${i.itemId}`));
      // What was found this week, or published this week: a new follow's older posts are not news.
      const fresh = (await this.items.listItemsWithSummary(userId)).filter((i) => i.createdAt >= since && (i.publishedAt ?? i.createdAt) >= since && i.feedback !== "not");
      for (const project of await this.actions.projects(userId)) {
        if (!rows.some((r) => r.id === project.id)) continue;
        const items = fresh.filter((i) => !told.has(`${project.id} ${i.id}`) && touching(i, [project]).length).map((i) => ({ id: i.id, title: i.title, summary: i.summary, url: i.url, by: names.get(i.followId) ?? "" }));
        if (items.length) out.push({ userId, project, items });
      }
    }
    return out;
  }

  /** Keeps what the AI proposed, and asks again in `days`. */
  async keep(userId: string, projectId: string, ideas: readonly NewIdea[], days = IDEA_DAYS): Promise<void> {
    const at = this.now();
    await this.db.batch([
      ...ideas.map((i) => ({ sql: "INSERT INTO ideas (id, user_id, project_id, item_id, title, test, article, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", params: [this.newId(), userId, projectId, i.itemId, i.title, i.test, i.article, i.url, at.toISOString()] })),
      { sql: "UPDATE projects SET ideas_due = ? WHERE user_id = ? AND id = ?", params: [new Date(at.getTime() + days * DAY).toISOString(), userId, projectId] },
    ]);
  }
}
