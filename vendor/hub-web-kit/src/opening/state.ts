// Who can reach an app, as its store says (ADR-2026-12-25-kit-opening-setting): the rows and nothing of a
// request, so that the server (./index.ts) and the command on the computer (../alone) read and write the same thing.
import { randomToken, sha256 } from "../accounts/random.ts";
import type { SqlDb } from "../store/db.ts";

/** `me`: this computer alone, no sign-in. `private`: one's own private network. `internet`: whoever has the address. */
export type Level = "me" | "private" | "internet";
export const LEVELS: readonly Level[] = ["me", "private", "internet"];

/** The opening's tables: the app's migration, after ACCOUNTS_MIGRATION. */
export const OPENING_MIGRATION = `-- Who can reach this app (@hub/web-kit/opening): one row, read at each request, so a change needs no restart. No row:
-- this computer alone. \`owner\` is the account of whoever runs the app; it carries the id the app's data already had.
CREATE TABLE IF NOT EXISTS opening (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  level TEXT NOT NULL CHECK (level IN ('me', 'private', 'internet')),
  origin TEXT,
  changed_at TEXT NOT NULL,
  CHECK (level = 'me' OR origin IS NOT NULL)
);

-- A key that lets one person in once, to make their passkey: an invitation, or the owner's own way in. Its SHA-256 alone
-- is kept.
CREATE TABLE IF NOT EXISTS door_keys (
  key_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS door_keys_user ON door_keys (user_id);
`;

export interface OpeningState {
  level: Level;
  /** The https address people come to; kept when the app is closed, for the next time. */
  origin: string | null;
}

export type OpeningRefusal = "too-far" | "origin" | "name" | "owner" | "unknown" | "closed";

/** A change the rules refuse; an app words `code` for its page. */
export class OpeningRefused extends Error {
  readonly code: OpeningRefusal;
  constructor(code: OpeningRefusal, message: string) {
    super(message);
    this.name = "OpeningRefused";
    this.code = code;
  }
}

/** The owner's key opens a door for ten minutes, an invitation for seven days. */
export const OWNER_KEY_MINUTES = 10;
export const INVITE_DAYS = 7;
const MINUTE = 60_000;

export interface Person {
  id: string;
  name: string;
  owner: boolean;
  /** Whether they have made a passkey: false while an invitation waits. */
  ready: boolean;
}

export interface OpeningStoreOptions {
  /** The user id the app's data carries while nobody signs in; the owner's account takes it. "local" by default. */
  localUser?: string;
  /**
   * The furthest this app may ever be opened, for one that keeps money, health or secrets: "private", or "me". Opening it
   * further is refused, and a store that says otherwise (an older version's, a copy put back) is read as closed.
   */
  atMost?: Level;
  now?: () => Date;
}

const further = (level: Level, atMost: Level) => LEVELS.indexOf(level) > LEVELS.indexOf(atMost);

/** kit.json's "open_at_most", checked; "internet" when it says nothing. */
export function atMostOf(said: unknown): Level {
  if (said === undefined) return "internet";
  if (!LEVELS.includes(said as Level)) throw new Error(`kit.json open_at_most must be one of ${LEVELS.join(", ")}`);
  return said as Level;
}

/** Whether an address is one of a home's or a private network's, never one of the internet's: 10/8, 172.16/12, 192.168/16, 100.64/10 (Tailscale, Headscale), link-local, fc00::/7. */
export function privateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, "").replace(/%.*$/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254);
  }
  return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):[0-9a-f:]+$/.test(a);
}

/** A host name as the DNS and a certificate take it. A URL allows more: `$(id).example.org` is one, and a script would run it. */
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** An https address of another machine or a proxy, with nothing after it; this computer's own names are refused. */
export function publicOrigin(raw: unknown): string {
  const bad = () => new OpeningRefused("origin", "the address people come to is https://<name>, with nothing after it");
  if (typeof raw !== "string") throw bad();
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw bad();
  }
  const host = url.hostname;
  // A passkey belongs to a name: neither an address in numbers nor this computer's own.
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw bad();
  if (!HOST.test(host) || /^[\d.]+$/.test(host) || host.endsWith(".localhost")) throw bad();
  return url.origin;
}

export type OpeningStore = ReturnType<typeof openingStore>;

