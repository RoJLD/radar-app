// The way back into an account whose passkeys are all lost (@hub/web-kit/accounts, `recovery`): a long code, shown once and
// noted on paper. Whoever finds the paper could use it too, so what it lets in is held for some days: it takes nobody else's
// passkey off and erases nothing, the person is told, and a passkey from before puts it out. No Node import.
import type { SqlDb, Statement } from "../store/db.ts";
import { sha256 } from "./random.ts";

/** The recovery's tables: the app's migration, after ACCOUNTS_MIGRATION and SESSION_CARE_MIGRATION. */
export const RECOVERY_MIGRATION = `-- The recovery codes (@hub/web-kit/accounts, recovery): the SHA-256 alone is kept. expires_at: a link of one hour the app's
-- operator drew by hand; null for the person's own code.
CREATE TABLE IF NOT EXISTS auth_recovery (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_recovery_user ON auth_recovery (user_id);

-- The passkeys a code let in and the sessions they opened (a credential's id, or a session's hash), held until then.
CREATE TABLE IF NOT EXISTS auth_holds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  since TEXT NOT NULL,
  until TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_holds_user ON auth_holds (user_id);
`;

/** How long what came in by a code is held, by default; how long the operator's link is good. */
export const HOLD_DAYS = 7;
export const RESCUE_MINUTES = 60;

// No I, L, O or U: a code read on paper is typed back without a doubt. 25 signs are 125 bits.
const SIGNS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 25;

/** A new code, in groups of five: « 7K2MQ-… ». */
export function newRecoveryCode(): string {
  const signs = [...crypto.getRandomValues(new Uint8Array(LENGTH))].map((b) => SIGNS[b & 31]);
  return signs.join("").replace(/.{5}(?=.)/g, "$&-");
}

/** What is stored of a code, however it was typed (case, blanks, dashes, O for 0, I or L for 1); null when it is none. */
export async function recoveryHash(typed: unknown): Promise<string | null> {
  if (typeof typed !== "string" || typed.length > 200) return null;
  const code = typed.toUpperCase().replace(/[\s\u2010-\u2015-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return code.length === LENGTH && [...code].every((s) => SIGNS.includes(s)) ? sha256(`recovery:${code}`) : null;
}

/** Writes the person's own code, in place of the one they had. */
export const codeWrites = (userId: string, hash: string, now: string, only = "1 = 1", params: string[] = []): Statement[] => [
  { sql: `DELETE FROM auth_recovery WHERE user_id = ? AND ${only}`, params: [userId, ...params] },
  { sql: `INSERT INTO auth_recovery (code_hash, user_id, created_at) SELECT ?, id, ? FROM users WHERE id = ? AND ${only}`, params: [hash, now, userId, ...params] },
];

/**
 * A code good for one hour, for somebody who lost their passkeys and their own code: drawn by whoever holds the server, from a
 * command, never from a page. Used, it does what the person's own would: the same hold, the same word to them. Null when nobody has this id.
 */
export async function drawRescue(db: SqlDb, userId: string, now: Date = new Date()): Promise<string | null> {
  const code = newRecoveryCode();
  const [, made] = await db.batch([
    { sql: "DELETE FROM auth_recovery WHERE expires_at IS NOT NULL AND (user_id = ? OR expires_at <= ?)", params: [userId, now.toISOString()] },
    {
      sql: "INSERT INTO auth_recovery (code_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE id = ?",
      params: [(await recoveryHash(code))!, now.toISOString(), new Date(now.getTime() + RESCUE_MINUTES * 60_000).toISOString(), userId],
    },
  ]);
  return made === 1 ? code : null;
}
