// What an app's tests need from the kit: an in-memory SQLite with the app's migrations, and D1 played by node:sqlite
// so the D1 adapter runs in the tests. Taken from Radar's and Plantes' tests/helpers.ts (ADR-017). Node only.
import type { DatabaseSync } from "node:sqlite";
import type { Hono } from "hono";
import type { D1Like, SqlDb, SqlValue } from "./store/db.ts";
import { migrate, openSqlite } from "./store/sqlite-node.ts";

/** A fresh in-memory database with the migrations of `dir` applied. */
export function memoryDb(dir: string): DatabaseSync {
  const db = openSqlite(":memory:");
  migrate(db, dir);
  return db;
}

/** D1's prepared statements and its atomic batch over node:sqlite. */
export function fakeD1(db: DatabaseSync): D1Like {
  const bound = (sql: string, values: SqlValue[]) => ({
    async all<T>() {
      return { results: db.prepare(sql).all(...values) as T[] };
    },
    async first<T>() {
      return (db.prepare(sql).get(...values) as T | undefined) ?? null;
    },
    async run() {
      return { meta: { changes: Number(db.prepare(sql).run(...values).changes) } };
    },
  });
  return {
    prepare: (sql: string) => ({ bind: (...values: SqlValue[]) => bound(sql, values) }),
    async batch(statements) {
      if (!statements.length) throw new Error("D1: an empty batch");
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

/** The store, noting each statement that writes; `taken()` answers those since the last call, each once. From Coulisses' tests. */
export function watchWrites(db: SqlDb): { db: SqlDb; taken(): string[] } {
  let seen = new Set<string>();
  const note = (sql: string) => {
    if (!/^\s*(SELECT|PRAGMA)\b/i.test(sql) && !(/^\s*WITH\b/i.test(sql) && !/\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql))) seen.add(sql.replace(/\s+/g, " ").trim());
  };
  return {
    db: {
      all: (sql, params) => (note(sql), db.all(sql, params)),
      first: (sql, params) => (note(sql), db.first(sql, params)),
      run: (sql, params) => (note(sql), db.run(sql, params)),
      batch: (statements) => (statements.forEach((s) => note(s.sql)), db.batch(statements)),
    },
    taken() {
      const all = [...seen];
      seen = new Set();
      return all;
    },
  };
}

/**
 * What the app's reads write: every GET route asked once, `{ "/api/list": ["INSERT …"] }`, empty when none writes. A page of
 * another site can make a browser send a read, never a write: a read that writes is a write it can make. `ask` sends the
 * request as a signed-in person, the path's `:places` filled.
 */
export async function readsThatWrite(app: Pick<Hono, "routes">, watch: { taken(): string[] }, ask: (path: string) => Response | Promise<Response>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const path of new Set(app.routes.filter((r) => r.method === "GET").map((r) => r.path))) {
    watch.taken();
    const res = await ask(path);
    await res.body?.cancel();
    const wrote = watch.taken();
    if (wrote.length) out[path] = wrote;
  }
  return out;
}