export function openingStore(db: SqlDb, options: OpeningStoreOptions = {}) {
  const localUser = options.localUser ?? "local";
  const atMost = options.atMost ?? "internet";
  const now = options.now ?? (() => new Date());
  const iso = (offsetMs = 0) => new Date(now().getTime() + offsetMs).toISOString();

  const read = async (): Promise<OpeningState> => {
    const r = await db.first<{ level: Level; origin: string | null }>("SELECT level, origin FROM opening WHERE id = 1");
    return r ? { level: further(r.level, atMost) ? "me" : r.level, origin: r.origin } : { level: "me", origin: null };
  };
  const cleanName = (raw: unknown): string => {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name || name.length > 60) throw new OpeningRefused("name", "a name of 1 to 60 characters");
    return name;
  };
  /** A new key for a person; it ends the one they had. */
  const drawKey = async (userId: string, ms: number): Promise<string> => {
    const key = randomToken();
    const [, made] = await db.batch([
      { sql: "DELETE FROM door_keys WHERE user_id = ? OR expires_at < ?", params: [userId, iso()] },
      { sql: "INSERT INTO door_keys (key_hash, user_id, expires_at) SELECT ?, id, ? FROM users WHERE id = ?", params: [await sha256(key), iso(ms), userId] },
    ]);
    if (made !== 1) throw new OpeningRefused("unknown", "nobody here has this id");
    return key;
  };
  /** The address to open at, and the name of the owner's account when it is still to make. */
  const ready = async (origin: unknown, name: unknown): Promise<{ at: string; owner: string | null }> => {
    const at = publicOrigin(origin ?? (await read()).origin);
    if (await db.first("SELECT 1 AS x FROM users WHERE id = ?", [localUser])) return { at, owner: null };
    if (name === undefined || name === null || name === "") throw new OpeningRefused("owner", "opening the app needs your name: your account is made first, and takes the data already here");
    return { at, owner: cleanName(name) };
  };
  const people = async (): Promise<Person[]> =>
    (
      await db.all<{ id: string; name: string; ready: number }>(
        "SELECT u.id, u.display_name AS name, EXISTS (SELECT 1 FROM credentials k WHERE k.user_id = u.id) AS ready FROM users u ORDER BY u.created_at, u.rowid",
      )
    ).map((p) => ({ id: p.id, name: p.name, owner: p.id === localUser, ready: p.ready === 1 }));

  const allowed = (level: Level): void => {
    if (further(level, atMost)) throw new OpeningRefused("too-far", atMost === "me" ? "this app is never opened: it stays on this computer" : "this app is never opened to the internet, for what it keeps: its owner's own devices at most");
  };

  return {
    localUser,
    atMost,
    allowed,
    read,
    people,
    ownerKey: () => drawKey(localUser, OWNER_KEY_MINUTES * MINUTE),

    /** What `open` would do: the address, checked with the name; nothing is written. */
    async plan(origin: unknown, name?: unknown): Promise<string> {
      return (await ready(origin, name)).at;
    },
    /** Opens the app at an address. The first time, `name` makes the owner's account, on the id the data already has. */
    async open(level: "private" | "internet", origin: unknown, name?: unknown): Promise<OpeningState> {
      allowed(level);
      const { at, owner } = await ready(origin, name);
      await db.batch([
        ...(owner === null ? [] : [{ sql: "INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", params: [localUser, owner, iso()] }]),
        {
          sql: "INSERT INTO opening (id, level, origin, changed_at) VALUES (1, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET level = excluded.level, origin = excluded.origin, changed_at = excluded.changed_at",
          params: [level, at, iso()],
        },
      ]);
      return { level, origin: at };
    },

    /** This computer alone again. Accounts, passkeys and data stay; waiting invitations end. */
    async close(): Promise<OpeningState> {
      await db.batch([{ sql: "UPDATE opening SET level = 'me', changed_at = ? WHERE id = 1", params: [iso()] }, { sql: "DELETE FROM door_keys" }]);
      return read();
    },

    /** A person let in: their account, and the key of their invitation. */
    async invite(name: unknown): Promise<{ id: string; key: string }> {
      if ((await read()).level === "me") throw new OpeningRefused("closed", "the app is closed: open it first");
      const id = randomToken(12);
      await db.run("INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)", [id, cleanName(name), iso()]);
      return { id, key: await drawKey(id, INVITE_DAYS * 1440 * MINUTE) };
    },
    /** Another key for a person already here: a lost phone, an address changed, an invitation ended. */
    async inviteAgain(id: string): Promise<string> {
      if ((await read()).level === "me") throw new OpeningRefused("closed", "the app is closed: open it first");
      return drawKey(id, id === localUser ? OWNER_KEY_MINUTES * MINUTE : INVITE_DAYS * 1440 * MINUTE);
    },
    /** Takes a person's account off, with its passkeys and sessions; what they wrote in the app stays. Never the owner. */
    async remove(id: string): Promise<void> {
      if (id === localUser) throw new OpeningRefused("owner", "the owner stays: close the app instead");
      if (!(await db.run("DELETE FROM users WHERE id = ?", [id])).changes) throw new OpeningRefused("unknown", "nobody here has this id");
    },

    /** The person a key lets in, once; null when it is unknown, used or ended. */
    async useKey(key: unknown): Promise<string | null> {
      if (typeof key !== "string" || !key) return null;
      const hash = await sha256(key);
      const r = await db.first<{ user_id: string; expires_at: string }>("SELECT user_id, expires_at FROM door_keys WHERE key_hash = ?", [hash]);
      // The delete decides who has it, as for a challenge.
      const taken = (await db.run("DELETE FROM door_keys WHERE key_hash = ?", [hash])).changes === 1;
      return r && taken && r.expires_at > iso() ? r.user_id : null;
    },
  };
}
