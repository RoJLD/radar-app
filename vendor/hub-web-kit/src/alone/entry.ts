// Who gets into an app after a copy of its data came back (ADR-2026-12-26-kit-copy-and-entry). A copy brings back
// what people wrote, never a way in: a passkey, a person, a role or a link taken off since stays off, and one given since
// stays. The store that was in service says who gets in today. No session and no key of a door ever comes back.
import type { DatabaseSync } from "node:sqlite";
import { openSqlite } from "../store/sqlite-node.ts";
import { readStore } from "./dump.ts";

type Row = Record<string, string | number | bigint | Uint8Array | null>;

/** Ways in that live a short time, or belong to one browser: gone with any copy. */
const PASSING = ["auth_sessions", "auth_session_care", "auth_challenges", "door_keys", "common_account_trips"];
/** The columns of a table of sessions, whatever its name: an older app keeps its own (accounts' `sessions` option). */
const SESSION = ["token_hash", "user_id", "expires_at"];
/** What lets a person in: today's rows, whole, for the accounts the store has. */
const WAYS_IN = ["credentials", "common_accounts", "auth_devices", "auth_recovery", "auth_holds"];
/** Where the app tells something: today's rows, whole, with or without accounts. An app one opens alone has these too. */
const TOLD = ["push_subscriptions", "alert_ways"];

const has = (db: DatabaseSync, table: string) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table) !== undefined;
const rowsIn = (db: DatabaseSync, table: string): Row[] => (has(db, table) ? (db.prepare(`SELECT * FROM ${table}`).all() as Row[]) : []);

