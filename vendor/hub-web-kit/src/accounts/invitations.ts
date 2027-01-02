// The codes that let one person sign up, once (@hub/web-kit/accounts, `invitations`). A code every newcomer shares opens the
// app to whoever it reaches, for as long as nobody changes it; one of these is somebody's, ends by itself and serves once.
// No Node import.
import type { SqlDb } from "../store/db.ts";
import { randomToken, sha256 } from "./random.ts";

/** The invitations' table: the app's migration, after ACCOUNTS_MIGRATION. */
export const INVITATIONS_MIGRATION = `-- Invitations to sign up (@hub/web-kit/accounts): each for one person, once, for some days. The code's SHA-256 alone is kept.
-- for_user: the account being made with it; the row goes when that account is made.
CREATE TABLE IF NOT EXISTS invitations (
  code_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  made_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  for_user TEXT
);
CREATE INDEX IF NOT EXISTS invitations_user ON invitations (for_user);
`;

export const INVITATION_DAYS = 7;

/** An invitation as its page shows it: never its code, which was shown once. */
export interface Invitation {
  /** The start of the code's hash: names it, opens nothing. */
  id: string;
  /** Who it is for, in the words of whoever made it. */
  label: string;
  createdAt: string;
  expiresAt: string;
}

const SHOWN = 12;

export class Invitations {
  readonly #db: SqlDb;
  readonly #now: () => Date;
  readonly #table: string;
  /** `table`: its other name, for an app that has one called `invitations` already (its migration then says so too). */
  constructor(db: SqlDb, options: { now?: () => Date; table?: "invitations" | "sign_up_codes" } = {}) {
    this.#db = db;
    this.#table = options.table === "sign_up_codes" ? "sign_up_codes" : "invitations";
    this.#now = options.now ?? (() => new Date());
  }
  #iso(offsetMs = 0): string {
    return new Date(this.#now().getTime() + offsetMs).toISOString();
  }

  /** A new invitation; its code is given here once. */
  async draw(label: string, { by = null, days = INVITATION_DAYS }: { by?: string | null; days?: number } = {}): Promise<{ code: string; invitation: Invitation }> {
    if (!(days > 0)) throw new Error("an invitation lasts some days: days is above 0");
    const code = randomToken();
    const hash = await sha256(code);
    const invitation = { id: hash.slice(0, SHOWN), label, createdAt: this.#iso(), expiresAt: this.#iso(days * 86_400_000) };
    await this.#db.batch([
      { sql: `DELETE FROM ${this.#table} WHERE expires_at <= ?`, params: [this.#iso()] },
      { sql: `INSERT INTO ${this.#table} (code_hash, label, made_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`, params: [hash, label, by, invitation.createdAt, invitation.expiresAt] },
    ]);
    return { code, invitation };
  }

  /** Those that still open something, the newest first. */
  async list(): Promise<Invitation[]> {
    const rows = await this.#db.all<{ id: string; label: string; created_at: string; expires_at: string }>(
      `SELECT substr(code_hash, 1, ${SHOWN}) AS id, label, created_at, expires_at FROM ${this.#table} WHERE expires_at > ? ORDER BY created_at DESC, rowid DESC`,
      [this.#iso()],
    );
    return rows.map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, expiresAt: r.expires_at }));
  }

  async withdraw(id: string): Promise<boolean> {
    return (await this.#db.run(`DELETE FROM ${this.#table} WHERE substr(code_hash, 1, ${SHOWN}) = ?`, [id])).changes > 0;
  }

  /**
   * Keeps an invitation for the account being made, whose passkey is still to be checked; false when the code opens
   * nothing. Asked again with the same code (the person closed their device's window), the last one asked has it.
   */
  async hold(code: unknown, userId: string): Promise<boolean> {
    if (typeof code !== "string" || !code) return false;
    return (await this.#db.run(`UPDATE ${this.#table} SET for_user = ? WHERE code_hash = ? AND expires_at > ?`, [userId, await sha256(code), this.#iso()])).changes === 1;
  }

  /** Uses it up as the account is made; false when it was used, withdrawn or ended meanwhile. The delete decides. */
  async use(userId: string): Promise<boolean> {
    return (await this.#db.run(`DELETE FROM ${this.#table} WHERE for_user = ? AND expires_at > ?`, [userId, this.#iso()])).changes === 1;
  }
}
