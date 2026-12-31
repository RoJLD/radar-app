// The records' server side (ADR-2026-12-25-kit-page-base): what the page's records (client/records.js) read and
// write when the page is an app of the hub. One table for the app's lists, each record its JSON, and the routes, over
// SqlDb: SQLite on this PC, D1 on Workers.
//
//   migrations/0002_records.sql                  RECORDS_MIGRATION, copied
//   routes.route("/", recordsRoutes({ db, lists: ["trips", "bags"] }));
//
// GET /api/records answers { lists: { trips: [record, ...], ... } }. POST /api/records takes the kit's outbox's batch,
// { events: [{ id, list, record, doc, fields? }] } (doc null removes), and answers { results: [{ id, status, why?, doc? }] }:
// applied, duplicate (an event sent again after an answer lost on the way), or refused, which no retry would change.
// `fields`: those the page changed. The others stay as the server has them, changed by another device or not, and `doc` in
// the result is then the record as it was stored, when it is not the one sent. Without `fields`, the record is put whole.
// POST /api/records/replace takes { lists: { trips: [record, ...] } } and puts each list it names in the place of the one
// that was there, all or none: a copy brought back, an example loaded. { ok, records }, or 400 and why, nothing changed.
// An app whose questions need SQL (sums, joins, thousands of rows) keeps its own tables: this is for the lists a page
// shows whole.
// No Node import (Workers).

import { Hono } from "hono";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { MAX_RECORD_BYTES, isListName, isRecordId, same, withFields } from "../client/records.js";
import { pushWriteAllowed as writeAllowed } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";

/** The records' two tables: the app's migration. */
export const RECORDS_MIGRATION = `-- The app's records (ADR-2026-12-25-kit-page-base): one row per record of each list, its JSON whole. owner: whose
-- lists they are (a person, a space), "local" for an app of one person on this PC.
CREATE TABLE IF NOT EXISTS records (
  owner TEXT NOT NULL,
  list TEXT NOT NULL,
  id TEXT NOT NULL,
  doc TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, list, id)
);
-- The outbox's events already applied: one sent again is not applied twice. Kept 90 days.
CREATE TABLE IF NOT EXISTS record_events (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS record_events_at ON record_events (at);
`;

export const RECORDS_PATH = "/api/records";
/** How long an applied event is remembered: a device offline longer than this may write a record a second time. */
const REMEMBERED_MS = 90 * 24 * 3600 * 1000;

export type RecordJson = { id: string } & Record<string, unknown>;

export interface RecordsOptions {
  db: SqlDb;
  /** The lists the page may read and write; any other is refused. */
  lists: readonly string[];
  /**
   * Whose lists this request may read and write: a person's id, a space's; null for nobody (401). "local" by default,
   * for an app of one person on 127.0.0.1: an app with a sign-in must give it.
   */
  ownerOf?: (request: Request) => string | null | Promise<string | null>;
  /** The app's own rule on a record: why it is refused, in the person's words, or null. `doc` is null for a removal. */
  check?: (list: string, id: string, doc: RecordJson | null) => string | null;
  path?: string;
  now?: () => Date;
}

interface Result {
  id: string;
  status: "applied" | "duplicate" | "refused";
  why?: string;
  doc?: RecordJson;
}

/** How many times a merge is tried again when another write came in between: then the page sends it later. */
const TRIES = 5;

/** An event read from the page, or why it is refused. */
function changeOf(event: Record<string, unknown>, options: RecordsOptions): { list: string; id: string; doc: RecordJson | null; json: string; fields: string[] | null } | string {
  const { list, record: id, doc, fields = null } = event;
  if (typeof list !== "string" || !options.lists.includes(list)) return "no such list";
  if (typeof id !== "string" || !isRecordId(id)) return "not a record's id";
  if (doc !== null && (typeof doc !== "object" || Array.isArray(doc) || (doc as RecordJson).id !== id)) return "not a record";
  if (fields !== null && !(Array.isArray(fields) && fields.every((f) => typeof f === "string"))) return "not the names of fields";
  const json = JSON.stringify(doc);
  if (new TextEncoder().encode(json).length > MAX_RECORD_BYTES) return `over ${MAX_RECORD_BYTES / 1024} KiB`;
  return { list, id, doc: doc as RecordJson | null, json, fields: fields as string[] | null };
}

