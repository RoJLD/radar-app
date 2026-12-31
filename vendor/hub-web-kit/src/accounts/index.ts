// @hub/web-kit/accounts: sign-up and sign-in by passkey (WebAuthn), the session in an HttpOnly cookie. The code Radar
// wrote and Theatre and Script copied, written once (ADR-2026-12-25-kit-access-piece). It says who a
// person is and never what they may do: roles are ../access.
//
//   import * as webauthn from "@simplewebauthn/server";
//   const accounts = new Accounts(db);
//   const signIn = passkeyAuth(accounts, { origin, name: "Theatre", cookie: "theatre", lib: webauthn });
//   app.route("/", signIn.routes);
//
//   POST /auth/register/options {displayName, invite?}   a new account (or, signed in, another passkey for it)
//   POST /auth/register/verify  {response, deviceLabel?}
//   POST /auth/login/options                             a discoverable passkey: no user named first
//   POST /auth/login/verify     {response}
//   POST /auth/passkeys/remove  {id}                     a lost device's passkey, by its id in /auth/me; never the last
//   POST /auth/logout
//   GET  /auth/sessions                                  the account's open sessions: {id, device, createdAt, expiresAt, current}
//   POST /auth/sessions/close   {id}                     one of them ended, by its id in that list
//   GET  /auth/events                                    the account's last events, when the app keeps the trace
//   POST /auth/logout/others                            every other session of the account ended: {ended}
//   GET  /auth/me                                        {mode, user, passkeys}; 401 signed out
//   GET  /auth/mode                                      {mode, invite}: whether a new account needs a code
//
// The app gives the WebAuthn library, so an app with no sign-in installs none. No Node import: Workers too.
import type { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { deviceLabel as deviceOf } from "../client/passkey.js";
import type { SqlDb } from "../store/db.ts";
import { randomToken, sha256, toB64url } from "./random.ts";

export { randomToken, sha256 } from "./random.ts";

/** The accounts' tables: the app's migration. Radar's sessions are in `sessions` (AccountsOptions.sessions). */
export const ACCOUNTS_MIGRATION = `-- Accounts (@hub/web-kit/accounts): the people who sign in with a passkey. A session's token is never stored, only its
-- SHA-256; a challenge lives five minutes and is used once.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  device_label TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS credentials_user ON credentials (user_id);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS auth_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  user_id TEXT,
  display_name TEXT,
  expires_at TEXT NOT NULL
);
`;

/**
 * The trace of sign-ins and refusals, off by default: the app's migration, after ACCOUNTS_MIGRATION, then
 * `new Accounts(db, { trace: true })`. It holds no address, no name, no code: a kind, a time, the account when it is
 * known, the family of the device.
 */
export const SIGN_IN_TRACE_MIGRATION = `-- The trace of sign-ins and refusals (@hub/web-kit/accounts, trace: true). Kept 90 days; the refusals, which anybody can
-- cause, the last 500 at most. An account's erasure takes its events.
CREATE TABLE IF NOT EXISTS auth_events (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  device TEXT,
  session TEXT
);
CREATE INDEX IF NOT EXISTS auth_events_user ON auth_events (user_id, id);
`;

/** How long an event is kept, and how many refusals at most. */
export const TRACE_DAYS = 90;
export const TRACE_REFUSALS = 500;

export type EventKind =
  | "sign-up" | "sign-in" | "sign-out" | "sessions-closed" | "passkey-added" | "passkey-removed"
  | "refused-sign-in" | "refused-invite" | "refused-origin";

export interface SignInEvent {
  at: string;
  kind: EventKind;
  /** The account, or null: most refusals name nobody. */
  userId: string | null;
  /** The family of the device (« Android »), as its browser says it. */
  device: string | null;
}

export interface OpenSession {
  /** The start of the token's hash: names the session, opens nothing. */
  id: string;
  /** Known when the app keeps the trace. */
  device: string | null;
  createdAt: string;
  expiresAt: string;
  /** The one that asks. */
  current: boolean;
}

export const SESSION_DAYS = 30;
export const CHALLENGE_MINUTES = 5;

export interface Passkey {
  /** The credential's id, base64url. */
  id: string;
  userId: string;
  /** The COSE key, base64url. */
  publicKey: string;
  counter: number;
  transports: string[];
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Challenge {
  challenge: string;
  kind: "register" | "login";
  userId: string | null;
  /** The name of the account to make; null when the passkey is one more for an account that exists. */
  displayName: string | null;
}

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports: string;
  device_label: string | null;
  created_at: string;
  last_used_at: string | null;
}

const toPasskey = (r: PasskeyRow): Passkey => ({
  id: r.id,
  userId: r.user_id,
  publicKey: r.public_key,
  counter: r.counter,
  transports: JSON.parse(r.transports) as string[],
  deviceLabel: r.device_label,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

export interface AccountsOptions {
  /** For the tests: the time. */
  now?: () => Date;
  /** The sessions' table: `auth_sessions` by default, `sessions` for a store made before this piece (Radar). */
  sessions?: "auth_sessions" | "sessions";
  /** Keeps the trace of sign-ins and refusals (SIGN_IN_TRACE_MIGRATION): off by default. */
  trace?: boolean;
}

/** A session's id as its owner sees it. */
const SHOWN = 12;

/** The accounts' rows: people, passkeys, sessions, pending challenges. */
export class Accounts {
  private readonly db: SqlDb;
  private readonly now: () => Date;
  private readonly sessions: string;
  private readonly trace: boolean;

  constructor(db: SqlDb, options: AccountsOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => new Date());
    this.sessions = options.sessions === "sessions" ? "sessions" : "auth_sessions";
    this.trace = options.trace === true;
  }

  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  async displayName(userId: string): Promise<string | null> {
    return (await this.db.first<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", [userId]))?.display_name ?? null;
  }

  /** How many accounts the host has. */
  async count(): Promise<number> {
    return (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM users"))!.n;
  }

  /** Keeps a challenge for five minutes; answers its id, for the cookie. */
  async putChallenge(c: Challenge): Promise<string> {
    const id = randomToken(24);
    await this.db.batch([
      { sql: "DELETE FROM auth_challenges WHERE expires_at < ?", params: [this.iso()] },
      {
        sql: "INSERT INTO auth_challenges (id, challenge, kind, user_id, display_name, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
        params: [id, c.challenge, c.kind, c.userId, c.displayName, this.iso(CHALLENGE_MINUTES * 60_000)],
      },
    ]);
    return id;
  }

  /** The challenge of that kind, removed as it is read; null when unknown, used (by another request too) or expired. */
  async takeChallenge(id: string | undefined, kind: Challenge["kind"]): Promise<Challenge | null> {
    if (!id) return null;
    const r = await this.db.first<{ challenge: string; kind: Challenge["kind"]; user_id: string | null; display_name: string | null; expires_at: string }>(
      "SELECT challenge, kind, user_id, display_name, expires_at FROM auth_challenges WHERE id = ?",
      [id],
    );
    // The delete decides who has it: of two requests that read the row, one alone removes it.
    const taken = (await this.db.run("DELETE FROM auth_challenges WHERE id = ?", [id])).changes === 1;
    if (!r || !taken || r.kind !== kind || r.expires_at < this.iso()) return null;
    return { challenge: r.challenge, kind: r.kind, userId: r.user_id, displayName: r.display_name };
  }

  /**
   * Keeps a passkey, and makes its account in the same write when `newName` is given. With `sessionToken`, only while that
   * session of the account is open, and false when it no longer is: the check is in the write itself, so a lost device
   * signed out meanwhile adds nothing.
   */
  async addPasskey(p: Omit<Passkey, "createdAt" | "lastUsedAt">, newName: string | null = null, sessionToken?: string): Promise<boolean> {
    const asked = sessionToken === undefined ? null : await sha256(sessionToken);
    const changes = await this.db.batch([
      ...(newName === null ? [] : [{ sql: "INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)", params: [p.userId, newName, this.iso()] }]),
      {
        sql: `INSERT INTO credentials (id, user_id, public_key, counter, transports, device_label, created_at) SELECT ?, ?, ?, ?, ?, ?, ?${asked === null ? "" : ` WHERE EXISTS (SELECT 1 FROM ${this.sessions} WHERE token_hash = ? AND user_id = ? AND expires_at > ?)`}`,
        params: [p.id, p.userId, p.publicKey, p.counter, JSON.stringify(p.transports), p.deviceLabel, this.iso(), ...(asked === null ? [] : [asked, p.userId, this.iso()])],
      },
    ]);
    return changes.at(-1) === 1;
  }

  async passkey(id: string): Promise<Passkey | null> {
    const r = await this.db.first<PasskeyRow>("SELECT * FROM credentials WHERE id = ?", [id]);
    return r ? toPasskey(r) : null;
  }

  async passkeysOf(userId: string): Promise<Passkey[]> {
    return (await this.db.all<PasskeyRow>("SELECT * FROM credentials WHERE user_id = ? ORDER BY created_at, rowid", [userId])).map(toPasskey);
  }

  async usePasskey(id: string, counter: number): Promise<void> {
    await this.db.run("UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?", [counter, this.iso(), id]);
  }

  /**
   * Takes a passkey off its account, for a lost device, and ends the account's sessions but the caller's. False when it is
   * the last one: the check is in the write itself, so two removals at once cannot both pass.
   */
  async removePasskey(userId: string, id: string, sessionToken: string | undefined): Promise<boolean> {
    const [gone] = await this.db.batch([
      { sql: "DELETE FROM credentials WHERE id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM credentials o WHERE o.user_id = credentials.user_id AND o.id <> credentials.id)", params: [id, userId] },
      {
        sql: `DELETE FROM ${this.sessions} WHERE user_id = ? AND token_hash <> ? AND NOT EXISTS (SELECT 1 FROM credentials WHERE id = ?)`,
        params: [userId, sessionToken ? await sha256(sessionToken) : "", id],
      },
    ]);
    return gone === 1;
  }

  /**
   * A new session: the token for the cookie (its hash alone is stored). With the passkey that signed in, only while the
   * account still has it, and null when it no longer does: the check is in the write itself, as in removePasskey, so of
   * a sign-in and a removal at once the removal always wins.
   */
  async openSession(userId: string): Promise<string>;
  async openSession(userId: string, passkeyId: string): Promise<string | null>;
  async openSession(userId: string, passkeyId?: string): Promise<string | null> {
    const token = randomToken();
    const [, opened] = await this.db.batch([
      { sql: `DELETE FROM ${this.sessions} WHERE expires_at < ?`, params: [this.iso()] },
      {
        sql: `INSERT INTO ${this.sessions} (token_hash, user_id, created_at, expires_at) SELECT ?, ?, ?, ?${passkeyId === undefined ? "" : " WHERE EXISTS (SELECT 1 FROM credentials WHERE id = ? AND user_id = ?)"}`,
        params: [await sha256(token), userId, this.iso(), this.iso(SESSION_DAYS * 86_400_000), ...(passkeyId === undefined ? [] : [passkeyId, userId])],
      },
    ]);
    return opened === 1 ? token : null;
  }

  /** The person of a session token, or null when unknown or ended. */
  async sessionUser(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    const r = await this.db.first<{ user_id: string; expires_at: string }>(`SELECT user_id, expires_at FROM ${this.sessions} WHERE token_hash = ?`, [await sha256(token)]);
    return r && r.expires_at > this.iso() ? r.user_id : null;
  }

  /** Ends every session of a person but the caller's; answers how many. */
  async closeOtherSessions(userId: string, token: string | undefined): Promise<number> {
    return (await this.db.run(`DELETE FROM ${this.sessions} WHERE user_id = ? AND token_hash <> ?`, [userId, token ? await sha256(token) : ""])).changes;
  }

  /** The person's open sessions, the newest first. */
  async sessionsOf(userId: string, token?: string): Promise<OpenSession[]> {
    const mine = token ? await sha256(token) : "";
    const device = this.trace ? `(SELECT device FROM auth_events e WHERE e.session = substr(s.token_hash, 1, ${SHOWN}) AND e.user_id = s.user_id ORDER BY e.id LIMIT 1)` : "NULL";
    const rows = await this.db.all<{ token_hash: string; created_at: string; expires_at: string; device: string | null }>(
      `SELECT token_hash, created_at, expires_at, ${device} AS device FROM ${this.sessions} s WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, rowid DESC`,
      [userId, this.iso()],
    );
    return rows.map((r) => ({ id: r.token_hash.slice(0, SHOWN), device: r.device, createdAt: r.created_at, expiresAt: r.expires_at, current: r.token_hash === mine }));
  }

  /** Ends one of the person's sessions, by its id in sessionsOf; false when they have none of that id. */
  async closeSessionOf(userId: string, id: string): Promise<boolean> {
    return (await this.db.run(`DELETE FROM ${this.sessions} WHERE user_id = ? AND substr(token_hash, 1, ${SHOWN}) = ?`, [userId, id])).changes > 0;
  }

  /** Notes an event, when the app keeps the trace. `token`: the session it opened. */
  async note(kind: EventKind, who: { userId?: string | null; device?: string | null; token?: string } = {}): Promise<void> {
    if (!this.trace) return;
    await this.db.batch([
      { sql: "DELETE FROM auth_events WHERE at < ?", params: [this.iso(-TRACE_DAYS * 86_400_000)] },
      {
        sql: "INSERT INTO auth_events (at, kind, user_id, device, session) VALUES (?, ?, ?, ?, ?)",
        params: [this.iso(), kind, who.userId ?? null, who.device ?? null, who.token ? (await sha256(who.token)).slice(0, SHOWN) : null],
      },
      {
        sql: `DELETE FROM auth_events WHERE kind LIKE 'refused-%' AND id NOT IN (SELECT id FROM auth_events WHERE kind LIKE 'refused-%' ORDER BY id DESC LIMIT ${TRACE_REFUSALS})`,
        params: [],
      },
    ]);
  }

  /** The last events, the newest first: a person's, or everybody's and the refusals for the app's owner. None without the trace. */
  async events({ userId, limit = 50 }: { userId?: string; limit?: number } = {}): Promise<SignInEvent[]> {
    if (!this.trace) return [];
    const rows = await this.db.all<{ at: string; kind: EventKind; user_id: string | null; device: string | null }>(
      `SELECT at, kind, user_id, device FROM auth_events ${userId === undefined ? "" : "WHERE user_id = ? "}ORDER BY id DESC LIMIT ?`,
      userId === undefined ? [limit] : [userId, limit],
    );
    return rows.map((r) => ({ at: r.at, kind: r.kind, userId: r.user_id, device: r.device }));
  }

  async closeSession(token: string | undefined): Promise<void> {
    if (token) await this.db.run(`DELETE FROM ${this.sessions} WHERE token_hash = ?`, [await sha256(token)]);
  }
}

/** The four calls of @simplewebauthn/server this piece makes: the app passes the module, a test passes its own. */
export interface WebAuthnLib {
  generateRegistrationOptions: typeof generateRegistrationOptions;
  verifyRegistrationResponse: typeof verifyRegistrationResponse;
  generateAuthenticationOptions: typeof generateAuthenticationOptions;
  verifyAuthenticationResponse: typeof verifyAuthenticationResponse;
}

/** What the routes answer when they refuse, in French; an app gives its own words, or another language. */
export const SIGN_IN_TEXTS = {
  body: "Un objet JSON est attendu.",
  name: "Donnez un nom de 1 à 60 caractères.",
  device: "Le nom de l'appareil fait 60 caractères au plus.",
  origin: "Origine refusée.",
  invite: "Code d'invitation incorrect.",
  signUpEnded: "Cette inscription a expiré : recommencez.",
  signInEnded: "Cette connexion a expiré : recommencez.",
  unchecked: "La clé d'accès n'a pas pu être vérifiée.",
  known: "Cette clé d'accès est déjà enregistrée.",
  unknown: "Clé d'accès inconnue.",
  unknownSession: "Cette session n'existe plus.",
  signedOut: "Connectez-vous.",
  lastPasskey: "C'est votre seule clé d'accès : ajoutez-en une autre avant de la retirer.",
};
export type SignInTexts = typeof SIGN_IN_TEXTS;

export interface PasskeyConfig {
  /** The page's origin, e.g. https://theatre.example.org. A passkey is bound to its host name for good. */
  origin: string;
  /** The app's name, as the device shows it beside the passkey. */
  name: string;
  /** The cookies' prefix, the app's own (behind HTTPS, after `__Host-`): apps on one host name share their cookies, whatever their port. */
  cookie: string;
  /** @simplewebauthn/server. */
  lib: WebAuthnLib;
  /** When set, a new account is made only with this code (the host's owner hands it out). */
  invite?: string;
  /** Called once a new account exists, its first passkey checked. */
  onNewUser?: (userId: string) => void | Promise<void>;
  texts?: Partial<SignInTexts>;
  newUserId?: () => string;
}

export interface PasskeyAuth {
  /** The /auth/* routes, their writes refused from any origin but the page's. */
  readonly routes: Hono;
  readonly origin: string;
  /** The signed-in person of a request, or null. */
  currentUser(c: Context): Promise<string | null>;
  /** Whether a write comes from the page's own origin: an app asks it for its own API's writes too. */
  sameOrigin(c: Context): boolean;
  /** Ends the caller's cookie (after the account's erasure). */
  forget(c: Context): void;

  // For another way in beside the passkey (./common.ts).
  /** The full name of one of its cookies: hostCookie's. */
  cookieName(name: string): string;
  readonly texts: SignInTexts;
  /** An id for a new account. */
  newUserId(): string;
  /** Whether a new account may be made with this code: true when the host asks none. */
  admits(invite: unknown): Promise<boolean>;
  /** Opens the session of a person already checked. `isNew`: their account was just made, so onNewUser is called first. */
  enter(c: Context, userId: string, options?: { isNew?: boolean }): Promise<void>;
}

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_TEXT = 60;
/** A passkey's id as its owner sees it: enough to name it among theirs. */
const shownId = (p: Passkey) => p.id.slice(0, 8);
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

export async function jsonBody(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await c.req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A text of the page: null when absent, undefined when it is not one of 1 to 60 characters. */
export function shortText(v: unknown): string | null | undefined {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t.length <= MAX_TEXT ? t : undefined;
}

/**
 * A cookie's name: behind HTTPS it starts with `__Host-`, which the browser takes only from this very host, by HTTPS and
 * for the whole site: neither a neighbour host name nor a plain http page can plant one.
 */
const hostCookie = (secure: boolean, prefix: string, name: string) => `${secure ? "__Host-" : ""}${prefix}_${name}`;

/** The family of the device a request comes from, or null when it is no browser this kit knows. */
const deviceFrom = (c: Context) => deviceOf(c.req.header("user-agent") ?? "", { pc: "PC Windows", other: "" }, 0) || null;

export function passkeyAuth(accounts: Accounts, cfg: PasskeyConfig): PasskeyAuth {
  const url = new URL(cfg.origin);
  if (url.origin !== cfg.origin) throw new Error(`passkeyAuth: origin is an origin and nothing after it, such as ${url.origin}`);
  if (!/^[a-z][a-z0-9_-]*$/.test(cfg.cookie)) throw new Error("passkeyAuth: cookie is a prefix of small letters, digits, - and _");
  const rpID = url.hostname;
  const secure = url.protocol === "https:";
  const { lib } = cfg;
  const say: SignInTexts = { ...SIGN_IN_TEXTS, ...cfg.texts };
  const newUserId = cfg.newUserId ?? (() => crypto.randomUUID());
  const cookieName = (name: string) => hostCookie(secure, cfg.cookie, name);
  const SESSION = cookieName("session");
  const CHALLENGE = cookieName("challenge");
  // `__Host-` is for the whole site; on http the cookie goes to the sign-in alone.
  const once = secure ? "/" : "/auth";
  const note = (c: Context, kind: EventKind, userId: string | null = null, token?: string) => accounts.note(kind, { userId, device: deviceFrom(c), token });
  const base = { httpOnly: true, secure } as const;

  const currentUser = (c: Context) => accounts.sessionUser(getCookie(c, SESSION));
  const sameOrigin = (c: Context) => c.req.header("origin") === cfg.origin;
  const forget = (c: Context) => void deleteCookie(c, SESSION, { path: "/", secure });
  const giveSession = async (c: Context, userId: string, kind: EventKind, token: string) => {
    await note(c, kind, userId, token);
    setCookie(c, SESSION, token, { ...base, path: "/", sameSite: "Lax", maxAge: SESSION_DAYS * 86_400 });
  };
  const putChallenge = async (c: Context, ch: Challenge) =>
    setCookie(c, CHALLENGE, await accounts.putChallenge(ch), { ...base, path: once, sameSite: "Strict", maxAge: CHALLENGE_MINUTES * 60 });
  const takeChallenge = (c: Context, kind: Challenge["kind"]) => {
    const id = getCookie(c, CHALLENGE);
    deleteCookie(c, CHALLENGE, { path: once, secure });
    return accounts.takeChallenge(id, kind);
  };
  // Their hashes are compared, so the time taken says nothing of the code.
  const admits = async (given: unknown) => !cfg.invite || (await sha256(typeof given === "string" ? given : "")) === (await sha256(cfg.invite));
  const enter: PasskeyAuth["enter"] = async (c, userId, { isNew = false } = {}) => {
    if (isNew) await cfg.onNewUser?.(userId);
    await giveSession(c, userId, isNew ? "sign-up" : "sign-in", await accounts.openSession(userId));
  };
  const userOut = async (id: string) => ({ id, displayName: await accounts.displayName(id) });

  const routes = new Hono();
  routes.use("/auth/*", async (c, next) => {
    if (WRITES.has(c.req.method) && !sameOrigin(c)) {
      await note(c, "refused-origin");
      return c.json({ error: say.origin }, 403);
    }
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  routes.post("/auth/register/options", async (c) => {
    const signedIn = await currentUser(c);
    const b = await jsonBody(c);
    if (!b) return c.json({ error: say.body, field: "body" }, 400);
    if (!signedIn && !(await admits(b.invite))) {
      await note(c, "refused-invite");
      return c.json({ error: say.invite, field: "invite" }, 403);
    }
    const name = signedIn ? await accounts.displayName(signedIn) : shortText(b.displayName);
    if (!name) return c.json({ error: say.name, field: "displayName" }, 400);
    const userId = signedIn ?? newUserId();
    const existing = signedIn ? await accounts.passkeysOf(signedIn) : [];
    const options = await lib.generateRegistrationOptions({
      rpName: cfg.name,
      rpID,
      // Apps on one machine share its name (https://<name>:<port>), and a device keeps one passkey for a name and a
      // user's handle: with the same handle, « local », a second app's passkey would erase the first's. So the handle
      // is of the app too, and so is the name the device lists it under.
      userName: `${name} (${cfg.name})`,
      userDisplayName: name,
      userID: new TextEncoder().encode(await sha256(`${cfg.cookie}:${userId}`)),
      attestationType: "none",
      // The passkey is the only proof asked, so the device checks its person; the verification below requires it too.
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports as never })),
    });
    await putChallenge(c, { challenge: options.challenge, kind: "register", userId, displayName: signedIn ? null : name });
    return c.json(options);
  });

  routes.post("/auth/register/verify", async (c) => {
    const b = await jsonBody(c);
    if (!b) return c.json({ error: say.body, field: "body" }, 400);
    const deviceLabel = shortText(b.deviceLabel);
    if (deviceLabel === undefined) return c.json({ error: say.device, field: "deviceLabel" }, 400);
    const ch = await takeChallenge(c, "register");
    if (!ch?.userId) return c.json({ error: say.signUpEnded }, 400);
    // One more passkey is for the account that asked it, still signed in.
    if (ch.displayName === null && (await currentUser(c)) !== ch.userId) return c.json({ error: say.signUpEnded }, 400);
    const result = await lib
      .verifyRegistrationResponse({ response: b.response as never, expectedChallenge: ch.challenge, expectedOrigin: cfg.origin, expectedRPID: rpID, requireUserVerification: true })
      .catch(() => null);
    if (!result?.verified || !result.registrationInfo) return c.json({ error: say.unchecked }, 400);
    const { credential } = result.registrationInfo;
    if (await accounts.passkey(credential.id)) return c.json({ error: say.known }, 409);
    const added = await accounts.addPasskey(
      { id: credential.id, userId: ch.userId, publicKey: toB64url(credential.publicKey), counter: credential.counter, transports: credential.transports ?? [], deviceLabel },
      ch.displayName,
      ch.displayName === null ? (getCookie(c, SESSION) ?? "") : undefined,
    );
    // Signed out from another device since the check above.
    if (!added) return c.json({ error: say.signUpEnded }, 400);
    if (ch.displayName !== null) await enter(c, ch.userId, { isNew: true });
    else await note(c, "passkey-added", ch.userId);
    return c.json({ user: await userOut(ch.userId) }, 201);
  });

  routes.post("/auth/login/options", async (c) => {
    const options = await lib.generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: [] });
    await putChallenge(c, { challenge: options.challenge, kind: "login", userId: null, displayName: null });
    return c.json(options);
  });

  routes.post("/auth/login/verify", async (c) => {
    const b = await jsonBody(c);
    if (!b) return c.json({ error: say.body, field: "body" }, 400);
    const ch = await takeChallenge(c, "login");
    if (!ch) return c.json({ error: say.signInEnded }, 400);
    const id = (b.response as { id?: unknown } | null | undefined)?.id;
    const pk = typeof id === "string" ? await accounts.passkey(id) : null;
    if (!pk) {
      await note(c, "refused-sign-in");
      return c.json({ error: say.unknown }, 401);
    }
    const result = await lib
      .verifyAuthenticationResponse({
        response: b.response as never,
        expectedChallenge: ch.challenge,
        expectedOrigin: cfg.origin,
        expectedRPID: rpID,
        credential: { id: pk.id, publicKey: fromB64url(pk.publicKey), counter: pk.counter, transports: pk.transports as never },
        requireUserVerification: true,
      })
      .catch(() => null);
    if (!result?.verified) {
      await note(c, "refused-sign-in", pk.userId);
      return c.json({ error: say.unchecked }, 401);
    }
    await accounts.usePasskey(pk.id, result.authenticationInfo.newCounter);
    const token = await accounts.openSession(pk.userId, pk.id);
    // Taken off the account from another device since it was read.
    if (!token) {
      await note(c, "refused-sign-in", pk.userId);
      return c.json({ error: say.unknown }, 401);
    }
    await giveSession(c, pk.userId, "sign-in", token);
    return c.json({ user: await userOut(pk.userId) });
  });

  routes.post("/auth/passkeys/remove", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    const id = (await jsonBody(c))?.id;
    const found = (await accounts.passkeysOf(userId)).filter((p) => shownId(p) === id);
    if (found.length !== 1) return c.json({ error: say.unknown }, 404);
    if (!(await accounts.removePasskey(userId, found[0]!.id, getCookie(c, SESSION)))) return c.json({ error: say.lastPasskey }, 409);
    await note(c, "passkey-removed", userId);
    return c.json({ removed: id });
  });

  routes.post("/auth/logout", async (c) => {
    const userId = await currentUser(c);
    if (userId) await note(c, "sign-out", userId);
    await accounts.closeSession(getCookie(c, SESSION));
    forget(c);
    return c.body(null, 204);
  });

  routes.post("/auth/logout/others", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    const ended = await accounts.closeOtherSessions(userId, getCookie(c, SESSION));
    if (ended) await note(c, "sessions-closed", userId);
    return c.json({ ended });
  });

  routes.get("/auth/sessions", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    return c.json({ sessions: await accounts.sessionsOf(userId, getCookie(c, SESSION)) });
  });

  routes.post("/auth/sessions/close", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    const id = (await jsonBody(c))?.id;
    if (typeof id !== "string" || !(await accounts.closeSessionOf(userId, id))) return c.json({ error: say.unknownSession }, 404);
    await note(c, "sessions-closed", userId);
    return c.json({ closed: id });
  });

  routes.get("/auth/events", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    return c.json({ events: (await accounts.events({ userId })).map(({ at, kind, device }) => ({ at, kind, device })) });
  });

  routes.get("/auth/me", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ mode: "passkey", user: null }, 401);
    const passkeys = (await accounts.passkeysOf(userId)).map((p) => ({ id: shownId(p), deviceLabel: p.deviceLabel, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt }));
    return c.json({ mode: "passkey", user: await userOut(userId), passkeys });
  });

  routes.get("/auth/mode", (c) => c.json({ mode: "passkey", invite: Boolean(cfg.invite) }));

  return { routes, origin: cfg.origin, currentUser, sameOrigin, forget, cookieName, texts: say, newUserId, admits, enter };
}
