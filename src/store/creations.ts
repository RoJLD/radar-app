// What the user published themselves (core/creations.ts), for their user only.
import type { SqlDb } from "@hub/web-kit/store";
import type { Creation, CreationType, SentCreation } from "../core/creations.ts";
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
}
type Size = { width: number; height: number };
const toCreation = (r: Row, photos: Size[]): Creation => ({ id: r.id, type: r.type, title: r.title, body: r.body, url: r.url, theme: r.theme, photo: photos[0] ?? null, photos, createdAt: r.created_at, updatedAt: r.updated_at });

const READ = "SELECT c.* FROM creations c WHERE c.user_id = ? AND c.deleted_at IS NULL";
const PUBLISHED = `${READ} AND c.draft = 0`;
const KEEP = "INSERT INTO creation_photos (creation_id, position, data, width, height) VALUES (?, ?, ?, ?, ?)";
const ANSWER = "INSERT INTO creation_answers (user_id, ref, answer, answered_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, ref) DO UPDATE SET answer = excluded.answer, answered_at = excluded.answered_at";
const DROP = "DELETE FROM creation_photos WHERE creation_id = ?";

/** Each photo at its place; a number names one of `kept`. */
const keep = (id: string, photos: (Photo | number)[], kept: Photo[] = []) =>
  photos.flatMap((p, place) => {
    const photo = typeof p === "number" ? kept[p] : p;
    return photo ? [{ sql: KEEP, params: [id, place, photo.data, photo.width, photo.height] }] : [];
  });

/** The name the server gives the one user of a Radar without accounts, who never chose it. */
const UNNAMED = ["Local user", "Local"];

export class CreationStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  private async read(sql: string, params: string[]): Promise<Creation[]> {
    const rows = await this.db.all<Row>(sql, params);
    const [userId, id] = params;
    const sizes = new Map<string, Size[]>();
    for (const { creation_id, ...size } of rows.length ? await this.db.all<Size & { creation_id: string }>(`SELECT p.creation_id, p.width, p.height FROM creation_photos p JOIN creations c ON c.id = p.creation_id WHERE c.user_id = ?${id ? " AND c.id = ?" : ""} ORDER BY p.creation_id, p.position`, id ? [userId!, id] : [userId!]) : [])
      sizes.set(creation_id, [...(sizes.get(creation_id) ?? []), size]);
    return rows.map((r) => toCreation(r, sizes.get(r.id) ?? []));
  }

  /** What is published, newest first. */
  async list(userId: string): Promise<Creation[]> {
    return this.read(`${PUBLISHED} ORDER BY c.created_at DESC, c.rowid DESC`, [userId]);
  }

  /** What is not finished, the last one written first. */
  async drafts(userId: string): Promise<Creation[]> {
    return this.read(`${READ} AND c.draft = 1 ORDER BY COALESCE(c.updated_at, c.created_at) DESC, c.rowid DESC`, [userId]);
  }

  async isDraft(userId: string, id: string): Promise<boolean> {
    return Boolean(await this.db.first("SELECT 1 FROM creations WHERE user_id = ? AND id = ? AND draft = 1", [userId, id]));
  }

  /** Published or a draft. */
  async get(userId: string, id: string): Promise<Creation | null> {
    return (await this.read(`${READ} AND c.id = ?`, [userId, id]))[0] ?? null;
  }

  /** Its photo at a place, 0 the first; null when it has none, or is not the user's. A draft's only when asked: a reader elsewhere never gets it. */
  async photo(userId: string, id: string, { drafts = false, place = 0 } = {}): Promise<Photo | null> {
    return this.db.first<Photo>(`SELECT p.data, p.width, p.height FROM creation_photos p JOIN creations c ON c.id = p.creation_id WHERE c.user_id = ? AND c.id = ? AND p.position = ?${drafts ? "" : " AND c.draft = 0"}`, [userId, id, place]);
  }

  /** All of them, a draft's too: for the user's own copy of their data. */
  async photos(userId: string, id: string): Promise<Photo[]> {
    return this.db.all<Photo>("SELECT p.data, p.width, p.height FROM creation_photos p JOIN creations c ON c.id = p.creation_id WHERE c.user_id = ? AND c.id = ? ORDER BY p.position", [userId, id]);
  }

  /** `proposal`: the reference of the app's proposal it comes from, which is then answered, by a draft too. */
  async add(userId: string, f: SentCreation, proposal?: string, draft = false): Promise<Creation> {
    const id = this.newId();
    await this.db.batch([
      { sql: "INSERT INTO creations (id, user_id, type, title, body, url, theme, draft, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", params: [id, userId, f.type, f.title, f.body, f.url, f.theme, draft ? 1 : 0, this.now().toISOString()] },
      ...keep(id, f.photos ?? []),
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

  /** Null when it is not the user's, or was taken back. Its photos stay unless others are said, or it is a photo no more.
   *  `publish`: a draft is published, and dated now. */
  async correct(userId: string, id: string, f: SentCreation, publish = false): Promise<Creation | null> {
    if (!(await this.get(userId, id))) return null;
    const kept = f.photos?.some((p) => typeof p === "number") ? await this.photos(userId, id) : [];
    await this.db.batch([
      ...(publish ? [{ sql: "UPDATE creations SET draft = 0, created_at = ? WHERE user_id = ? AND id = ? AND draft = 1", params: [this.now().toISOString(), userId, id] }] : []),
      { sql: "UPDATE creations SET type = ?, title = ?, body = ?, url = ?, theme = ?, updated_at = ? WHERE user_id = ? AND id = ? AND deleted_at IS NULL", params: [f.type, f.title, f.body, f.url, f.theme, publish ? null : this.now().toISOString(), userId, id] },
      ...(f.photos || f.type !== "photo" ? [{ sql: DROP, params: [id] }] : []),
      ...keep(id, f.photos ?? [], kept),
    ]);
    return this.get(userId, id);
  }

  /** Erases its content; its id and the date stay, so that a tool that read it removes it too. A draft, which none read, goes whole. */
  async remove(userId: string, id: string): Promise<boolean> {
    if (!(await this.get(userId, id))) return false;
    if (await this.isDraft(userId, id)) {
      await this.db.run("DELETE FROM creations WHERE user_id = ? AND id = ? AND draft = 1", [userId, id]);
      return true;
    }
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
