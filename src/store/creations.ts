// What the user published themselves (core/creations.ts), for their user only.
import type { SqlDb } from "@hub/web-kit/store";
import type { Creation, CreationFields, CreationType } from "../core/creations.ts";

interface Row {
  id: string;
  type: CreationType;
  title: string;
  body: string;
  url: string | null;
  theme: string;
  created_at: string;
  updated_at: string | null;
}
const toCreation = (r: Row): Creation => ({ id: r.id, type: r.type, title: r.title, body: r.body, url: r.url, theme: r.theme, createdAt: r.created_at, updatedAt: r.updated_at });

/** The name the server gives the one user of a Radar without accounts, who never chose it. */
const UNNAMED = ["Local user", "Local"];

export class CreationStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** Newest first. */
  async list(userId: string): Promise<Creation[]> {
    return (await this.db.all<Row>("SELECT * FROM creations WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC", [userId])).map(toCreation);
  }

  async get(userId: string, id: string): Promise<Creation | null> {
    const r = await this.db.first<Row>("SELECT * FROM creations WHERE user_id = ? AND id = ? AND deleted_at IS NULL", [userId, id]);
    return r ? toCreation(r) : null;
  }

  async add(userId: string, f: CreationFields): Promise<Creation> {
    const id = this.newId();
    await this.db.run("INSERT INTO creations (id, user_id, type, title, body, url, theme, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, userId, f.type, f.title, f.body, f.url, f.theme, this.now().toISOString()]);
    return (await this.get(userId, id))!;
  }

  /** Null when it is not the user's, or was taken back. */
  async correct(userId: string, id: string, f: CreationFields): Promise<Creation | null> {
    await this.db.run("UPDATE creations SET type = ?, title = ?, body = ?, url = ?, theme = ?, updated_at = ? WHERE user_id = ? AND id = ? AND deleted_at IS NULL", [f.type, f.title, f.body, f.url, f.theme, this.now().toISOString(), userId, id]);
    return this.get(userId, id);
  }

  /** Erases its content; its id and the date stay, so that a tool that read it removes it too. */
  async remove(userId: string, id: string): Promise<boolean> {
    const { changes } = await this.db.run("UPDATE creations SET title = '', body = '', url = NULL, theme = '', updated_at = NULL, deleted_at = ? WHERE user_id = ? AND id = ? AND deleted_at IS NULL", [this.now().toISOString(), userId, id]);
    return changes > 0;
  }

  async removed(userId: string): Promise<{ id: string; deleted_at: string }[]> {
    return this.db.all<{ id: string; deleted_at: string }>("SELECT id, deleted_at FROM creations WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, rowid DESC", [userId]);
  }

  /** The name they are signed with. */
  async author(userId: string): Promise<string> {
    const name = (await this.db.first<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", [userId]))?.display_name.trim();
    return name && !UNNAMED.includes(name) ? name.slice(0, 120) : "Moi";
  }
}
