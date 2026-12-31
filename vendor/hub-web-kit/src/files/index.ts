// The files of an app's records (ADR-2026-12-25-kit-files): scans, plans, sounds, photos. A record keeps a file's
// id, never where it is: this table knows it, so the place is a setting, changed without touching a record.
//
//   migrations/0003_files.sql                    FILES_MIGRATION, copied
//   routes.route("/", filesRoutes({ db, places: { app: folderPlace(join(REPO, "data", "files")) }, mayChoose: hubRequestAllowed }));
//
// POST   /api/files             the bytes as the body, content-type, x-file-name (encodeURIComponent): { id, name, type, bytes }
// GET    /api/files/<id>        the file, a part of it when asked (a sound, a video); ?download to save it
// POST   /api/files/<id>/remove and /restore: a removed file waits 30 days before it is erased
// GET    /api/files             the setting: the places, whether each is ready, how much each holds, what was chosen
// POST   /api/files/choice      { files: "<place>", images: "<place>" | null }: where the next ones go
// POST   /api/files/move        moves some of the files that are not where the choice says; { moved, left, failed }
// No Node import: the places are given (./node.ts has the folder's).

import { Hono, type Context } from "hono";
import { pushWriteAllowed as writeAllowed } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";

/** The files' two tables: the app's migration. */
export const FILES_MIGRATION = `-- The files of the app's records (ADR-2026-12-25-kit-files): what each is, and where it is kept. owner: as in
-- records. ref: the file's name in its place. own: 0 when the place already had it before the app gave it, so the app never
-- erases it there. removed_at: erased 30 days later.
CREATE TABLE IF NOT EXISTS files (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  place TEXT NOT NULL,
  ref TEXT NOT NULL,
  own INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT,
  PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS files_ref ON files (place, ref);
CREATE INDEX IF NOT EXISTS files_removed ON files (removed_at) WHERE removed_at IS NOT NULL;
-- Where the next ones go: kind is « files » or « images ». No row: the app's first place.
CREATE TABLE IF NOT EXISTS files_choice (
  kind TEXT PRIMARY KEY,
  place TEXT NOT NULL
);
`;

export const FILES_PATH = "/api/files";
/** The largest file, in bytes: what the kit's server takes in one request. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
/** How long a removed file can come back. */
export const REMOVED_DAYS = 30;
/** How many files one call moves: the page calls again and shows how far it is. */
const MOVED_AT_ONCE = 10;

/** A file as a place takes it. */
export interface FileToKeep {
  id: string;
  name: string;
  type: string;
  createdAt: string;
}

/** Where files are kept: a folder, a service. Its files are named by itself (`ref`), and never change once kept. */
export interface FilePlace {
  /** Its name in the setting, in the person's words. */
  label: string;
  /** Whether it can be used now: null, or why not, in the person's words. Always ready when left out. */
  notReady?(): string | null | Promise<string | null>;
  /** Whether it takes this kind of file: everything when left out. */
  takes?(type: string): boolean;
  /** Keeps the bytes. `own` false: the place had this very file already, from someone else. */
  put(bytes: Uint8Array<ArrayBuffer>, file: FileToKeep): Promise<{ ref: string; own?: boolean }>;
  /** The bytes, or null when they are gone. */
  get(ref: string): Promise<Uint8Array<ArrayBuffer> | null>;
  remove(ref: string): Promise<void>;
}