/** Writes a row in the columns both versions of the table have: the copy may be from before a column was added. */
function put(db: DatabaseSync, table: string, row: Row): void {
  const known = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  const names = Object.keys(row).filter((n) => known.has(n));
  db.prepare(`INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...names.map((n) => row[n]!));
}

/** Where the invitations to sign up are: the second name is for an app that has invitations of its own. */
const CODES = ["invitations", "sign_up_codes"];

/**
 * Makes `store`, a copy just laid, let in who gets in today. `today` is the store that was in service, null when there is
 * none to read; `gone`, the accounts erased since as the copies noted it (./copies.ts), is then all that says who left.
 * Answers false when it could not say: then the people and passkeys are the copy's, which its caller tells.
 */
export function asToday(store: string, today: string | null, gone: string[] = []): boolean {
  const now = today === null ? null : readStore(today, (db) => ({
    users: rowsIn(db, "users"),
    ways: WAYS_IN.map((table) => rowsIn(db, table)),
    told: TOLD.map((table) => rowsIn(db, table)),
    memberships: rowsIn(db, "memberships"),
    links: rowsIn(db, "links"),
    codes: CODES.map((table) => rowsIn(db, table)),
  }));
  // An app installed a moment ago knows nobody: that is no word on who was taken off.
  const known = now !== null && now.users.length > 0;
  const db = openSqlite(store);
  try {
    db.exec("BEGIN");
    try {
      for (const t of PASSING) if (has(db, t)) db.exec(`DELETE FROM ${t}`);
      for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE '%sessions'").all() as { name: string }[]) {
        const quoted = `"${name.replaceAll('"', '""')}"`;
        const columns = (db.prepare(`PRAGMA table_info(${quoted})`).all() as { name: string }[]).map((c) => c.name);
        if (SESSION.every((c) => columns.includes(c))) db.exec(`DELETE FROM ${quoted}`);
      }
      // An app installed again has none: its devices ask again, which is better than a lost phone told everything.
      if (now) TOLD.forEach((table, i) => replace(db, table, now.told[i]!));
      // One used or withdrawn since would serve again: today's alone, and none when nothing says which those are.
      CODES.forEach((table, i) => {
        if (has(db, table) && db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = 'code_hash'`).get()) replace(db, table, now?.codes[i] ?? []);
      });
      if (!known && has(db, "users")) for (const id of gone) leave(db, id);
      if (known && has(db, "users")) {
        people(db, now.users);
        const account = db.prepare("SELECT 1 FROM users WHERE id = ?");
        WAYS_IN.forEach((table, i) => replace(db, table, now.ways[i]!.filter((row) => account.get(row.user_id as string))));
        if (has(db, "memberships")) members(db, now.memberships);
        if (has(db, "links")) links(db, now.links);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  } finally {
    db.close();
  }
  return known;
}

function replace(db: DatabaseSync, table: string, rows: Row[]): void {
  if (!has(db, table)) return;
  db.exec(`DELETE FROM ${table}`);
  for (const row of rows) put(db, table, row);
}

function people(db: DatabaseSync, today: Row[]): void {
  const now = new Set(today.map((u) => u.id));
  const there = new Set(rowsIn(db, "users").map((u) => u.id));
  for (const u of today) if (!there.has(u.id)) put(db, "users", u);
  for (const id of there) {
    if (!now.has(id)) leave(db, id as string);
  }
}

/** Takes an account off, with what hangs on it. */
function leave(db: DatabaseSync, id: string): void {
  try {
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
  } catch {
    // The app keeps something under this name: the name stays, with no way in.
    for (const t of WAYS_IN) if (has(db, t)) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
    if (has(db, "memberships")) db.prepare("UPDATE memberships SET role = 'member', user_id = NULL WHERE user_id = ?").run(id);
  }
}

/** The places in the spaces: today's account, role and guardian for each; a member taken off since stays off. */
function members(db: DatabaseSync, today: Row[]): void {
  const now = new Map(today.map((m) => [m.id, m]));
  const spacesNow = new Set(today.map((m) => m.space));
  const there = rowsIn(db, "memberships");
  const spacesThere = new Set(there.map((m) => m.space));
  const account = db.prepare("SELECT 1 FROM users WHERE id = ?");
  // Emptied first: two members may have exchanged their accounts since, and a space holds an account once.
  for (const m of there) if (now.has(m.id)) db.prepare("UPDATE memberships SET role = 'member', user_id = NULL, held_by = NULL WHERE id = ?").run(m.id!);
  for (const m of there) {
    if (now.has(m.id)) continue;
    // A space that is no longer there today is what the copy brings back, for the accounts that still are.
    if (spacesNow.has(m.space)) db.prepare("DELETE FROM memberships WHERE id = ?").run(m.id!);
    else if (m.user_id !== null && !account.get(m.user_id as string)) db.prepare("UPDATE memberships SET role = 'member', user_id = NULL WHERE id = ?").run(m.id!);
  }
  const held = [];
  for (const m of today) {
    if (there.some((x) => x.id === m.id)) db.prepare("UPDATE memberships SET role = ?, user_id = ? WHERE id = ?").run(m.role!, m.user_id!, m.id!);
    else if (spacesThere.has(m.space)) put(db, "memberships", { ...m, held_by: null });
    else continue;
    if (m.held_by !== null) held.push(m);
  }
  for (const m of held) db.prepare("UPDATE memberships SET held_by = ? WHERE id = ? AND EXISTS (SELECT 1 FROM memberships WHERE id = ?)").run(m.held_by!, m.id!, m.held_by!);
}

/** The links: withdrawn or ended as they are today; one that is no longer there today opens nothing. */
function links(db: DatabaseSync, today: Row[]): void {
  const now = new Map(today.map((l) => [l.id, l]));
  const there = new Set<unknown>();
  for (const l of rowsIn(db, "links")) {
    there.add(l.id);
    const t = now.get(l.id);
    db.prepare("UPDATE links SET token_hash = ?, expires_at = ?, withdrawn_at = ? WHERE id = ?")
      .run((t ?? l).token_hash!, (t ?? l).expires_at!, t ? t.withdrawn_at! : (l.withdrawn_at ?? new Date().toISOString()), l.id!);
  }
  const spaces = new Set(rowsIn(db, "memberships").map((m) => m.space));
  const member = db.prepare("SELECT 1 FROM memberships WHERE id = ?");
  for (const l of today) if (!there.has(l.id) && spaces.has(l.space) && (l.member_id === null || member.get(l.member_id as string))) put(db, "links", l);
}
