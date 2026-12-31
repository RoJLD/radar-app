// What an app's tests need from the kit: an in-memory SQLite with the app's migrations, and D1 played by node:sqlite
// so the D1 adapter runs in the tests. Taken from Radar's and Plantes' tests/helpers.ts (ADR-017). Node only.
import { readdirSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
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

/** The store, noting each statement that writes; `taken()` answers those since the last call, each once. From Theatre's tests. */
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

/** Who may do what: `"GET /api/plots/:id": ["owner"]`, the people's names. An empty list: nobody of this test. */
export type Reach = Record<string, readonly string[]>;

/**
 * The gaps between who should reach each route and who does: every route asked by every person, `[]` when all is as
 * `expected` says. The routes come from the app, so a new one is named until someone says who may. Named as well: a
 * person who gets in (2xx) and should not, one who is kept out and should not be, without whom a refusal proves nothing
 * (a wrong request is refused to all), a stranger the app answers with an error (5xx), and a route or a person that is
 * no longer there. `ask` sends the request as `person`, the `:places` filled with what belongs to somebody else than the
 * strangers and the body right; when it writes, on a store of its own, so that one try does not spoil the next. `hidden`
 * gives the texts a person must never read: a list answers 200 to all, and it is what it holds that counts.
 *
 * What the app mounts with `use` or `all` on a path with `*` is not a route here.
 */
export async function reachGaps(
  app: Pick<Hono, "routes">,
  people: readonly string[],
  expected: Reach,
  ask: (person: string, method: string, path: string) => Response | Promise<Response>,
  hidden: (person: string) => readonly string[] = () => [],
): Promise<string[]> {
  const own = app.routes.filter((r) => r.method !== "ALL"), paths = new Set(own.map((r) => r.path));
  // `use` and `all` are both « ALL » to Hono: one on a plain path that no other route answers is a route.
  const plain = app.routes.filter((r) => r.method === "ALL" && !r.path.includes("*") && !paths.has(r.path));
  const routes = new Set([...own, ...plain].map((r) => `${r.method} ${r.path}`));
  const out: string[] = [];
  for (const route of routes) {
    if (!Object.hasOwn(expected, route)) {
      out.push(`${route}: nobody said who may`);
      continue;
    }
    const may = expected[route]!, at = route.indexOf(" ");
    for (const person of people) {
      const res = await ask(person, route.slice(0, at), route.slice(at + 1));
      const text = await res.text();
      if (may.includes(person) && !res.ok) out.push(`${route}: ${person} is kept out (${res.status})`);
      if (!may.includes(person) && res.ok) out.push(`${route}: ${person} gets in`);
      if (!may.includes(person) && res.status >= 500) out.push(`${route}: an error for ${person}, not a refusal (${res.status})`);
      for (const secret of hidden(person)) if (text.includes(secret)) out.push(`${route}: ${person} reads « ${secret} »`);
    }
  }
  for (const [route, may] of Object.entries(expected)) {
    if (!routes.has(route)) out.push(`${route}: no such route`);
    for (const person of may) if (!people.includes(person)) out.push(`${route}: nobody is called ${person}`);
  }
  return out;
}

// ---- tests that hold on Windows and on Linux (the kit's common tests). An app's CI runs on
// ubuntu-latest; the hub's local runner replays the same suite on the owner's PC, which is Windows. What differs between
// the two is named here once, so a test asks the same thing on both, or says by name that only one can answer.

/** This system's Python: Windows installs it as `python` and has no `python3`. */
export const PYTHON = process.platform === "win32" ? "python" : "python3";

/** Whether a file's mode can be asked. Windows has no owner, group and others bits: Node answers there 0o666, or
 * 0o444 for a read-only file, whatever was asked. For `it.skipIf(!HAS_FILE_MODES)`, which says the skip by name and
 * still asks on Linux and macOS. */
export const HAS_FILE_MODES = process.platform !== "win32";

/** The files under `dir`, sorted, their paths from `dir` with `/` on every system (Windows lists them with `\`). A
 * link is listed as the file it stands for, by its own name, and is not followed into a folder. */
export function filesUnder(dir: string): string[] {
  // Folder by folder, and not Node's recursive listing: that one walks into a junction on Windows, and so would list
  // a folder's files twice, or for ever when a link leads back up.
  const out: string[] = [];
  const walk = (at: string) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) walk(path);
      else if (e.isFile() || e.isSymbolicLink()) out.push(relative(dir, path).replaceAll("\\", "/"));
    }
  };
  walk(dir);
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Makes the link `path` to `target` (`type` as Node's symlinkSync takes it). False where Windows answers EPERM, which
 * is what it says to an account without the privilege to make links, so that a test can leave out the one case that
 * needs a link and say so. Windows answers EPERM to a folder one may not write as well: the two cannot be told apart
 * here. Any other failure is thrown. Always true or thrown on Linux and macOS. A junction (`"junction"`, a folder's
 * link on Windows) needs no privilege: a test that wants a link to a folder asks for one.
 */
export function tryLink(target: string, path: string, type?: "file" | "dir" | "junction"): boolean {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch (e) {
    if (process.platform === "win32" && (e as NodeJS.ErrnoException).code === "EPERM") return false;
    throw e;
  }
}

/** A statement's lines from line `i`: up to the line that ends it, six lines at most. */
const statement = (lines: string[], i: number) => {
  const out: string[] = [];
  for (let k = i; k < lines.length && k < i + 6; k++) {
    out.push(lines[k]!);
    if (/;\s*(\/\/.*)?$/.test(lines[k]!)) break;
  }
  return out.join("\n");
};
/** Whether the test that holds line `i` says it is for systems with file modes: from its `it(` or `test(` line down. */
const guardedTest = (lines: string[], i: number) => {
  for (let k = i; k >= 0 && k > i - 60; k--) {
    if (/HAS_FILE_MODES|process\.platform/.test(lines[k]!)) return true;
    if (/^\s*(it|test)(\.\w+)*(\([^)]*\))?\(/.test(lines[k]!)) return false;
  }
  return false;
};

/**
 * The lines of test sources (`path` to text) that hold on one system only, as `path:line: why`. Four forms, each one
 * that failed on Windows on 2026-12-26. A line that has to stay says why after `// portable:`. It reads lines, not
 * the program: it finds these forms where they are written plainly, and proves nothing of a test it does not name.
 *  - `python3` in a string: Windows has `python`;
 *  - a link made with `symlink` or `symlinkSync`, but for a junction, which needs no privilege;
 *  - a file's mode read with `.mode &`, in a test that neither `HAS_FILE_MODES` nor `process.platform` guards;
 *  - a recursive `readdirSync` of names (not of entries) whose statement does not turn `\` into `/`.
 */
export function unportable(sources: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [path, text] of Object.entries(sources)) {
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (/\/\/ portable:/.test(line)) return;
      const say = (why: string) => out.push(`${path}:${i + 1}: ${why}`);
      if (/["'`][^"'`]*\bpython3\b/.test(line)) say("python3 by name, which Windows has not: PYTHON (@hub/web-kit/testing)");
      if (/\bsymlink(Sync)?\(/.test(line) && !/["'`]junction["'`]/.test(statement(lines, i))) say("a link, which Windows refuses without a privilege: tryLink (@hub/web-kit/testing)");
      if (/\.mode\s*&(?!&)/.test(line) && !guardedTest(lines, i)) say("a file's mode, which Windows has not: it.skipIf(!HAS_FILE_MODES) (@hub/web-kit/testing)");
      if (/\breaddirSync\(/.test(line)) {
        const whole = statement(lines, i);
        const names = /recursive:\s*true/.test(whole) && !/withFileTypes:\s*true/.test(whole);
        const turned = /replaceAll\(\s*["']\\\\["']\s*,\s*["']\/["']\s*\)|\.replace\(\s*\/\\\\\/g\s*,\s*["']\/["']\s*\)|split\(\s*sep\s*\)\.join\(\s*["']\/["']\s*\)/.test(whole);
        if (names && !turned) say("a recursive listing, whose paths have \\ on Windows: filesUnder (@hub/web-kit/testing)");
      }
    });
  }
  return out;
}
