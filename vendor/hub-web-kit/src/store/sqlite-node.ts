// SQLite on Node (node:sqlite, built in since Node 22.5): an app's local store and its tests' store. Taken from
// Plantes' (RoJLD/plantes src/store/sqlite-node.ts), itself Radar's with the batch in one transaction (ADR-017).
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlDb, SqlValue, Statement } from "./db.ts";

/**
 * Work on a store's files, asked again for a few seconds while Windows still holds them. A program that was killed keeps
 * its -shm mapped a moment after its end, and SQLite's next opening then fails with a disk error (SQLITE_IOERR_TRUNCATE;
 * 35 openings of 80 on a busy PC, each good within 0.3 s, no row lost). An antivirus reading the file does the same.
 */
export function settled<T>(work: () => T, waitMs = 5000, platform: string = process.platform): T {
  for (const end = Date.now() + waitMs; ; ) {
    try {
      return work();
    } catch (e) {
      const { errcode = 0, code = "" } = e as { errcode?: number; code?: string };
      if (platform !== "win32" || !(errcode % 256 === 10 || ["EPERM", "EBUSY", "EACCES"].includes(code)) || Date.now() >= end) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

/**
 * Opens (or creates) the database file, with foreign keys enforced and the write-ahead log. A write waits up to five
 * seconds for another process's (the app's own command, ../alone) instead of failing at once.
 */
export const openSqlite = (path: string): DatabaseSync =>
  settled(() => {
    const db = new DatabaseSync(path);
    try {
      db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    } catch (e) {
      db.close(); // a damaged file: held open, Windows would let nothing take its place
      throw e;
    }
    return db;
  });

/** The store was migrated by a newer version of the app than the one that opens it. */
export class NewerStoreError extends Error {
  /** The migrations the store holds and the app does not know. */
  readonly migrations: string[];
  constructor(migrations: string[], last: string) {
    super(
      `this app is older than its data: the store holds ${migrations.join(", ")}, the app stops at ${last}. No data was changed. ` +
        "Update the app, or put back a copy of the data made by this version (HUB_NEWER_STORE=accept opens it as it is).",
    );
    this.name = "NewerStoreError";
    this.migrations = migrations;
  }
}

/**
 * Applies the migrations of `dir` not applied yet, in file-name order (`0001_init.sql`, `0002_…`), each in a
 * transaction; records them in _migrations and answers their names. The same files are D1's (wrangler d1 migrations
 * apply), which keeps its own table. The folder is the app's: the kit has none of its own.
 *
 * A store a newer version of the app has migrated is refused before anything is written: a migration it holds comes
 * after the last one of `dir`. One the app has not, but earlier in the order, is a file it renamed, and passes.
 * HUB_NEWER_STORE=accept in the environment opens it all the same (a former version put back by hand).
 */
export function migrate(db: DatabaseSync, dir: string): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set((db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name));
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const last = files.at(-1);
  const newer = last === undefined ? [] : [...done].filter((name) => name > last).sort();
  if (newer.length && process.env.HUB_NEWER_STORE !== "accept") throw new NewerStoreError(newer, last as string);
  const applied: string[] = [];
  for (const name of files) {
    if (done.has(name)) continue;
    inTransaction(db, () => {
      db.exec(readFileSync(join(dir, name), "utf8"));
      db.prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(name, new Date().toISOString());
    });
    applied.push(name);
  }
  return applied;
}

function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN");
  try {
    const out = work();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** The store over node:sqlite. Its batch runs in one transaction, rolled back when a write fails. */
export function sqliteDb(db: DatabaseSync): SqlDb {
  const run = (sql: string, params: SqlValue[] = []) => Number(db.prepare(sql).run(...params).changes);
  return {
    async all<T>(sql: string, params: SqlValue[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async first<T>(sql: string, params: SqlValue[] = []) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async run(sql: string, params: SqlValue[] = []) {
      return { changes: run(sql, params) };
    },
    async batch(statements: Statement[]) {
      return inTransaction(db, () => statements.map((s) => run(s.sql, s.params)));
    },
  };
}