/** GET and POST /api/records: a Hono app to mount beside the app's routes. */
export function recordsRoutes(options: RecordsOptions): Hono {
  const { db, lists, ownerOf = () => "local", path = RECORDS_PATH, now = () => new Date() } = options;
  for (const name of lists) if (!isListName(name)) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
  const app = new Hono();

  const applied = async (owner: string, event: string): Promise<boolean> => !!(await db.first("SELECT 1 AS yes FROM record_events WHERE owner = ? AND id = ?", [owner, event]));

  /** The fields of a record over what another device made of it: read, then written only if nothing came in between. */
  async function merge(owner: string, id: string, change: { list: string; id: string; doc: RecordJson; fields: string[] }): Promise<Result> {
    const key = [owner, change.list, change.id];
    for (let turn = 0; turn < TRIES; turn += 1) {
      const there = (await db.first<{ doc: string }>("SELECT doc FROM records WHERE owner = ? AND list = ? AND id = ?", key))?.doc ?? null;
      // (removed on another device: it comes back whole, nothing of this change is lost)
      const doc = there === null ? change.doc : withFields(JSON.parse(there) as RecordJson, change.doc, change.fields);
      const stored = changeOf({ list: change.list, record: change.id, doc }, options);
      const why = typeof stored === "string" ? stored : options.check?.(change.list, change.id, doc);
      if (typeof stored === "string" || why) return { id, status: "refused", why: why! };
      const at = now().toISOString();
      const [taken] = await db.batch([
        { sql: "INSERT INTO record_events (owner, id, at) SELECT ?, ?, ? WHERE (SELECT doc FROM records WHERE owner = ? AND list = ? AND id = ?) IS ?", params: [owner, id, at, ...key, there] },
        // Only with its event: neither is there without the other.
        { sql: "INSERT INTO records (owner, list, id, doc, updated_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM record_events WHERE owner = ? AND id = ?) ON CONFLICT (owner, list, id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at", params: [...key, stored.json, at, owner, id] },
      ]);
      if (taken) return { id, status: "applied", ...(same(doc, change.doc) ? {} : { doc }) };
    }
    throw new Error(`the record ${change.list}/${change.id} changes too fast to be merged`);
  }

  async function apply(owner: string, event: Record<string, unknown>): Promise<Result> {
    const id = event.id as string;
    if (await applied(owner, id)) return { id, status: "duplicate" };
    const change = changeOf(event, options);
    if (typeof change === "string") return { id, status: "refused", why: change };
    const { doc, fields } = change;
    if (doc && fields) {
      try {
        return await merge(owner, id, { ...change, doc, fields });
      } catch (error) {
        if (await applied(owner, id)) return { id, status: "duplicate" };
        throw error;
      }
    }
    const why = options.check?.(change.list, change.id, doc);
    if (why) return { id, status: "refused", why };
    const at = now().toISOString();
    const write = change.doc
      ? { sql: "INSERT INTO records (owner, list, id, doc, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, list, id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at", params: [owner, change.list, change.id, change.json, at] }
      : { sql: "DELETE FROM records WHERE owner = ? AND list = ? AND id = ?", params: [owner, change.list, change.id] };
    try {
      // The event and its write together: neither is there without the other.
      await db.batch([{ sql: "INSERT INTO record_events (owner, id, at) VALUES (?, ?, ?)", params: [owner, id, at] }, write]);
    } catch (error) {
      // The same event, taken by another request in between.
      if (await applied(owner, id)) return { id, status: "duplicate" };
      throw error;
    }
    return { id, status: "applied" };
  }

  app.get(path, async (c) => {
    const owner = await ownerOf(c.req.raw);
    if (!owner) return c.json({ why: "nobody is signed in" }, 401);
    const answer: Record<string, unknown[]> = Object.fromEntries(lists.map((name) => [name, []]));
    for (const row of await db.all<{ list: string; doc: string }>("SELECT list, doc FROM records WHERE owner = ? ORDER BY list, id", [owner])) {
      answer[row.list]?.push(JSON.parse(row.doc));
    }
    return c.json({ lists: answer });
  });

  app.post(path, async (c) => {
    if (!writeAllowed(c.req.raw)) return c.json({ why: "a JSON body from this app's own page" }, 403);
    const owner = await ownerOf(c.req.raw);
    if (!owner) return c.json({ why: "nobody is signed in" }, 401);
    const body = (await c.req.json().catch(() => null)) as { events?: unknown } | null;
    const events = body?.events;
    if (!Array.isArray(events) || !events.every((e) => e && typeof e === "object" && typeof e.id === "string" && e.id && e.id.length <= 128)) return c.json({ why: "{ events: [{ id, list, record, doc }] }" }, 400);
    const results: Result[] = [];
    // In order: two writes of one record keep their sequence.
    /** What each record's refused writes changed: the next write of it was made over them, and carries them. */
    const refused = new Map<string, unknown>();
    for (const event of events) {
      const key = `${event.list}/${event.record}`;
      const before = refused.get(key);
      const whole = refused.has(key) && !Array.isArray(before);
      const fields = whole ? undefined : Array.isArray(before) && Array.isArray(event.fields) ? [...before, ...event.fields] : event.fields;
      const result = await apply(owner, { ...event, fields });
      results.push(result);
      if (result.status === "refused") refused.set(key, fields);
      else refused.delete(key);
    }
    await db.run("DELETE FROM record_events WHERE at < ?", [new Date(now().getTime() - REMEMBERED_MS).toISOString()]);
    return c.json({ results });
  });

  app.post(`${path}/replace`, async (c) => {
    if (!writeAllowed(c.req.raw)) return c.json({ why: "a JSON body from this app's own page" }, 403);
    const owner = await ownerOf(c.req.raw);
    if (!owner) return c.json({ why: "nobody is signed in" }, 401);
    const body = (await c.req.json().catch(() => null)) as { lists?: unknown } | null;
    const given = body?.lists;
    if (!given || typeof given !== "object" || Array.isArray(given)) return c.json({ why: "{ lists: { <list>: [record, ...] } }" }, 400);
    const at = now().toISOString();
    const writes: { sql: string; params: string[] }[] = [];
    let records = 0;
    for (const [list, docs] of Object.entries(given)) {
      if (!lists.includes(list) || !Array.isArray(docs)) return c.json({ why: `${list}: no such list` }, 400);
      writes.push({ sql: "DELETE FROM records WHERE owner = ? AND list = ?", params: [owner, list] });
      const ids = new Set<unknown>();
      for (const doc of docs) {
        const id = (doc as RecordJson | null)?.id;
        const change = changeOf({ list, record: id, doc: doc ?? undefined }, options);
        const why = typeof change === "string" ? change : ids.has(id) ? `${String(id)} is there twice` : options.check?.(list, change.id, change.doc);
        if (typeof change === "string" || why) return c.json({ why: `${list}: ${why}` }, 400);
        ids.add(id);
        writes.push({ sql: "INSERT INTO records (owner, list, id, doc, updated_at) VALUES (?, ?, ?, ?, ?)", params: [owner, list, change.id, change.json, at] });
        records += 1;
      }
    }
    if (writes.length) await db.batch(writes);
    return c.json({ ok: true, records });
  });

  return app;
}
