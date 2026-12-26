// A store as SQL text and back, and what it holds, to compare two of them: how an app's data goes to Cloudflare's D1 and
// comes home (hub-apps ADR-2026-12-26-kit-place). Every value is written by SQLite's own quote(), and a dump is loaded and
// compared before it is given: a value it would lose is refused, never dropped.
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { settled } from "../store/sqlite-node.ts";

/** D1's longest statement, in bytes (developers.cloudflare.com/d1/platform/limits, 2026-12). */
export const STATEMENT_MAX = 100_000;

const name = (n: string) => `"${n.replaceAll('"', '""')}"`;
const text = (s: string) => `'${s.replaceAll("'", "''")}'`;

interface Item {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
}

/** The store's own tables, indexes, triggers and views; not SQLite's nor Cloudflare's. */
const itemsOf = (db: DatabaseSync): Item[] =>
  (db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY rowid").all() as unknown as Item[]).filter((i) => !/^(sqlite_|_cf_)/.test(i.name));

/** Each host keeps its list of applied migrations under its own name (../store/sqlite-node.ts, wrangler): the same list. */
const LISTS = ["_migrations", "d1_migrations"];
const dataTables = (items: Item[]) => items.filter((i) => i.type === "table" && !LISTS.includes(i.name));

/** The columns a row is written with: a computed one is not. */
const columnsOf = (db: DatabaseSync, table: string) =>
  (db.prepare(`PRAGMA table_xinfo(${name(table)})`).all() as { name: string; hidden: number }[]).filter((c) => c.hidden === 0).map((c) => c.name);

/** A table's rows, each value as SQL, in the order they were written where the table keeps one. */
function* rowsOf(db: DatabaseSync, table: string, columns: string[]): Generator<string[]> {
  const pick = `SELECT ${columns.map((c, i) => `quote(${name(c)}) AS c${i}`).join(", ")} FROM ${name(table)}`;
  let rows;
  try {
    rows = db.prepare(`${pick} ORDER BY rowid`);
  } catch {
    rows = db.prepare(pick); // WITHOUT ROWID
  }
  for (const row of rows.iterate()) yield columns.map((_, i) => String(row[`c${i}`]));
}

function migrationsOf(db: DatabaseSync, items: Item[]): { name: string; applied_at: string }[] {
  const list = LISTS.find((l) => items.some((i) => i.name === l));
  return list ? (db.prepare(`SELECT name, applied_at FROM ${list} ORDER BY name`).all() as { name: string; applied_at: string }[]) : [];
}

const sequencesOf = (db: DatabaseSync): { name: string; seq: number }[] =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").get()
    ? (db.prepare("SELECT name, seq FROM sqlite_sequence WHERE name <> 'd1_migrations' ORDER BY name").all() as { name: string; seq: number }[])
    : [];

/** Cloudflare's export writes 1.0 as 1 where a column has no type: the same number. */
const sameNumber = (sql: string) => sql.replace(/^(-?\d+)\.0$/, "$1");

/** What a store holds: each table's rows counted and hashed, whatever their order, and the names of the rest. */
export function contentOf(db: DatabaseSync): Record<string, string> {
  const items = itemsOf(db);
  const out: Record<string, string> = {};
  for (const { name: table } of dataTables(items)) {
    const columns = columnsOf(db, table);
    const rows = [...rowsOf(db, table, columns)].map((r) => createHash("sha256").update(JSON.stringify(r.map(sameNumber))).digest("hex")).sort();
    out[table] = `${rows.length} ${createHash("sha256").update(JSON.stringify(columns) + rows.join()).digest("hex")}`;
  }
  for (const i of items) if (i.type !== "table") out[`${i.type} ${i.name}`] = i.tbl_name;
  out["the applied migrations"] = migrationsOf(db, items).map((m) => m.name).join(", ");
  out["the next numbers"] = JSON.stringify(sequencesOf(db));
  return out;
}

/** What two stores do not have in common, by name; empty when they hold the same. */
export function differences(a: Record<string, string>, b: Record<string, string>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
}

/** Opens a store to read it only. */
export const readStore = <T>(file: string, work: (db: DatabaseSync) => T): T =>
  settled(() => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return work(db);
    } finally {
      db.close();
    }
  });
