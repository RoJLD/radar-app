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
//   GET  /auth/kept                                      what is kept of somebody and how long, signed in or not
//   GET  /auth/events                                    the account's last events, when the app keeps the trace
//   POST /auth/logout/others                            every other session of the account ended: {ended}
//   POST /auth/recheck/options, /verify {response}       with `care`: the signed-in person checked again by their passkey
//   GET  /auth/invitations                              with `invitations`: {may, invitations?}, who may invite sees them
//   POST /auth/invitations         {name}                a code for one person, once, seven days: {code, invitation}
//   POST /auth/invitations/withdraw {id}
//   POST /auth/recovery                                 with `recovery`: a new code to note, in place of the former: {code}
//   POST /auth/recover/options  {code}                   every passkey lost: the code opens the making of another
//   POST /auth/recover/verify   {code, response, deviceLabel?}   {user, recovery, until}: signed in, a new code, held until
//   POST /auth/recover/undo                              « this was not me »: what the code let in is put out: {recovery}
//   GET  /auth/me                                        {mode, user, passkeys, recovery?}; 401 signed out
//   GET  /auth/mode                                      {mode, invite}: whether a new account needs a code
//
// The app gives the WebAuthn library, so an app with no sign-in installs none. No Node import: Workers too.
import type { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { deviceLabel as deviceOf } from "../client/passkey.js";
import type { SqlDb } from "../store/db.ts";
import type { Invitations } from "./invitations.ts";
import { randomToken, sha256, toB64url } from "./random.ts";
import { codeWrites, HOLD_DAYS, newRecoveryCode, recoveryHash } from "./recovery.ts";

export { randomToken, sha256 } from "./random.ts";
export * from "./invitations.ts";
export { drawRescue, HOLD_DAYS, newRecoveryCode, RECOVERY_MIGRATION, RESCUE_MINUTES } from "./recovery.ts";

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

/** What `care` keeps of the sessions: the app's migration, after ACCOUNTS_MIGRATION. */
export const SESSION_CARE_MIGRATION = `-- The care of the sessions (@hub/web-kit/accounts, care): when each was last used and its person last checked by their
-- passkey, and the devices an account came from, by the hash of a cookie, so that a new one is told.
CREATE TABLE IF NOT EXISTS auth_session_care (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  seen_at TEXT NOT NULL,
  checked_at TEXT
);

CREATE TABLE IF NOT EXISTS auth_devices (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL,
  since TEXT NOT NULL,
  PRIMARY KEY (user_id, device_hash)
);
`;

/** What `care` asks by default: a session unused that long ends; a check by passkey is good that long. */
export const IDLE_DAYS = 14;
export const FRESH_MINUTES = 5;

/** What is told of a new way into an account. */
export interface NewWay {
  userId: string;
  /** "recovered": entered with the recovery code. Everybody the person can be told by should hear of that one. */
  kind: "sign-in" | "passkey-added" | "recovered";
  /** The family of the device (« Android »), or null. */
  device: string | null;
}

export interface SessionCare {
  /** The days without use after which a session ends: IDLE_DAYS by default. */
  idleDays?: number;
  /** How long a check by passkey is good before a serious act: FRESH_MINUTES by default. */
  freshMinutes?: number;
  /** Told when an account is entered from a device it never came from or with its recovery code, or gets one more passkey. The app sends it to that person. */
  tell?: (way: NewWay) => unknown;
}

/** How long an event is kept, and how many refusals at most. */
export const TRACE_DAYS = 90;
export const TRACE_REFUSALS = 500;
/** The refusals within an hour that the alarm finds unusual. */
export const ALARM_REFUSALS = 20;

export type EventKind =
  | "sign-up" | "sign-in" | "sign-out" | "sessions-closed" | "passkey-added" | "passkey-removed"
  | "recovered" | "recovery-drawn" | "recovery-undone" | "refused-recovery"
  | "refused-sign-in" | "refused-invite" | "refused-origin" | "refused-too-many"
  | "alarm";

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
  /** The name of the account to make; null when the passkey is one more for an account that exists; RECOVERS when a code asked it. */
  displayName: string | null;
}

/** In a challenge, in the place of a name: no account has an empty one. */
const RECOVERS = "";

/** What a person is shown of their recovery. */
export interface RecoveryState {
  /** When their code was drawn; null when they have none. */
  drawnAt: string | null;
  /** This session came in by a code: until when it may neither erase nor take a passkey off. */
  until: string | null;
  /** Somebody else came in by the code, and can still be put out: when, and until when they are held. */
  entered: { at: string; until: string } | null;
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
  /** Keeps the trace of sign-ins and refusals (SIGN_IN_TRACE_MIGRATION): off by default. `{ days }`: how long, 1 to 365; TRACE_DAYS with `true`. */
  trace?: boolean | { days: number };
  /** Tells the app's owner of an unusual number of refusals, whoever they come from. Needs the trace, which counts them. */
  alarm?: SignInAlarm;
  /**
   * The id under which the app wrote before it had accounts (« local »): this computer's own row, not somebody's account. It is
   * neither counted nor taken for the first. Leave it out where that row is the owner's account (the opening setting's).
   */
  localUser?: string;
  /** Ends the sessions nobody uses, asks the passkey again before a serious act, tells of a new device (SESSION_CARE_MIGRATION): off by default. */
  care?: SessionCare;
  /**
   * The way back in when every passkey is lost (RECOVERY_MIGRATION, ./recovery.ts): off by default. Needs `care`, whose `tell`
   * says it to the person. `holdDays`: how long what came in by a code is held, HOLD_DAYS with `true`.
   */
  recovery?: boolean | { holdDays: number };
}