export interface FilesOptions {
  db: SqlDb;
  /** The places, by a name that never changes (it is kept with each file). The first one is the app's own, always ready. */
  places: Record<string, FilePlace>;
  /** What is chosen as long as nobody chose in this app: the hub's general choice. The app's own place when left out. */
  defaults?: () => Partial<FilesChoice> | null | Promise<Partial<FilesChoice> | null>;
  /** The hub's general setting on this PC (./node.ts's commonFiles): the common folder, and the choice other apps follow. */
  general?: {
    folder(): string | null;
    setFolder(folder: string): Promise<string | null>;
    setDefaults(choice: FilesChoice | null): void;
  };
  /** Immich's link (./immich.ts's immichPlace), for the setting: its address is shown, its key never. */
  immich?: { address(): string | null; link(url: string, key: string): Promise<string | null>; unlink(): void };
  /** Whose files this request reads and writes, as in recordsRoutes: "local" by default; null answers 401. */
  ownerOf?: (request: Request) => string | null | Promise<string | null>;
  /**
   * Who may see and change the setting's addresses, and where the files go: hub/node's hubRequestAllowed (this PC's own
   * page), or the app's rule for its owner. Nobody when left out: an app without a sign-in may be opened to other machines.
   */
  mayChoose?: (request: Request, write: boolean) => boolean | Promise<boolean>;
  maxBytes?: number;
  path?: string;
  now?: () => Date;
  newId?: () => string;
}

/** Where the next files go. `images` null: as the others. */
export interface FilesChoice {
  files: string;
  images: string | null;
}

interface Row {
  owner: string;
  id: string;
  place: string;
  ref: string;
  own: number;
  name: string;
  type: string;
  bytes: number;
  created_at: string;
  removed_at: string | null;
}

/** What a browser shows without running anything of it; the others are only saved. An SVG or a page could act as the app. */
const SHOWN = /^(image\/(png|jpeg|gif|webp|avif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf|text\/plain)$/;
const TYPE = /^[a-z]+\/[a-z0-9][a-z0-9.+-]{0,100}$/;

/** A file's name as it is kept: its last part, without what no disk or header takes. */
export function fileName(given: string): string {
  // eslint-disable-next-line no-control-regex
  const name = (given.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f<>:"|?*]/g, " ").replace(/[\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  if (name.length <= 150) return name || "fichier";
  const end = /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? "";
  return name.slice(0, 150 - end.length) + end;
}

/** The part a `Range` header asks: null for the whole, "none" when it is outside the file. Several parts: the whole. */
export function partOf(range: string | null | undefined, size: number): { from: number; to: number } | "none" | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < Number(m[1])) return null;
  return from >= size || (!m[1] && Number(m[2]) === 0) ? "none" : { from, to };
}

class Refused extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 413, why: string) {
    super(why);
    this.status = status;
  }
}

