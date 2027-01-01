// What the user published themselves (core/creations.ts), for their user only.
import type { SqlDb } from "@hub/web-kit/store";
import type { Creation, CreationFields, CreationType } from "../core/creations.ts";
import type { Photo } from "../core/photo.ts";

interface Row {
  id: string;
  type: CreationType;
  title: string;
  body: string;
  url: string | null;
  theme: string;
  created_at: string;
  updated_at: string | null;
  width: number | null;
  height: number | null;
}
const toCreation = (r: Row): Creation => ({ id: r.id, type: r.type, title: r.title, body: r.body, url: r.url, theme: r.theme, photo: r.width && r.height ? { width: r.width, height: r.height } : null, createdAt: r.created_at, updatedAt: r.updated_at });

const READ = "SELECT c.*, p.width, p.height FROM creations c LEFT JOIN creation_photos p ON p.creation_id = c.id WHERE c.user_id = ? AND c.deleted_at IS NULL";
const KEEP = "INSERT INTO creation_photos (creation_id, data, width, height) VALUES (?, ?, ?, ?)";
const ANSWER = "INSERT INTO creation_answers (user_id, ref, answer, answered_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, ref) DO UPDATE SET answer = excluded.answer, answered_at = excluded.answered_at";
const DROP = "DELETE FROM creation_photos WHERE creation_id = ?";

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
    return (await this.db.all<Row>(`${READ} ORDER BY c.created_at DESC, c.rowid DESC`, [userId])).map(toCreation);
  }

  async get(userId: string, id: string): Promise<Creation | null> {
    const r = await this.db.first<Row>(`${READ} AND c.id = ?`, [userId, id]);
    return r ? toCreation(r) : null;
  }

  /** Its photo; null when it has none, or is not the user's. */
  async photo(userId: string, id: string): Promise<Photo | null> {
    return this.db.first<Photo>("SELECT p.data, p.width, p.height FROM creation_photos p JOIN creations c ON c.id = p.creation_id WHERE c.user_id = ? AND c.id = ?", [userId, id]);
  }

  /** `proposal`: the reference of the app's proposal it comes from, which is then answered. */
  async add(userId: string, f: CreationFields & { photo?: Photo }, proposal?: string): Promise<Creation> {
    const id = this.newId();
    await this.db.batch([
      { sql: "INSERT INTO creations (id, user_id, type, title, body, url, theme, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", params: [id, userId, f.type, f.title, f.body, f.url, f.theme, this.now().toISOString()] },
      ...(f.photo ? [{ sql: KEEP, params: [id, f.photo.data, f.photo.width, f.photo.height] }] : []),
      ...(proposal ? [{ sql: ANSWER, params: [userId, proposal, "published", this.now().toISOString()] }] : []),
    ]);
    return (await this.get(userId, id))!;
  }

  /** The apps whose journal the user lets propose something. */
  async allowedApps(userId: string): Promise<string[]> {
    return (await this.db.all<{ app: string }>("SELECT app FROM creation_apps WHERE user_id = ? ORDER BY app", [userId])).map((r) => r.app);
  }

  async allowApp(userId: string, app: string, allowed: boolean): Promise<void> {
    if (allowed) await this.db.run("INSERT INTO creation_apps (user_id, app, allowed_at) VALUES (?, ?, ?) ON CONFLICT (user_id, app) DO NOTHING", [userId, app, this.now().toISOString()]);
    else await this.db.run("DELETE FROM creation_apps WHERE user_id = ? AND app = ?", [userId, app]);
  }

  /** The proposals not to make again. */
  async answered(userId: string): Promise<Set<string>> {
    return new Set((await this.db.all<{ ref: string }>("SELECT ref FROM creation_answers WHERE user_id = ?", [userId])).map((r) => r.ref));
  }

  /** Dismissed, or proposed again; one that was published stays answered. */
  async dismiss(userId: string, ref: string, dismissed: boolean): Promise<void> {
    if (dismissed) await this.db.run("INSERT INTO creation_answers (user_id, ref, answer, answered_at) VALUES (?, ?, 'dismissed', ?) ON CONFLICT (user_id, ref) DO NOTHING", [userId, ref, this.now().toISOString()]);
    else await this.db.run("DELETE FROM creation_answers WHERE user_id = ? AND ref = ? AND answer = 'dismissed'", [userId, ref]);
  }

  /** Null when it is not the user's, or was taken back. Its photo stays unless another comes, or it is a photo no more. */
  async correct(userId: string, id: string, f: CreationFields & { photo?: Photo }): Promise<Creation | null> {
    if (!(await this.get(userId, id))) return null;
    await this.db.batch([
      { sql: "UPDATE creations SET type = ?, title = ?, body = ?, url = ?, theme = ?, updated_at = ? WHERE user_id = ? AND id = ? AND deleted_at IS NULL", params: [f.type, f.title, f.body, f.url, f.theme, this.now().toISOString(), userId, id] },
      ...(f.photo || f.type !== "photo" ? [{ sql: DROP, params: [id] }] : []),
      ...(f.photo ? [{ sql: KEEP, params: [id, f.photo.data, f.photo.width, f.photo.height] }] : []),
    ]);
    return this.get(userId, id);
  }

  /** Erases its content; its id and the date stay, so that a tool that read it removes it too. */
  async remove(userId: string, id: string): Promise<boolean> {
    if (!(await this.get(userId, id))) return false;
    await this.db.batch([
      { sql: DROP, params: [id] },
      { sql: "UPDATE creations SET title = '', body = '', url = NULL, theme = '', updated_at = NULL, deleted_at = ? WHERE user_id = ? AND id = ?", params: [this.now().toISOString(), userId, id] },
    ]);
    return true;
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