export interface SignInAlarm {
  /**
   * Called with the refusals of the last hour: once, then not again for `quietHours`. The app sends it where its owner
   * reads (../alerts). What it throws changes nothing to the answer.
   */
  tell: (refusals: number) => unknown;
  /** The refusals within an hour that are unusual: 20 by default. A client stopped by the rate limit is, at once. */
  max?: number;
  /** 6 by default. */
  quietHours?: number;
}

/** What an app keeps of people that the sign-in cannot know. */
export interface KeptSaid {
  /** How long a copy of the data is kept, so how long what was erased is still in one. 14 with the kit's own copies. */
  copyDays?: number;
  /** The app's own sentences, as they are shown: « Les repas et leurs photos, jusqu'à leur suppression. » */
  more?: string[];
}

/** A session's id as its owner sees it. */
const SHOWN = 12;

/** The accounts' rows: people, passkeys, sessions, pending challenges. */
export class Accounts {
  private readonly db: SqlDb;
  private readonly now: () => Date;
  private readonly sessions: string;
  private readonly trace: boolean;
  private readonly traceDays: number;
  private readonly alarm: SignInAlarm | undefined;
  private readonly localUser: string;
  readonly care: SessionCare | undefined;
  /** The days a recovery is held; null when the app has none. */
  readonly holdDays: number | null;