export function filesRoutes(options: FilesOptions) {
  const { db, places, defaults, path = FILES_PATH, maxBytes = MAX_FILE_BYTES, now = () => new Date(), newId = () => crypto.randomUUID() } = options;
  const ownerOf = options.ownerOf ?? (() => "local");
  const mayChoose = options.mayChoose ?? (() => false);
  const names = Object.keys(places);
  const home = names[0];
  if (!home) throw new Error("filesRoutes: at least one place");
  const placeOf = (name: string): FilePlace | undefined => (Object.hasOwn(places, name) ? places[name] : undefined);

  const app = new Hono();
  type Handler = (c: Context, owner: string) => Promise<Response>;
  const route = (work: Handler) => async (c: Context) => {
    try {
      if (!["GET", "HEAD"].includes(c.req.method) && !writeAllowed(c.req.raw) && c.req.path !== path) throw new Refused(403, "a JSON body from this app's own page");
      const owner = await ownerOf(c.req.raw);
      if (!owner) throw new Refused(401, "nobody is signed in");
      return await work(c, owner);
    } catch (e) {
      if (e instanceof Refused) return c.json({ why: e.message }, e.status);
      throw e;
    }
  };

  /** What was chosen, then the hub's general choice, then the app's own place; never a place this app does not have. */
  async function choice(): Promise<FilesChoice & { by: "app" | "hub" | "none" }> {
    const rows = await db.all<{ kind: string; place: string }>("SELECT kind, place FROM files_choice");
    const read = (c: Partial<FilesChoice>, by: "app" | "hub" | "none") => ({
      files: c.files && placeOf(c.files) ? c.files : home!,
      images: c.images && placeOf(c.images) ? c.images : null,
      by,
    });
    if (rows.length) return read(Object.fromEntries(rows.map((r) => [r.kind, r.place])), "app");
    const general = defaults ? await defaults() : null;
    return general ? read(general, "hub") : read({}, "none");
  }
  /** Where a file of this kind goes. */
  function chosenFor(type: string, c: FilesChoice): string {
    const wanted = type.startsWith("image/") && c.images ? c.images : c.files;
    return placeOf(wanted)?.takes?.(type) === false ? home! : wanted;
  }
  const notReady = async (name: string) => {
    try {
      return (await placeOf(name)?.notReady?.()) ?? null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  /** Erases a file from its place, unless another row still names it, or it was there before the app. */
  async function erase(row: Pick<Row, "place" | "ref" | "own">) {
    if (!row.own) return;
    if (await db.first("SELECT 1 FROM files WHERE place = ? AND ref = ? LIMIT 1", [row.place, row.ref])) return;
    await placeOf(row.place)?.remove(row.ref);
  }
  /** What was removed long enough ago goes for good. A place that does not answer keeps its rows for the next time. */
  async function sweep() {
    const cut = new Date(now().getTime() - REMOVED_DAYS * 86400_000).toISOString();
    for (const row of await db.all<Row>("SELECT * FROM files WHERE removed_at < ? LIMIT 50", [cut])) {
      if (!placeOf(row.place) || (await notReady(row.place))) continue;
      const gone = await db.run("DELETE FROM files WHERE owner = ? AND id = ? AND removed_at < ?", [row.owner, row.id, cut]);
      if (gone.changes) await erase(row).catch(() => undefined);
    }
  }
  const find = async (owner: string, id: string) => {
    const row = await db.first<Row>("SELECT * FROM files WHERE owner = ? AND id = ?", [owner, id]);
    if (!row) throw new Refused(404, "Ce fichier n'existe pas ou n'existe plus.");
    return row;
  };

  app.post(path, route(async (c, owner) => {
    // Not JSON, so it is not the other routes' guard: a header no form nor another site's page can send without asking.
    const given = c.req.header("x-file-name");
    if (given === undefined) throw new Refused(403, "x-file-name is missing");
    const site = c.req.header("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new Refused(403, "foreign origin");
    let name: string;
    try {
      name = fileName(decodeURIComponent(given));
    } catch {
      throw new Refused(400, "x-file-name is not encoded");
    }
    if (Number(c.req.header("content-length") ?? 0) > maxBytes) throw new Refused(413, tooLarge(maxBytes));
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > maxBytes) throw new Refused(413, tooLarge(maxBytes));
    if (!bytes.length) throw new Refused(400, "Ce fichier est vide.");
    const said = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const type = TYPE.test(said) ? said : "application/octet-stream";
    const place = chosenFor(type, await choice());
    const off = await notReady(place);
    // Never somewhere else in silence: the person chose this place.
    if (off) throw new Refused(409, `${placeOf(place)!.label} : ${off}`);
    const file = { id: newId(), name, type, createdAt: now().toISOString() };
    const kept = await placeOf(place)!.put(bytes, file);
    await db.run("INSERT INTO files (owner, id, place, ref, own, name, type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [owner, file.id, place, kept.ref, kept.own === false ? 0 : 1, name, type, bytes.length, file.createdAt]);
    await sweep();
    return c.json({ id: file.id, name, type, bytes: bytes.length });
  }));

  app.get(path, route(async (c, owner) => {
    const held = await db.all<{ place: string; files: number; bytes: number }>("SELECT place, COUNT(*) AS files, SUM(bytes) AS bytes FROM files WHERE owner = ? AND removed_at IS NULL GROUP BY place", [owner]);
    const chosen = await choice();
    const may = await mayChoose(c.req.raw, false);
    const rows = await db.all<Pick<Row, "place" | "type">>("SELECT place, type FROM files WHERE owner = ? AND removed_at IS NULL", [owner]);
    return c.json({
      places: await Promise.all(names.map(async (name) => {
        const h = held.find((x) => x.place === name);
        return { name, label: places[name]!.label, notReady: await notReady(name), images: placeOf(name)!.takes?.("image/jpeg") !== false, others: placeOf(name)!.takes?.("application/pdf") !== false, files: h?.files ?? 0, bytes: h?.bytes ?? 0 };
      })),
      choice: chosen,
      elsewhere: rows.filter((r) => r.place !== chosenFor(r.type, chosen)).length,
      mayChoose: may,
      // The addresses are for who may change them. null: no such setting here; "" : no folder named yet.
      immich: may && options.immich ? (options.immich.address() ?? "") : null,
      folder: may && options.general ? (options.general.folder() ?? "") : null,
      maxBytes,
    });
  }));

  app.post(`${path}/folder`, route(async (c) => {
    if (!options.general || !(await mayChoose(c.req.raw, true))) throw new Refused(403, "Ce réglage est à la personne qui gère l'app.");
    const folder = ((await c.req.json().catch(() => null)) as { folder?: unknown } | null)?.folder;
    const why = await options.general.setFolder(typeof folder === "string" ? folder.trim() : "");
    if (why) throw new Refused(400, why);
    return c.json({ folder: options.general.folder() });
  }));

  app.post(`${path}/immich`, route(async (c) => {
    if (!options.immich || !(await mayChoose(c.req.raw, true))) throw new Refused(403, "Ce réglage est à la personne qui gère l'app.");
    const body = (await c.req.json().catch(() => null)) as { url?: unknown; key?: unknown; unlink?: unknown } | null;
    if (body?.unlink === true) {
      // Its files would no longer be read: they are moved first.
      const held = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM files WHERE place IN (SELECT value FROM json_each(?))", [JSON.stringify(names.filter((n) => places[n]!.label === "Immich"))]);
      if (held?.n) throw new Refused(409, `${held.n} fichier(s) de cette app sont dans Immich : déplacez-les d'abord.`);
      options.immich.unlink();
    } else {
      const why = await options.immich.link(typeof body?.url === "string" ? body.url : "", typeof body?.key === "string" ? body.key : "");
      if (why) throw new Refused(400, why);
    }
    return c.json({ immich: options.immich.address() ?? "" });
  }));

  app.post(`${path}/choice`, route(async (c) => {
    if (!(await mayChoose(c.req.raw, true))) throw new Refused(403, "Ce réglage est à la personne qui gère l'app.");
    const body = (await c.req.json().catch(() => null)) as { files?: unknown; images?: unknown; reset?: unknown; everywhere?: unknown } | null;
    if (body?.reset === true) {
      await db.run("DELETE FROM files_choice");
      return c.json({ choice: await choice() });
    }
    const files = body?.files, images = body?.images ?? null;
    if (typeof files !== "string" || !placeOf(files) || (images !== null && (typeof images !== "string" || !placeOf(images)))) throw new Refused(400, "no such place");
    if (placeOf(files)!.takes?.("application/pdf") === false) throw new Refused(400, `${placeOf(files)!.label} ne prend que des images.`);
    for (const name of new Set(images ? [files, images as string] : [files])) {
      const off = await notReady(name);
      if (off) throw new Refused(409, `${placeOf(name)!.label} : ${off}`);
    }
    const put = "INSERT INTO files_choice (kind, place) VALUES (?, ?)";
    await db.batch([{ sql: "DELETE FROM files_choice" }, { sql: put, params: ["files", files] }, ...(images ? [{ sql: put, params: ["images", images as string] }] : [])]);
    // The choice of the apps of this PC that have none of their own.
    if (body?.everywhere === true) options.general?.setDefaults({ files, images: images as string | null });
    return c.json({ choice: await choice() });
  }));

  app.post(`${path}/move`, route(async (c, owner) => {
    const chosen = await choice();
    const skip = new Set((((await c.req.json().catch(() => null)) as { skip?: unknown } | null)?.skip as string[] | undefined) ?? []);
    const wrong = (await db.all<Row>("SELECT * FROM files WHERE owner = ? AND removed_at IS NULL ORDER BY created_at, id", [owner])).filter((r) => r.place !== chosenFor(r.type, chosen));
    const todo = wrong.filter((r) => !skip.has(r.id));
    let moved = 0;
    const failed: { id: string; name: string; why: string }[] = [];
    for (const row of todo.slice(0, MOVED_AT_ONCE)) {
      const to = chosenFor(row.type, chosen);
      try {
        const off = (await notReady(row.place)) ?? (await notReady(to));
        if (off) throw new Error(off);
        const bytes = await placeOf(row.place)?.get(row.ref);
        if (!bytes || bytes.length !== row.bytes) throw new Error("il n'est plus là où il était rangé");
        const kept = await placeOf(to)!.put(bytes, { id: row.id, name: row.name, type: row.type, createdAt: row.created_at });
        // Read back before the first copy goes.
        if ((await placeOf(to)!.get(kept.ref))?.length !== row.bytes) throw new Error("la copie ne se relit pas");
        const done = await db.run("UPDATE files SET place = ?, ref = ?, own = ? WHERE owner = ? AND id = ? AND place = ? AND ref = ?", [to, kept.ref, kept.own === false ? 0 : 1, owner, row.id, row.place, row.ref]);
        if (done.changes) await erase(row).catch(() => undefined);
        moved += 1;
      } catch (e) {
        failed.push({ id: row.id, name: row.name, why: e instanceof Error ? e.message : String(e) });
      }
    }
    return c.json({ moved, failed, left: todo.length - moved - failed.length });
  }));

  app.post(`${path}/:id/remove`, route(async (c, owner) => {
    const row = await find(owner, c.req.param("id")!);
    await db.run("UPDATE files SET removed_at = COALESCE(removed_at, ?) WHERE owner = ? AND id = ?", [now().toISOString(), owner, row.id]);
    await sweep();
    return c.json({ status: "removed" });
  }));
  app.post(`${path}/:id/restore`, route(async (c, owner) => {
    const row = await find(owner, c.req.param("id")!);
    await db.run("UPDATE files SET removed_at = NULL WHERE owner = ? AND id = ?", [owner, row.id]);
    return c.json({ id: row.id, name: row.name, type: row.type, bytes: row.bytes });
  }));

  app.get(`${path}/:id`, route(async (c, owner) => {
    const row = await find(owner, c.req.param("id")!);
    if (row.removed_at) throw new Refused(404, "Ce fichier a été supprimé.");
    const headers = new Headers({
      "content-type": SHOWN.test(row.type) ? (row.type === "text/plain" ? "text/plain; charset=utf-8" : row.type) : "application/octet-stream",
      "content-disposition": `${SHOWN.test(row.type) && c.req.query("download") === undefined ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'self'",
      "cross-origin-resource-policy": "same-origin",
      // A file never changes under its id; this person's browser alone keeps it.
      "cache-control": "private, max-age=31536000, immutable",
      "accept-ranges": "bytes",
      etag: `"${row.id}"`,
    });
    if (c.req.header("if-none-match") === `"${row.id}"`) return new Response(null, { status: 304, headers });
    const off = await notReady(row.place);
    const bytes = off || !placeOf(row.place) ? null : await placeOf(row.place)!.get(row.ref);
    if (!bytes) throw new Refused(404, off ? `${placeOf(row.place)!.label} : ${off}` : "Ce fichier n'est plus là où il était rangé.");
    const part = partOf(c.req.header("range"), bytes.length);
    if (part === "none") {
      headers.set("content-range", `bytes */${bytes.length}`);
      return new Response(null, { status: 416, headers });
    }
    if (part) headers.set("content-range", `bytes ${part.from}-${part.to}/${bytes.length}`);
    const body = part ? bytes.subarray(part.from, part.to + 1) : bytes;
    headers.set("content-length", String(body.length));
    return new Response(body, { status: part ? 206 : 200, headers });
  }));

  return app;
}

const tooLarge = (max: number) => `Ce fichier dépasse ${Math.floor(max / 1024 / 1024)} Mo.`;