export const contentOfFile = (file: string): Record<string, string> => readStore(file, contentOf);

/** The statements that make the store again on an empty D1. */
function statementsOf(db: DatabaseSync): string[] {
  const items = itemsOf(db);
  const virtual = items.find((i) => i.type === "table" && /^\s*CREATE\s+VIRTUAL/i.test(i.sql ?? ""));
  if (virtual) throw new Error(`the table ${virtual.name} is a search index (a virtual table), which Cloudflare cannot export: this app's data cannot go there and come back`);
  // A row may name one written after it: the links are checked at the end.
  const out = ["PRAGMA defer_foreign_keys = TRUE;"];
  const tables = dataTables(items);
  for (const t of tables) out.push(`${t.sql};`);
  for (const { name: table } of tables) {
    const columns = columnsOf(db, table);
    const into = `INSERT INTO ${name(table)} (${columns.map(name).join(", ")}) VALUES (`;
    let n = 0;
    for (const row of rowsOf(db, table, columns)) {
      n++;
      // Its export goes through JavaScript's numbers, which round a longer one without a word.
      const long = columns.find((_, i) => /^-?\d+$/.test(row[i]!) && !Number.isSafeInteger(Number(row[i])));
      if (long) throw new Error(`row ${n} of ${table}, ${long}: Cloudflare's export would round this number, this app's data cannot go there and come back`);
      const sql = `${into}${row.join(", ")});`;
      if (Buffer.byteLength(sql) > STATEMENT_MAX) throw new Error(`row ${n} of ${table} is larger than Cloudflare takes in one statement (${STATEMENT_MAX / 1000} kB): this app's data cannot go there`);
      out.push(sql);
    }
  }
  // Wrangler's own list, as it makes it, so that its next migration starts after the last one applied here.
  out.push("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);");
  for (const m of migrationsOf(db, items)) out.push(`INSERT INTO d1_migrations (name, applied_at) VALUES (${text(m.name)}, ${text(m.applied_at)});`);
  for (const s of sequencesOf(db)) out.push(`DELETE FROM sqlite_sequence WHERE name = ${text(s.name)};`, `INSERT INTO sqlite_sequence (name, seq) VALUES (${text(s.name)}, ${s.seq});`);
  // Last, so that no trigger runs on rows that are only coming back.
  for (const type of ["index", "view", "trigger"]) for (const i of items) if (i.type === type && i.sql) out.push(`${i.sql};`);
  return out;
}

const execWhole = (db: DatabaseSync, sql: string) => db.exec(`BEGIN;\n${sql}\nCOMMIT;`);

/** The store as SQL for an empty D1, proven: loaded into an empty store, it gives the same content. */
export function dumpStore(file: string): string {
  return readStore(file, (db) => {
    const sql = statementsOf(db).join("\n") + "\n";
    const back = new DatabaseSync(":memory:");
    try {
      execWhole(back, sql);
      const lost = differences(contentOf(db), contentOf(back));
      if (lost.length) throw new Error(`the data does not come back whole from its SQL text: ${lost.join(", ")}`);
    } finally {
      back.close();
    }
    return sql;
  });
}

/** Makes a store file from the SQL of a D1's export, its list of migrations under the name this computer's app reads. */
export function storeFromSql(sqlFile: string, file: string): void {
  for (const end of ["", "-journal", "-wal", "-shm"]) rmSync(file + end, { force: true });
  // Cloudflare writes a table's rows before the tables they name are made: the foreign keys are checked at the end.
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  try {
    execWhole(db, readFileSync(sqlFile, "utf8"));
    const list = migrationsOf(db, itemsOf(db));
    db.exec("DROP TABLE IF EXISTS d1_migrations; CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    const add = db.prepare("INSERT OR IGNORE INTO _migrations (name, applied_at) VALUES (?, ?)");
    for (const m of list) add.run(m.name, m.applied_at);
    const broken = db.prepare("PRAGMA foreign_key_check").all().length;
    if (broken || db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") throw new Error("what Cloudflare gave is not a whole store");
  } catch (e) {
    db.close();
    rmSync(file, { force: true });
    throw e;
  }
  db.close();
}