  constructor(db: SqlDb, options: AccountsOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => new Date());
    this.sessions = options.sessions === "sessions" ? "sessions" : "auth_sessions";
    this.trace = Boolean(options.trace);
    this.traceDays = typeof options.trace === "object" ? options.trace.days : TRACE_DAYS;
    if (!(Number.isInteger(this.traceDays) && this.traceDays >= 1 && this.traceDays <= 365)) throw new Error("Accounts: the trace is kept 1 to 365 days");
    this.alarm = options.alarm;
    this.localUser = options.localUser ?? "";
    this.care = options.care;
    if (this.care && !((this.care.idleDays ?? IDLE_DAYS) > 0 && (this.care.freshMinutes ?? FRESH_MINUTES) > 0)) throw new Error("Accounts: care's idleDays and freshMinutes are above 0");
    this.holdDays = !options.recovery ? null : options.recovery === true ? HOLD_DAYS : options.recovery.holdDays;
    if (this.holdDays !== null && !(this.holdDays >= 1)) throw new Error("Accounts: a recovery is held 1 day at least");
    if (this.holdDays !== null && !this.care) throw new Error("Accounts: recovery needs care, which tells the person and asks their passkey again");
    if (this.alarm && !this.trace) throw new Error("Accounts: the alarm counts what the trace keeps: trace: true");
    if (this.alarm && !((this.alarm.max ?? ALARM_REFUSALS) >= 1 && (this.alarm.max ?? ALARM_REFUSALS) <= TRACE_REFUSALS)) throw new Error(`Accounts: the alarm's max is from 1 to ${TRACE_REFUSALS}, what the trace keeps`);
  }

  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  async displayName(userId: string): Promise<string | null> {
    return (await this.db.first<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", [userId]))?.display_name ?? null;
  }

  /** The account made first, its host's own in an app that one person starts; null when there is none. */
  async firstUser(): Promise<string | null> {
    return (await this.db.first<{ id: string }>("SELECT id FROM users WHERE id <> ? ORDER BY created_at, rowid LIMIT 1", [this.localUser]))?.id ?? null;
  }

  /** How many accounts the host has. */
  async count(): Promise<number> {
    return (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE id <> ?", [this.localUser]))!.n;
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
      // One more passkey made by somebody a code let in is held as they are.
      ...(asked === null || this.holdDays === null ? [] : [{
        sql: "INSERT INTO auth_holds (id, user_id, since, until) SELECT k.id, h.user_id, h.since, h.until FROM auth_holds h JOIN credentials k ON k.user_id = h.user_id WHERE h.id = ? AND h.until > ? AND k.id = ?",
        params: [asked, this.iso(), p.id],
      }]),
    ]);
    return changes[newName === null ? 0 : 1] === 1;
  }

  /** A new code for the person, in place of theirs: shown once, its hash alone is kept. */
  async drawRecovery(userId: string): Promise<string> {
    const code = newRecoveryCode();
    await this.db.batch(codeWrites(userId, (await recoveryHash(code))!, this.iso()));
    return code;
  }

  /** The account a code opens, or null; nothing is used up. */
  async recoveryOf(code: unknown): Promise<string | null> {
    const hash = this.holdDays === null ? null : await recoveryHash(code);
    if (!hash) return null;
    return (await this.db.first<{ user_id: string }>("SELECT user_id FROM auth_recovery WHERE code_hash = ? AND (expires_at IS NULL OR expires_at > ?)", [hash, this.iso()]))?.user_id ?? null;
  }

  /**
   * Uses a code up: the new passkey is kept and held, every session of the account ends, and another code takes its place, all in
   * one write that the code itself decides; so of two uses at once one alone passes. Null when it no longer opened anything.
   */
  async recover(code: unknown, p: Omit<Passkey, "createdAt" | "lastUsedAt">): Promise<{ token: string; recovery: string; until: string } | null> {
    const hash = await recoveryHash(code);
    if (!hash || this.holdDays === null) return null;
    const next = newRecoveryCode(), token = randomToken(), session = await sha256(token);
    const now = this.iso(), until = this.iso(this.holdDays * 86_400_000);
    const made = "EXISTS (SELECT 1 FROM credentials WHERE id = ? AND user_id = ?)", mine = [p.id, p.userId];
    const [kept] = await this.db.batch([
      {
        sql: `INSERT INTO credentials (id, user_id, public_key, counter, transports, device_label, created_at) SELECT ?, ?, ?, ?, ?, ?, ?
              WHERE EXISTS (SELECT 1 FROM auth_recovery WHERE code_hash = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?))`,
        params: [p.id, p.userId, p.publicKey, p.counter, JSON.stringify(p.transports), p.deviceLabel, now, hash, p.userId, now],
      },
      { sql: `DELETE FROM ${this.sessions} WHERE user_id = ? AND ${made}`, params: [p.userId, ...mine] },
      { sql: `INSERT INTO ${this.sessions} (token_hash, user_id, created_at, expires_at) SELECT ?, ?, ?, ? WHERE ${made}`, params: [session, p.userId, now, this.iso(SESSION_DAYS * 86_400_000), ...mine] },
      { sql: `INSERT INTO auth_session_care (token_hash, user_id, seen_at, checked_at) SELECT ?, ?, ?, ? WHERE ${made}`, params: [session, p.userId, now, now, ...mine] },
      ...[p.id, session].map((id) => ({ sql: `INSERT INTO auth_holds (id, user_id, since, until) SELECT ?, ?, ?, ? WHERE ${made}`, params: [id, p.userId, now, until, ...mine] })),
      ...codeWrites(p.userId, (await recoveryHash(next))!, now, made, mine),
    ]);
    return kept === 1 ? { token, recovery: next, until } : null;
  }

  /** Until when this session is held, as one a recovery code let in; null for any other. */
  async heldUntil(token: string | undefined): Promise<string | null> {
    if (this.holdDays === null || !token) return null;
    return (await this.db.first<{ until: string }>("SELECT until FROM auth_holds WHERE id = ? AND until > ?", [await sha256(token), this.iso()]))?.until ?? null;
  }

  async recoveryState(userId: string, token: string | undefined): Promise<RecoveryState> {
    const until = await this.heldUntil(token);
    const code = await this.db.first<{ created_at: string }>("SELECT created_at FROM auth_recovery WHERE user_id = ? AND expires_at IS NULL", [userId]);
    const entered = until ? null : await this.db.first<{ at: string; until: string }>("SELECT since AS at, until FROM auth_holds WHERE user_id = ? AND until > ? AND id IN (SELECT id FROM credentials WHERE user_id = ?) ORDER BY since DESC LIMIT 1", [userId, this.iso(), userId]);
    return { drawnAt: code?.created_at ?? null, until, entered };
  }

  /**
   * Puts out whoever a code let in: the passkeys it gave, every session but the caller's, and the code they were shown. Answers
   * another code for the person; null when nobody is held, or when the caller is the one who is: the check is in the write itself.
   */
  async undoRecovery(userId: string, token: string): Promise<string | null> {
    if (this.holdDays === null) return null;
    const code = newRecoveryCode(), mine = await sha256(token), now = this.iso();
    const may = "EXISTS (SELECT 1 FROM auth_holds WHERE user_id = ? AND until > ?) AND NOT EXISTS (SELECT 1 FROM auth_holds WHERE id = ? AND until > ?)", asked = [userId, now, mine, now];
    const changes = await this.db.batch([
      ...codeWrites(userId, (await recoveryHash(code))!, now, may, asked),
      { sql: `DELETE FROM ${this.sessions} WHERE user_id = ? AND token_hash <> ? AND ${may}`, params: [userId, mine, ...asked] },
      { sql: `DELETE FROM credentials WHERE user_id = ? AND id IN (SELECT id FROM auth_holds WHERE user_id = ? AND until > ?) AND ${may}`, params: [userId, userId, now, ...asked] },
      { sql: "DELETE FROM auth_holds WHERE user_id = ? AND until > ? AND NOT EXISTS (SELECT 1 FROM auth_holds WHERE id = ? AND until > ?)", params: [userId, now, mine, now] },
    ]);
    return changes[1] === 1 ? code : null;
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
      // A passkey that came by a code goes with the code its holder was shown, however long ago it was.
      ...(this.holdDays === null ? [] : [
        { sql: "DELETE FROM auth_recovery WHERE user_id = ? AND EXISTS (SELECT 1 FROM auth_holds WHERE id = ? AND user_id = ?) AND NOT EXISTS (SELECT 1 FROM credentials WHERE id = ?)", params: [userId, id, userId, id] },
      ]),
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
    if (opened !== 1) return null;
    if (this.holdDays !== null && passkeyId !== undefined) await this.holdAs(token, passkeyId);
    if (this.care) {
      await this.db.batch([
        { sql: `DELETE FROM auth_session_care WHERE token_hash NOT IN (SELECT token_hash FROM ${this.sessions})`, params: [] },
        { sql: "INSERT INTO auth_session_care (token_hash, user_id, seen_at, checked_at) VALUES (?, ?, ?, ?)", params: [await sha256(token), userId, this.iso(), passkeyId === undefined ? null : this.iso()] },
      ]);
    }
    return token;
  }

  /** Holds a session as the passkey that opened or checked it is, when that one came by a recovery code. */
  async holdAs(token: string, passkeyId: string): Promise<void> {
    if (this.holdDays === null) return;
    await this.db.run("INSERT INTO auth_holds (id, user_id, since, until) SELECT ?, user_id, since, until FROM auth_holds WHERE id = ? AND until > ? ON CONFLICT (id) DO UPDATE SET until = max(until, excluded.until)", [await sha256(token), passkeyId, this.iso()]);
  }

  /** Notes that the session's person was just checked by their passkey. */
  async checked(token: string): Promise<void> {
    const hash = await sha256(token);
    await this.db.run(
      `INSERT INTO auth_session_care (token_hash, user_id, seen_at, checked_at) SELECT token_hash, user_id, ?, ? FROM ${this.sessions} WHERE token_hash = ?
       ON CONFLICT (token_hash) DO UPDATE SET checked_at = excluded.checked_at, seen_at = excluded.seen_at`,
      [this.iso(), this.iso(), hash],
    );
  }

  /** Whether the session's person was checked by their passkey in the last minutes. */
  async freshlyChecked(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const since = this.iso(-(this.care?.freshMinutes ?? FRESH_MINUTES) * 60_000);
    return Boolean(await this.db.first("SELECT 1 AS x FROM auth_session_care WHERE token_hash = ? AND checked_at > ?", [await sha256(token), since]));
  }

  /** Keeps a device of the account, by its cookie; whether it is a new one. */
  async knowDevice(userId: string, cookie: string): Promise<boolean> {
    return (await this.db.run("INSERT INTO auth_devices (user_id, device_hash, since) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [userId, await sha256(cookie), this.iso()])).changes === 1;
  }

  /** The person of a session token, or null when unknown or ended. */
  async sessionUser(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    const hash = await sha256(token);
    const r = await this.db.first<{ user_id: string; created_at: string; expires_at: string }>(`SELECT user_id, created_at, expires_at FROM ${this.sessions} WHERE token_hash = ?`, [hash]);
    if (!r || r.expires_at <= this.iso()) return null;
    if (!this.care) return r.user_id;
    const seen = (await this.db.first<{ seen_at: string }>("SELECT seen_at FROM auth_session_care WHERE token_hash = ?", [hash]))?.seen_at;
    // A session from before the care is not ended by it: it is seen from now on.
    if (seen !== undefined && seen <= this.iso(-(this.care.idleDays ?? IDLE_DAYS) * 86_400_000)) {
      await this.closeSession(token);
      return null;
    }
    // Written once an hour at most: a read stays a read.
    if (seen === undefined || seen <= this.iso(-3_600_000)) {
      await this.db.run("INSERT INTO auth_session_care (token_hash, user_id, seen_at) VALUES (?, ?, ?) ON CONFLICT (token_hash) DO UPDATE SET seen_at = excluded.seen_at", [hash, r.user_id, this.iso()]);
    }
    return r.user_id;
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
      { sql: "DELETE FROM auth_events WHERE at < ?", params: [this.iso(-this.traceDays * 86_400_000)] },
      {
        sql: "INSERT INTO auth_events (at, kind, user_id, device, session) VALUES (?, ?, ?, ?, ?)",
        params: [this.iso(), kind, who.userId ?? null, who.device ?? null, who.token ? (await sha256(who.token)).slice(0, SHOWN) : null],
      },
      {
        sql: `DELETE FROM auth_events WHERE kind LIKE 'refused-%' AND id NOT IN (SELECT id FROM auth_events WHERE kind LIKE 'refused-%' ORDER BY id DESC LIMIT ${TRACE_REFUSALS})`,
        params: [],
      },
    ]);
    if (this.alarm && kind.startsWith("refused-")) await this.ring(this.alarm, kind);
  }

  /** Tells the owner when the last hour's refusals are unusual. The write decides, so of two copies of the app one tells. */
  private async ring({ tell, max = ALARM_REFUSALS, quietHours = 6 }: SignInAlarm, kind: EventKind): Promise<void> {
    const hour = this.iso(-3_600_000);
    const { changes } = await this.db.run(
      `INSERT INTO auth_events (at, kind) SELECT ?, 'alarm' WHERE NOT EXISTS (SELECT 1 FROM auth_events WHERE kind = 'alarm' AND at > ?)
       AND (SELECT COUNT(*) FROM auth_events WHERE kind LIKE 'refused-%' AND at > ?) >= ?`,
      [this.iso(), this.iso(-quietHours * 3_600_000), hour, kind === "refused-too-many" ? 1 : max],
    );
    if (!changes) return;
    const { n } = (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM auth_events WHERE kind LIKE 'refused-%' AND at > ?", [hour]))!;
    try {
      await tell(n);
    } catch {
      // The trace has it; the visitor's answer does not change.
    }
  }

  /**
   * Erases what is past its time: the events, the sessions, the challenges. A new event or session does so too, but an app
   * nobody comes to has none, and would keep the old ones. tidyHourly() calls it on Node; the sign-in's own routes, once an
   * hour at most, wherever the app runs; on Cloudflare, an app nobody opens needs its scheduled() to call it.
   */
  async tidy(): Promise<void> {
    await this.db.batch([
      ...(this.trace ? [{ sql: "DELETE FROM auth_events WHERE at < ?", params: [this.iso(-this.traceDays * 86_400_000)] }] : []),
      { sql: `DELETE FROM ${this.sessions} WHERE expires_at < ?`, params: [this.iso()] },
      ...(this.care
        ? [
            { sql: `DELETE FROM ${this.sessions} WHERE token_hash IN (SELECT token_hash FROM auth_session_care WHERE seen_at <= ?)`, params: [this.iso(-(this.care.idleDays ?? IDLE_DAYS) * 86_400_000)] },
            { sql: `DELETE FROM auth_session_care WHERE token_hash NOT IN (SELECT token_hash FROM ${this.sessions})`, params: [] },
          ]
        : []),
      { sql: "DELETE FROM auth_challenges WHERE expires_at < ?", params: [this.iso()] },
      ...(this.holdDays === null
        ? []
        : [
            { sql: "DELETE FROM auth_recovery WHERE expires_at <= ?", params: [this.iso()] },
            // A passkey's row stays as long as it: it says the passkey came by a code.
            { sql: `DELETE FROM auth_holds WHERE id NOT IN (SELECT id FROM credentials) AND id NOT IN (SELECT token_hash FROM ${this.sessions})`, params: [] },
          ]),
    ]);
    this.#tidied = this.now().getTime();
  }
  #tidied = 0;
  /** tidy(), unless this copy of the app did within the hour. */
  async tidyIfDue(): Promise<void> {
    if (this.now().getTime() - this.#tidied >= 3_600_000) await this.tidy();
  }

  /** What this piece keeps of somebody, and how long, in days; null for what the app does not keep. */
  kept(): { sessionDays: number; idleDays: number | null; traceDays: number | null; recovery?: true } {
    return { sessionDays: SESSION_DAYS, idleDays: this.care ? (this.care.idleDays ?? IDLE_DAYS) : null, traceDays: this.trace ? this.traceDays : null, ...(this.holdDays === null ? {} : { recovery: true as const }) };
  }

  /** The last events, the newest first: a person's, or everybody's and the refusals for the app's owner. None without the trace. */
  async events({ userId, limit = 50 }: { userId?: string; limit?: number } = {}): Promise<SignInEvent[]> {
    if (!this.trace) return [];
    const rows = await this.db.all<{ at: string; kind: EventKind; user_id: string | null; device: string | null }>(
      `SELECT at, kind, user_id, device FROM auth_events WHERE at >= ? ${userId === undefined ? "" : "AND user_id = ? "}ORDER BY id DESC LIMIT ?`,
      [this.iso(-this.traceDays * 86_400_000), ...(userId === undefined ? [] : [userId]), limit],
    );
    return rows.map((r) => ({ at: r.at, kind: r.kind, userId: r.user_id, device: r.device }));
  }

  async closeSession(token: string | undefined): Promise<void> {
    if (token) await this.db.run(`DELETE FROM ${this.sessions} WHERE token_hash = ?`, [await sha256(token)]);
  }
}

/** On Node: tidy() now and every hour, for as long as the app runs; it keeps no process alive. Answers how to stop. createOpening does it. */
export function tidyHourly(accounts: Accounts, say: (line: string) => void = console.warn): () => void {
  // Workers have no clock of their own between two requests: the sign-in's routes and scheduled() do it there.
  if (globalThis.navigator?.userAgent === "Cloudflare-Workers") return () => undefined;
  let said = false;
  const work = () => void accounts.tidy().catch((e: unknown) => {
    if (!said) say(`sign-in: what is past its time could not be erased, tried again every hour: ${(e as Error).message}`);
    said = true;
  });
  work();
  const timer = setInterval(work, 3_600_000) as unknown as { unref?: () => void };
  timer.unref?.();
  return () => clearInterval(timer as unknown as number);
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
  recheck: "Confirmez que c'est vous, avec votre clé d'accès.",
  mayNotInvite: "Seule la personne qui tient l'app peut inviter.",
  unknownInvitation: "Cette invitation n'existe plus.",
  recovery: "Ce code de secours n'est pas le bon, ou il a déjà servi.",
  held: "Ce compte vient d'être retrouvé avec son code de secours : pour protéger la personne à qui il est, cela reste bloqué pendant {days} jours.",
  nobodyHeld: "Personne n'est entré avec le code de secours ces derniers jours.",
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
  /**
   * When set, a new account is made only with this code (the host's owner hands it out). It serves everybody, for as long as
   * it is there: with `invitations`, it makes the first account alone.
   */
  invite?: string;
  /** What the app says it keeps, beside this piece's own (GET /auth/kept, shown by the account panel). */
  kept?: KeptSaid;
  /** Each new account needs an invitation of its own, which serves once and ends by itself (./invitations.ts). */
  invitations?: Invitations;
  /**
   * With `invitations` and no `invite`: the first account is whoever comes first, with no code. For a server its owner alone
   * reaches until then; on a public address, set `invite`.
   */
  firstFree?: boolean;
  /** Who may invite: the account made first by default. */
  mayInvite?: (userId: string) => boolean | Promise<boolean>;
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
  /** Whether a new account, `userId`, may be made with this code: true when the host asks none. */
  admits(invite: unknown, userId?: string): Promise<boolean>;
  /** Uses the invitation of an account about to be made; false when it no longer opens anything. */
  takesIn(userId: string): Promise<boolean>;
  /**
   * Before a serious act (take everything out, erase, change who gets in): null to go on, or the answer to give, which the page's
   * `signIn.sure()` turns into a check by passkey. Always null without `care`, over http (this computer alone), and for an
   * account that has no passkey yet.
   *
   * `forGood`: an act nobody can take back, or that gives another way in (erase the account, take somebody off). It is then also refused,
   * `code: "held"`, to whoever came in by a recovery code less than HOLD_DAYS ago. With `recovery`, an app that erases an account must say it.
   */
  unsure(c: Context, act?: { forGood?: boolean }): Promise<Response | null>;
  /** The refusal of `forGood` alone, with no passkey asked: for an act that gives another way into the account. Null for everybody else. */
  held(c: Context): Promise<Response | null>;
  /**
   * Opens the session of a person already checked. `isNew`: their account was just made, so onNewUser is called first. `sure`: what let
   * them in is as good as their passkey (a key of one use), so one that replaces a lost one can be made at once.
   */
  enter(c: Context, userId: string, options?: { isNew?: boolean; sure?: boolean }): Promise<void>;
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
  const DEVICE = cookieName("device");
  /** Tells of a new way in, after the answer: it waits for nobody's server. */
  const tellOf = (c: Context, way: NewWay) => {
    const told = (async () => accounts.care?.tell?.(way))().catch(() => undefined);
    try {
      c.executionCtx.waitUntil(told); // Workers end with the answer otherwise
    } catch {
      // On Node there is none, and none is needed.
    }
  };
  const held: PasskeyAuth["held"] = async (c) => {
    const until = await accounts.heldUntil(getCookie(c, SESSION));
    return until ? c.json({ error: say.held.replace("{days}", String(accounts.holdDays)), code: "held", until }, 403) : null;
  };
  const unsure: PasskeyAuth["unsure"] = async (c, { forGood = false } = {}) => {
    const no = forGood ? await held(c) : null;
    if (no) return no;
    if (!accounts.care || !secure || (await accounts.freshlyChecked(getCookie(c, SESSION)))) return null;
    const userId = await currentUser(c);
    if (userId && !(await accounts.passkeysOf(userId)).length) return null;
    return c.json({ error: say.recheck, code: "recheck" }, 403);
  };
  const giveSession = async (c: Context, userId: string, kind: EventKind, token: string) => {
    await note(c, kind, userId, token);
    if (accounts.care) {
      const device = getCookie(c, DEVICE) ?? randomToken();
      setCookie(c, DEVICE, device, { ...base, path: "/", sameSite: "Lax", maxAge: 400 * 86_400 });
      if ((await accounts.knowDevice(userId, device)) && kind === "sign-in") tellOf(c, { userId, kind, device: deviceFrom(c) });
    }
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
  const sharedCode = async (given: unknown) => (await sha256(typeof given === "string" ? given : "")) === (await sha256(cfg.invite!));
  const { invitations } = cfg;
  /** Nobody is here yet, and the first to come needs no code. */
  const freeNow = async () => Boolean(cfg.firstFree) && !cfg.invite && (await accounts.count()) === 0;
  const admits: PasskeyAuth["admits"] = async (given, userId = "") => {
    if (!invitations) return !cfg.invite || sharedCode(given);
    if (await freeNow()) return true;
    if (cfg.invite && (await sharedCode(given))) return (await accounts.count()) === 0;
    return invitations.hold(given, userId);
  };
  // With no account yet, the shared code alone, or `firstFree`, let them come this far.
  const takesIn: PasskeyAuth["takesIn"] = async (userId) => !invitations || (await invitations.use(userId)) || (Boolean(cfg.invite) && (await accounts.count()) === 0) || (await freeNow());
  const mayInvite = async (userId: string) => (cfg.mayInvite ? cfg.mayInvite(userId) : (await accounts.firstUser()) === userId);
  const enter: PasskeyAuth["enter"] = async (c, userId, { isNew = false, sure = isNew } = {}) => {
    if (isNew) await cfg.onNewUser?.(userId);
    const token = await accounts.openSession(userId);
    if (sure && accounts.care) await accounts.checked(token);
    await giveSession(c, userId, isNew ? "sign-up" : "sign-in", token);
  };
  const userOut = async (id: string) => ({ id, displayName: await accounts.displayName(id) });

  const routes = new Hono();
  routes.use("/auth/*", async (c, next) => {
    if (WRITES.has(c.req.method) && !sameOrigin(c)) {
      await note(c, "refused-origin");
      return c.json({ error: say.origin }, 403);
    }
    await accounts.tidyIfDue().catch(() => undefined); // a sign-in never fails for it: the next hour tries again
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  /** What the device is asked to make a passkey from. */
  const creation = async (userId: string, name: string, existing: Passkey[]) => {
    return lib.generateRegistrationOptions({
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
  };

  routes.post("/auth/register/options", async (c) => {
    const signedIn = await currentUser(c);
    const b = await jsonBody(c);
    if (!b) return c.json({ error: say.body, field: "body" }, 400);
    // An invitation is held for the account it makes, so that account's id comes first.
    const held = !signedIn && invitations ? newUserId() : undefined;
    if (!signedIn && !(await admits(b.invite, held))) {
      await note(c, "refused-invite");
      return c.json({ error: say.invite, field: "invite" }, 403);
    }
    const no = signedIn ? await unsure(c) : null;
    if (no) return no;
    const name = signedIn ? await accounts.displayName(signedIn) : shortText(b.displayName);
    if (!name) return c.json({ error: say.name, field: "displayName" }, 400);
    const userId = signedIn ?? held ?? newUserId();
    const existing = signedIn ? await accounts.passkeysOf(signedIn) : [];
    const options = await creation(userId, name, existing);
    await putChallenge(c, { challenge: options.challenge, kind: "register", userId, displayName: signedIn ? null : name });
    return c.json(options);
  });

  /** The passkey a device just made, checked; null when it is not one for this challenge and this page. */
  const attested = async (response: unknown, challenge: string) => {
    const result = await lib
      .verifyRegistrationResponse({ response: response as never, expectedChallenge: challenge, expectedOrigin: cfg.origin, expectedRPID: rpID, requireUserVerification: true })
      .catch(() => null);
    if (!result?.verified || !result.registrationInfo) return null;
    const { credential } = result.registrationInfo;
    return { id: credential.id, publicKey: toB64url(credential.publicKey), counter: credential.counter, transports: (credential.transports ?? []) as string[] };
  };

  routes.post("/auth/register/verify", async (c) => {
    const b = await jsonBody(c);
    if (!b) return c.json({ error: say.body, field: "body" }, 400);
    const deviceLabel = shortText(b.deviceLabel);
    if (deviceLabel === undefined) return c.json({ error: say.device, field: "deviceLabel" }, 400);
    const ch = await takeChallenge(c, "register");
    if (!ch?.userId) return c.json({ error: say.signUpEnded }, 400);
    // One more passkey is for the account that asked it, still signed in.
    if (ch.displayName === RECOVERS || (ch.displayName === null && (await currentUser(c)) !== ch.userId)) return c.json({ error: say.signUpEnded }, 400);
    const credential = await attested(b.response, ch.challenge);
    if (!credential) return c.json({ error: say.unchecked }, 400);
    if (await accounts.passkey(credential.id)) return c.json({ error: say.known }, 409);
    if (ch.displayName !== null && !(await takesIn(ch.userId))) {
      await note(c, "refused-invite");
      return c.json({ error: say.invite, field: "invite" }, 400);
    }
    const added = await accounts.addPasskey(
      { ...credential, userId: ch.userId, deviceLabel },
      ch.displayName,
      ch.displayName === null ? (getCookie(c, SESSION) ?? "") : undefined,
    );
    // Signed out from another device since the check above.
    if (!added) return c.json({ error: say.signUpEnded }, 400);
    if (ch.displayName !== null) await enter(c, ch.userId, { isNew: true });
    else {
      await note(c, "passkey-added", ch.userId);
      if (accounts.care) await accounts.checked(getCookie(c, SESSION)!);
      tellOf(c, { userId: ch.userId, kind: "passkey-added", device: deviceFrom(c) });
    }
    // The code to note comes with the account's first passkey; its page shows it then, and never again.
    const first = async () => ch.displayName !== null || ((await accounts.passkeysOf(ch.userId!)).length === 1 && !(await accounts.recoveryState(ch.userId!, undefined)).drawnAt);
    const code = accounts.holdDays !== null && (await first()) ? { recovery: await accounts.drawRecovery(ch.userId) } : {};
    return c.json({ user: await userOut(ch.userId), ...code }, 201);
  });

  /** The passkey that answered a challenge, or null with the account it names when there is one. */
  const proven = async (response: unknown, challenge: string): Promise<{ pk: Passkey | null; ok: boolean; counter: number }> => {
    const id = (response as { id?: unknown } | null | undefined)?.id;
    const pk = typeof id === "string" ? await accounts.passkey(id) : null;
    if (!pk) return { pk, ok: false, counter: 0 };
    const result = await lib
      .verifyAuthenticationResponse({
        response: response as never,
        expectedChallenge: challenge,
        expectedOrigin: cfg.origin,
        expectedRPID: rpID,
        credential: { id: pk.id, publicKey: fromB64url(pk.publicKey), counter: pk.counter, transports: pk.transports as never },
        requireUserVerification: true,
      })
      .catch(() => null);
    return { pk, ok: result?.verified === true, counter: result?.authenticationInfo?.newCounter ?? 0 };
  };

  if (accounts.care) {
    routes.post("/auth/recheck/options", async (c) => {
      const userId = await currentUser(c);
      if (!userId) return c.json({ error: say.signedOut }, 401);
      const allowCredentials = (await accounts.passkeysOf(userId)).map((p) => ({ id: p.id, transports: p.transports as never }));
      const options = await lib.generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials });
      await putChallenge(c, { challenge: options.challenge, kind: "login", userId, displayName: null });
      return c.json(options);
    });
    routes.post("/auth/recheck/verify", async (c) => {
      const userId = await currentUser(c);
      const b = await jsonBody(c);
      const ch = await takeChallenge(c, "login");
      if (!userId) return c.json({ error: say.signedOut }, 401);
      if (!b || !ch || ch.userId !== userId) return c.json({ error: say.signInEnded }, 400);
      const { pk, ok, counter } = await proven(b.response, ch.challenge);
      if (!ok || pk?.userId !== userId) {
        await note(c, "refused-sign-in", userId);
        return c.json({ error: say.unchecked }, 401);
      }
      await accounts.usePasskey(pk.id, counter);
      await accounts.holdAs(getCookie(c, SESSION)!, pk.id);
      await accounts.checked(getCookie(c, SESSION)!);
      return c.json({ checked: true });
    });
  }

  if (accounts.holdDays !== null) {
    routes.post("/auth/recovery", async (c) => {
      const userId = await currentUser(c);
      if (!userId) return c.json({ error: say.signedOut }, 401);
      const no = await unsure(c);
      if (no) return no;
      const code = await accounts.drawRecovery(userId);
      await note(c, "recovery-drawn", userId);
      return c.json({ code }, 201);
    });

    const noSuchCode = async (c: Context) => {
      await note(c, "refused-recovery");
      return c.json({ error: say.recovery, field: "code" }, 403);
    };
    routes.post("/auth/recover/options", async (c) => {
      const userId = await accounts.recoveryOf((await jsonBody(c))?.code);
      const name = userId && (await accounts.displayName(userId));
      if (!userId || !name) return noSuchCode(c);
      const options = await creation(userId, name, await accounts.passkeysOf(userId));
      await putChallenge(c, { challenge: options.challenge, kind: "register", userId, displayName: RECOVERS });
      return c.json(options);
    });
    routes.post("/auth/recover/verify", async (c) => {
      const b = await jsonBody(c);
      if (!b) return c.json({ error: say.body, field: "body" }, 400);
      const deviceLabel = shortText(b.deviceLabel);
      if (deviceLabel === undefined) return c.json({ error: say.device, field: "deviceLabel" }, 400);
      const ch = await takeChallenge(c, "register");
      if (!ch?.userId || ch.displayName !== RECOVERS) return c.json({ error: say.signUpEnded }, 400);
      if ((await accounts.recoveryOf(b.code)) !== ch.userId) return noSuchCode(c);
      const credential = await attested(b.response, ch.challenge);
      if (!credential) return c.json({ error: say.unchecked }, 400);
      if (await accounts.passkey(credential.id)) return c.json({ error: say.known }, 409);
      const back = await accounts.recover(b.code, { ...credential, userId: ch.userId, deviceLabel });
      if (!back) return noSuchCode(c);
      await giveSession(c, ch.userId, "recovered", back.token);
      tellOf(c, { userId: ch.userId, kind: "recovered", device: deviceFrom(c) });
      return c.json({ user: await userOut(ch.userId), recovery: back.recovery, until: back.until }, 201);
    });
    routes.post("/auth/recover/undo", async (c) => {
      const userId = await currentUser(c);
      if (!userId) return c.json({ error: say.signedOut }, 401);
      const no = await unsure(c, { forGood: true });
      if (no) return no;
      const recovery = await accounts.undoRecovery(userId, getCookie(c, SESSION)!);
      if (!recovery) return c.json({ error: say.nobodyHeld }, 409);
      await note(c, "recovery-undone", userId);
      return c.json({ recovery });
    });
  }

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
    const { pk, ok, counter } = await proven(b.response, ch.challenge);
    if (!pk) {
      await note(c, "refused-sign-in");
      return c.json({ error: say.unknown }, 401);
    }
    if (!ok) {
      await note(c, "refused-sign-in", pk.userId);
      return c.json({ error: say.unchecked }, 401);
    }
    await accounts.usePasskey(pk.id, counter);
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
    const no = await unsure(c, { forGood: true });
    if (no) return no;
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
    // Held, one does not sign out the devices that could put them out.
    const no = await held(c);
    if (no) return no;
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
    const no = await held(c);
    if (no) return no;
    const id = (await jsonBody(c))?.id;
    if (typeof id !== "string" || !(await accounts.closeSessionOf(userId, id))) return c.json({ error: say.unknownSession }, 404);
    await note(c, "sessions-closed", userId);
    return c.json({ closed: id });
  });

  if (invitations) {
    /** The person who may invite, or the answer to give. */
    const inviter = async (c: Context): Promise<string | Response> => {
      const userId = await currentUser(c);
      if (!userId) return c.json({ error: say.signedOut }, 401);
      return (await mayInvite(userId)) ? userId : c.json({ error: say.mayNotInvite }, 403);
    };
    routes.get("/auth/invitations", async (c) => {
      const userId = await currentUser(c);
      if (!userId) return c.json({ error: say.signedOut }, 401);
      return c.json((await mayInvite(userId)) ? { may: true, invitations: await invitations.list() } : { may: false });
    });
    routes.post("/auth/invitations", async (c) => {
      const who = await inviter(c);
      if (typeof who !== "string") return who;
      const label = shortText((await jsonBody(c))?.name);
      if (!label) return c.json({ error: say.name, field: "name" }, 400);
      const no = await unsure(c);
      if (no) return no;
      return c.json(await invitations.draw(label, { by: who }), 201);
    });
    routes.post("/auth/invitations/withdraw", async (c) => {
      const who = await inviter(c);
      if (typeof who !== "string") return who;
      const id = (await jsonBody(c))?.id;
      if (typeof id !== "string" || !(await invitations.withdraw(id))) return c.json({ error: say.unknownInvitation }, 404);
      return c.json({ withdrawn: id });
    });
  }

  // Said to whoever asks: one may want to know before giving a name.
  routes.get("/auth/kept", (c) => c.json({ ...accounts.kept(), copyDays: cfg.kept?.copyDays ?? null, more: cfg.kept?.more ?? [] }));

  routes.get("/auth/events", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    return c.json({ events: (await accounts.events({ userId })).map(({ at, kind, device }) => ({ at, kind, device })) });
  });

  routes.get("/auth/me", async (c) => {
    const userId = await currentUser(c);
    if (!userId) return c.json({ mode: "passkey", user: null }, 401);
    const passkeys = (await accounts.passkeysOf(userId)).map((p) => ({ id: shownId(p), deviceLabel: p.deviceLabel, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt }));
    return c.json({ mode: "passkey", user: await userOut(userId), passkeys, ...(accounts.holdDays === null ? {} : { recovery: await accounts.recoveryState(userId, getCookie(c, SESSION)) }) });
  });

  routes.get("/auth/mode", async (c) => c.json({ mode: "passkey", invite: Boolean(cfg.invite || (invitations && !(await freeNow()))) }));

  return { routes, origin: cfg.origin, currentUser, sameOrigin, forget, cookieName, texts: say, newUserId, admits, takesIn, unsure, held, enter };
}
