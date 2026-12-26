// The records' server side (hub-apps ADR-2026-12-25-kit-page-base): what the page's records (client/records.js) read and
// write when the page is an app of the hub. One table for the app's lists, each record its JSON, and the routes, over
// SqlDb: SQLite on this PC, D1 on Workers.
//
//   migrations/0002_records.sql                  RECORDS_MIGRATION, copied
//   routes.route("/", recordsRoutes({ db, lists: ["trips", "bags"] }));
//
// GET /api/records answers { lists: { trips: [record, ...], ... } }. POST /api/records takes the kit's outbox's batch,
// { events: [{ id, list, record, doc }] } (doc null removes), and answers { results: [{ id, status, why? }] }: applied,
// duplicate (an event sent again after an answer lost on the way), or refused, which no retry would change.
// An app whose questions need SQL (sums, joins, thousands of rows) keeps its own tables: this is for the lists a page
// shows whole.
// No Node import (Workers).

import { Hono } from "hono";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { MAX_RECORD_BYTES, isListName, isRecordId } from "../client/records.js";
import { pushWriteAllowed as writeAllowed } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";

/** The records' two tables: the app's migration. */
export const RECORDS_MIGRATION = `-- The app's records (hub-apps ADR-2026-12-25-kit-page-base): one row per record of each list, its JSON whole. owner: whose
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
}

/** An event read from the page, or why it is refused. */
function changeOf(event: Record<string, unknown>, options: RecordsOptions): { list: string; id: string; doc: RecordJson | null; json: string } | string {
  const { list, record: id, doc } = event;
  if (typeof list !== "string" || !options.lists.includes(list)) return "no such list";
  if (typeof id !== "string" || !isRecordId(id)) return "not a record's id";
  if (doc !== null && (typeof doc !== "object" || Array.isArray(doc) || (doc as RecordJson).id !== id)) return "not a record";
  const json = JSON.stringify(doc);
  if (new TextEncoder().encode(json).length > MAX_RECORD_BYTES) return `over ${MAX_RECORD_BYTES / 1024} KiB`;
  const why = options.check?.(list, id, doc as RecordJson | null);
  return why ? why : { list, id, doc: doc as RecordJson | null, json };
}

/** GET and POST /api/records: a Hono app to mount beside the app's routes. */
export function recordsRoutes(options: RecordsOptions): Hono {
  const { db, lists, ownerOf = () => "local", path = RECORDS_PATH, now = () => new Date() } = options;
  for (const name of lists) if (!isListName(name)) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
  const app = new Hono();

  const applied = async (owner: string, event: string): Promise<boolean> => !!(await db.first("SELECT 1 AS yes FROM record_events WHERE owner = ? AND id = ?", [owner, event]));

  async function apply(owner: string, event: Record<string, unknown>): Promise<Result> {
    const id = event.id as string;
    if (await applied(owner, id)) return { id, status: "duplicate" };
    const change = changeOf(event, options);
    if (typeof change === "string") return { id, status: "refused", why: change };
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
    for (const event of events) results.push(await apply(owner, event));
    await db.run("DELETE FROM record_events WHERE at < ?", [new Date(now().getTime() - REMEMBERED_MS).toISOString()]);
    return c.json({ results });
  });

  return app;
}
