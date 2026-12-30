// The user's projects and the actions they prepare (core/actions.ts), each read and write for its user only.
import type { SqlDb } from "@hub/web-kit/store";
import { byDay, type Action, type ActionFields, type Project } from "../core/actions.ts";
import { InputError } from "../core/model.ts";

/** The finished ones shown, newest first. */
const DONE_SHOWN = 20;

interface ProjectRow {
  id: string;
  name: string;
  words: string;
  about: string;
  ideas: number;
}
interface ActionRow {
  id: string;
  item_id: string | null;
  project_id: string | null;
  kind: Action["kind"];
  title: string;
  note: string;
  url: string | null;
  day: string | null;
  time: string | null;
  created_at: string;
  done_at: string | null;
}

const toProject = (r: ProjectRow, follows: string[]): Project => ({ id: r.id, name: r.name, words: JSON.parse(r.words) as string[], follows, about: r.about, ideas: r.ideas === 1 });
const toAction = (r: ActionRow): Action => ({ id: r.id, itemId: r.item_id, projectId: r.project_id, kind: r.kind, title: r.title, note: r.note, url: r.url, day: r.day, time: r.time, createdAt: r.created_at, doneAt: r.done_at });

export class ActionStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async projects(userId: string): Promise<Project[]> {
    const links = await this.db.all<{ project_id: string; follow_id: string }>("SELECT pf.project_id, pf.follow_id FROM project_follows pf JOIN projects p ON p.id = pf.project_id WHERE p.user_id = ?", [userId]);
    return (await this.db.all<ProjectRow>("SELECT * FROM projects WHERE user_id = ? ORDER BY name COLLATE NOCASE", [userId])).map((r) => toProject(r, links.filter((l) => l.project_id === r.id).map((l) => l.follow_id)));
  }

  /** A project added, or changed when the user has one of that name: its words, and what else is given. */
  async saveProject(userId: string, p: Omit<Project, "id">): Promise<Project> {
    await this.db.run(
      "INSERT INTO projects (id, user_id, name, words, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, name) DO UPDATE SET words = excluded.words",
      [this.newId(), userId, p.name, JSON.stringify(p.words), this.now().toISOString()],
    );
    const { id } = (await this.db.first<{ id: string }>("SELECT id FROM projects WHERE user_id = ? AND name = ?", [userId, p.name]))!;
    await this.db.batch([
      ...(p.about !== undefined ? [{ sql: "UPDATE projects SET about = ? WHERE id = ?", params: [p.about, id] }] : []),
      ...(p.ideas !== undefined ? [{ sql: "UPDATE projects SET ideas = ? WHERE id = ?", params: [p.ideas ? 1 : 0, id] }] : []),
      ...(p.follows
        ? [
            { sql: "DELETE FROM project_follows WHERE project_id = ?", params: [id] },
            // Another user's follow, or one removed meanwhile, is passed over.
            ...p.follows.map((f) => ({ sql: "INSERT INTO project_follows (project_id, follow_id) SELECT ?, id FROM follows WHERE user_id = ? AND id = ?", params: [id, userId, f] })),
          ]
        : []),
    ]);
    return (await this.projects(userId)).find((x) => x.id === id)!;
  }

  async deleteProject(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM projects WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }

  /** The actions to do, by day, then the last ones done (`all`: every one). */
  async list(userId: string, { all = false }: { all?: boolean } = {}): Promise<Action[]> {
    const rows = (await this.db.all<ActionRow>("SELECT * FROM actions WHERE user_id = ? ORDER BY done_at DESC", [userId])).map(toAction);
    const done = rows.filter((a) => a.doneAt);
    return [...rows.filter((a) => !a.doneAt).sort(byDay), ...(all ? done : done.slice(0, DONE_SHOWN))];
  }

  async get(userId: string, id: string): Promise<Action | null> {
    const r = await this.db.first<ActionRow>("SELECT * FROM actions WHERE user_id = ? AND id = ?", [userId, id]);
    return r && toAction(r);
  }

  private async checkProject(userId: string, id: string | null): Promise<void> {
    if (id && !(await this.db.first("SELECT id FROM projects WHERE user_id = ? AND id = ?", [userId, id]))) throw new InputError("projectId", "no such project");
  }

  async add(userId: string, item: { id: string | null; url: string | null }, a: ActionFields): Promise<Action> {
    await this.checkProject(userId, a.projectId);
    const id = this.newId();
    await this.db.run("INSERT INTO actions (id, user_id, item_id, project_id, kind, title, note, url, day, time, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
      id, userId, item.id, a.projectId, a.kind, a.title, a.note, item.url, a.day, a.time, this.now().toISOString(),
    ]);
    return (await this.get(userId, id))!;
  }

  async edit(userId: string, id: string, a: ActionFields): Promise<Action | null> {
    await this.checkProject(userId, a.projectId);
    await this.db.run("UPDATE actions SET project_id = ?, kind = ?, title = ?, note = ?, day = ?, time = ? WHERE user_id = ? AND id = ?", [a.projectId, a.kind, a.title, a.note, a.day, a.time, userId, id]);
    return this.get(userId, id);
  }

  async setDone(userId: string, id: string, done: boolean): Promise<Action | null> {
    await this.db.run("UPDATE actions SET done_at = ? WHERE user_id = ? AND id = ?", [done ? this.now().toISOString() : null, userId, id]);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM actions WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }
}
