// The vault (ADR-2026-12-25-kit-vault): an app's records kept sealed on the disk, opened by a phrase only the
// person knows. For what a stolen PC, a copied backup or another program must not read.
//
//   migrations/0002_vault.sql                    VAULT_MIGRATION, copied
//   import * as age from "age-encryption";       // the app's own dependency
//   const vault = createVault({ db, age, lists: ["entries"], recovery: "age1..." });
//   routes.route("/", vault.routes);
//
// The format, `hubkit.vault/v1`:
// - The secret, drawn once for each vault: { format, key, identity }. `key` is 32 random bytes in base64, `identity` a
//   post-quantum age identity. It is stored twice, each an armored age file: sealed by the phrase (age's scrypt), and to
//   the recovery key's public half. `age -d` opens either without this code.
// - A record: « v1. » + base64(12-byte nonce, AES-256-GCM ciphertext, 16-byte tag) of its JSON. The additional data is
//   the JSON of [format, owner, list, id]: a record put in another's place, or changed, does not open.
// - What arrives while the vault is closed: an armored age file to the vault's own recipient, over the JSON of
//   { owner, list, id, doc }. Anyone who reaches the database can seal one, so only the lists named `inbox` take it.
//
// A change of phrase or of recovery key draws a new secret and seals everything again (`rekey`): else whoever holds an
// old copy and the old phrase would read what is written after the change.
//
// What it does not do: hide the lists' names, how many records there are, their ids, their size and the day they were
// written; notice a record removed or put back to an older version by a program that writes the file; protect what is
// open from a program that reads this process or the page.
// Node only: its key stays in one process's memory.

import { createCipheriv, createDecipheriv, randomBytes, randomInt } from "node:crypto";
import { Hono, type Context } from "hono";
// @ts-ignore: an app's type check reads no .js of its packages; the kit's own (tsconfig.json) does.
import { MAX_RECORD_BYTES, isListName, isRecordId, same, withFields } from "../client/records.js";
import { pushWriteAllowed as writeAllowed } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";
import { WORDS_FR } from "./words-fr.ts";

export const VAULT_FORMAT = "hubkit.vault/v1";
export const VAULT_PATH = "/api/vault";
/** The header that carries what opening gave the page. */
export const VAULT_HEADER = "x-vault";
const PREFIX = "v1.";
const IDLE_MS = 15 * 60_000;
/** The wrong phrases taken before each new one has to wait, and the longest wait. */
const FREE_TRIES = 5;
const LONGEST_WAIT_MS = 15 * 60_000;

/** The vault's three tables: the app's migration. */
export const VAULT_MIGRATION = `-- The app's vault (ADR-2026-12-25-kit-vault). No column here is in clear but the names, the ids and the days.
CREATE TABLE IF NOT EXISTS vault (
  owner TEXT PRIMARY KEY,
  format TEXT NOT NULL,
  recipient TEXT NOT NULL,
  by_phrase TEXT NOT NULL,
  by_recovery TEXT NOT NULL,
  recovery TEXT NOT NULL,
  created_at TEXT NOT NULL,
  changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vault_records (
  owner TEXT NOT NULL,
  list TEXT NOT NULL,
  id TEXT NOT NULL,
  sealed TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner, list, id)
);
-- What arrived while the vault was closed, until it is opened.
CREATE TABLE IF NOT EXISTS vault_inbox (
  owner TEXT NOT NULL,
  list TEXT NOT NULL,
  id TEXT NOT NULL,
  sealed TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (owner, list, id)
);
`;

/** What the vault takes of the age-encryption package (typage, by age's author), given by the app. */
export interface AgeLib {
  Encrypter: new () => { setPassphrase(s: string): void; setScryptWorkFactor(logN: number): void; addRecipient(s: string): void; encrypt(file: string): Promise<Uint8Array> };
  Decrypter: new () => { addPassphrase(s: string): void; addIdentity(s: string): void; decrypt(file: Uint8Array, output: "text"): Promise<string> };
  armor: { encode(file: Uint8Array): string; decode(file: string): Uint8Array };
  generateHybridIdentity(): Promise<string>;
  identityToRecipient(identity: string): Promise<string>;
}

export type VaultDoc = { id: string } & Record<string, unknown>;

/** The secret, opened. */
export interface VaultSecret {
  key: Buffer;
  identity: string;
}

/** A refusal, in the person's words. `status`: the HTTP answer. */
export class VaultRefused extends Error {
  readonly code: "new" | "exists" | "closed" | "phrase" | "wait" | "weak" | "recovery" | "record";
  readonly status: 400 | 403 | 409 | 423 | 429;
  readonly retryAfter: number | undefined;
  constructor(code: VaultRefused["code"], status: VaultRefused["status"], why: string, retryAfter?: number) {
    super(why);
    this.name = "VaultRefused";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

// ---------------------------------------------------------------- the format

/**
 * The phrase as it is sealed: lowercase, without accents, its words one space apart, nothing else. A phone's capital,
 * a curly apostrophe or a double space then opens the same vault. It is what to type to `age -d`.
 */
export const foldPhrase = (phrase: string): string =>
  phrase.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Why a phrase is too weak, or null. A floor only: words drawn at random are what makes it strong. */
export function phraseProblem(phrase: string): string | null {
  const words = foldPhrase(phrase).split(" ");
  if (words.length < 5 || new Set(words).size < 5 || words.join("").length < 20) return "La phrase doit avoir au moins cinq mots différents et vingt lettres. Six mots tirés au hasard valent mieux qu'une citation.";
  return null;
}

/** A phrase drawn at random: six words are 66 bits. */
export const drawPhrase = (words = 6): string => Array.from({ length: words }, () => WORDS_FR[randomInt(WORDS_FR.length)]).join(" ");

const additional = (owner: string, list: string, id: string) => Buffer.from(JSON.stringify([VAULT_FORMAT, owner, list, id]));

export function sealRecord(key: Uint8Array, owner: string, list: string, doc: VaultDoc): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(additional(owner, list, doc.id));
  return PREFIX + Buffer.concat([nonce, cipher.update(JSON.stringify(doc), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

/** Throws when the record was changed, moved, or sealed by another key. */
export function openRecord(key: Uint8Array, owner: string, list: string, id: string, sealed: string): VaultDoc {
  const raw = sealed.startsWith(PREFIX) ? Buffer.from(sealed.slice(PREFIX.length), "base64") : Buffer.alloc(0);
  if (raw.length < 28) throw new Error("not a sealed record of this version");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(additional(owner, list, id)).setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString("utf8")) as VaultDoc;
}

/** An armored age file of a text, to a recipient or by a phrase. */
export async function sealText(age: AgeLib, text: string, to: { recipient: string } | { phrase: string; workFactor?: number }): Promise<string> {
  const e = new age.Encrypter();
  if ("recipient" in to) e.addRecipient(to.recipient);
  else {
    e.setPassphrase(foldPhrase(to.phrase));
    if (to.workFactor !== undefined) e.setScryptWorkFactor(to.workFactor);
  }
  return age.armor.encode(await e.encrypt(text));
}

/** Throws when neither the phrase nor the identity opens it. */
export async function openText(age: AgeLib, sealed: string, by: { identity: string } | { phrase: string }): Promise<string> {
  const d = new age.Decrypter();
  if ("identity" in by) d.addIdentity(by.identity);
  else d.addPassphrase(foldPhrase(by.phrase));
  return d.decrypt(age.armor.decode(sealed), "text");
}

export const packSecret = (secret: VaultSecret): string => JSON.stringify({ format: VAULT_FORMAT, key: secret.key.toString("base64"), identity: secret.identity });

export function readSecret(text: string): VaultSecret {
  const s = JSON.parse(text) as { format?: unknown; key?: unknown; identity?: unknown };
  const key = Buffer.from(typeof s.key === "string" ? s.key : "", "base64");
  if (s.format !== VAULT_FORMAT || key.length !== 32 || typeof s.identity !== "string") throw new Error(`not a secret of ${VAULT_FORMAT}`);
  return { key, identity: s.identity };
}

/** What `rekey` reads: the rows of one owner's vault. */
export interface SealedRow {
  list: string;
  id: string;
  sealed: string;
}

/**
 * Every row sealed again to a new secret, as the writes to make in one transaction. What does not open with the old one
 * is left as it is: nobody could read it before either.
 */
export async function rekey(age: AgeLib, owner: string, old: VaultSecret, next: VaultSecret, records: readonly SealedRow[], inbox: readonly SealedRow[]): Promise<{ sql: string; params: string[] }[]> {
  const writes: { sql: string; params: string[] }[] = [];
  for (const r of records) {
    let doc: VaultDoc;
    try {
      doc = openRecord(old.key, owner, r.list, r.id, r.sealed);
    } catch {
      continue;
    }
    writes.push({ sql: "UPDATE vault_records SET sealed = ? WHERE owner = ? AND list = ? AND id = ?", params: [sealRecord(next.key, owner, r.list, doc), owner, r.list, r.id] });
  }
  const recipient = await age.identityToRecipient(next.identity);
  for (const r of inbox) {
    let text: string;
    try {
      text = await openText(age, r.sealed, { identity: old.identity });
    } catch {
      continue;
    }
    writes.push({ sql: "UPDATE vault_inbox SET sealed = ? WHERE owner = ? AND list = ? AND id = ?", params: [await sealText(age, text, { recipient }), owner, r.list, r.id] });
  }
  return writes;
}

/**
 * After a change of key, what SQLite may still hold of before: the former rows and the secret sealed by the former phrase,
 * in the file's free pages and in the write-ahead log. The file is written again without them, and the log emptied.
 * False when another program was reading the file: what is above may still be there.
 */
export async function sweep(all: (sql: string) => unknown): Promise<boolean> {
  try {
    await all("VACUUM");
    const [log] = (await all("PRAGMA wal_checkpoint(TRUNCATE)")) as { busy: number }[];
    return !log?.busy;
  } catch {
    return false;
  }
}

/** A new secret: its key and its identity. */
export const drawSecret = async (age: AgeLib): Promise<VaultSecret> => ({ key: randomBytes(32), identity: await age.generateHybridIdentity() });

// ---------------------------------------------------------------- the vault of an app

export interface VaultOptions {
  db: SqlDb;
  /** The package: `import * as age from "age-encryption"`. */
  age: AgeLib;
  /** The lists the page may read and write once the vault is open. */
  lists: readonly string[];
  /** Those of `lists` that `add` may write while it is closed (what the hub tells a journal). None by default. */
  inbox?: readonly string[];
  /** The recovery key's public half (`age1...`), never its secret. A vault is not created without one. */
  recovery: string;
  /** Closed after this long without a gesture (15 min). */
  idleMs?: number;
  /** Whose vault this request is about; null for nobody (401). "local" for an app of one person on 127.0.0.1. */
  ownerOf?: (request: Request) => string | null | Promise<string | null>;
  /** The app's own rule on a record: why it is refused, or null. */
  check?: (list: string, id: string, doc: VaultDoc | null) => string | null;
  path?: string;
  now?: () => number;
  /** age's scrypt cost, 2^18 by default, about a second and 256 MB. Lower only in tests. */
  workFactor?: number;
}

export interface VaultState {
  state: "new" | "closed" | "open";
  /** The recovery key the vault is sealed to (or will be), and whether the app now names another one. */
  recovery: string;
  recoveryChanged: boolean;
  /** Before it closes by itself; 0 when it is not open for this page. */
  closesInMs: number;
}

interface Row {
  format: string;
  recipient: string;
  by_phrase: string;
  by_recovery: string;
  recovery: string;
}

interface Opened {
  secret: VaultSecret;
  /** The pages that opened it. */
  tokens: Set<string>;
  until: number;
  timer: ReturnType<typeof setTimeout>;
}

export interface Vault {
  routes: Hono;
  /**
   * Adds a record without opening the vault: what the hub tells the app. Read at the next opening, unless a record of
   * that id is there by then.
   */
  add(list: string, doc: VaultDoc, owner?: string): Promise<void>;
  /** Closes it for every page: the app's stop, a lock of the session. */
  close(owner?: string): void;
}

export function createVault(options: VaultOptions): Vault {
  const { db, age, lists, inbox = [], recovery, idleMs = IDLE_MS, ownerOf = () => "local", path = VAULT_PATH, now = Date.now, workFactor } = options;
  for (const name of lists) if (!isListName(name)) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
  for (const name of inbox) if (!lists.includes(name)) throw new TypeError(`the inbox list ${JSON.stringify(name)} is not one of the vault's lists`);
  // Never its secret by mistake, and not a line of a file with its comment either.
  if (!/^age1[0-9a-z]+$/.test(recovery)) throw new TypeError("recovery is the public half of the recovery key, age1...");

  const opened = new Map<string, Opened>();
  const failures = new Map<string, { count: number; until: number }>();
  /** One phrase at a time: each costs a second and 256 MB. */
  let turn: Promise<unknown> = Promise.resolve();

  /** For one owner, one thing at a time: a record written while the vault is sealed again would keep the former key. */
  const lines = new Map<string, Promise<unknown>>();
  function alone<T>(owner: string, work: () => Promise<T>): Promise<T> {
    const result = (lines.get(owner) ?? Promise.resolve()).then(work, work);
    const quiet = result.then(() => undefined, () => undefined);
    lines.set(owner, quiet);
    void quiet.then(() => lines.get(owner) === quiet && lines.delete(owner));
    return result;
  }

  /** The file could not be swept after a change of key: asked again at the next opening. */
  let unswept = false;
  const swept = async () => void (unswept = !(await sweep((sql) => db.all(sql))));

  const stamp = () => new Date(now()).toISOString();
  const rowOf = (owner: string) => db.first<Row>("SELECT format, recipient, by_phrase, by_recovery, recovery FROM vault WHERE owner = ?", [owner]);
  const closed = () => new VaultRefused("closed", 423, "Le coffre est fermé.");

  function close(owner = "local"): void {
    const o = opened.get(owner);
    if (!o) return;
    clearTimeout(o.timer);
    o.secret.key.fill(0);
    opened.delete(owner);
  }

  /** Puts the closing off: a gesture was made. */
  function renew(owner: string, o: Opened): void {
    clearTimeout(o.timer);
    o.until = now() + idleMs;
    o.timer = setTimeout(() => close(owner), idleMs);
    o.timer.unref?.();
  }

  /** The vault as this page may use it, or undefined. The clock is read too: a PC that slept had no timer. */
  function openFor(owner: string, token: string | undefined): Opened | undefined {
    const o = opened.get(owner);
    if (o && o.until <= now()) {
      close(owner);
      return undefined;
    }
    return o && token && o.tokens.has(token) ? o : undefined;
  }

  function admit(owner: string, secret: VaultSecret): string {
    let o = opened.get(owner);
    if (!o) {
      o = { secret, tokens: new Set(), until: 0, timer: setTimeout(() => undefined, 0) };
      opened.set(owner, o);
    }
    const token = randomBytes(32).toString("base64url");
    o.tokens.add(token);
    renew(owner, o);
    return token;
  }

  /** The secret by the phrase; a wrong one counts, and from the sixth each waits longer. */
  function unlock(owner: string, phrase: string): Promise<VaultSecret> {
    const work = async () => {
      const f = failures.get(owner);
      if (f && f.until > now()) {
        const s = Math.ceil((f.until - now()) / 1000);
        throw new VaultRefused("wait", 429, `Trop d'essais. Réessaie dans ${s < 90 ? `${s} s` : `${Math.ceil(s / 60)} min`}.`, s);
      }
      const row = await rowOf(owner);
      if (!row) throw new VaultRefused("new", 409, "Ce coffre n'est pas encore créé.");
      if (row.format !== VAULT_FORMAT) throw new Error(`the vault is of another version: ${row.format}`);
      let text: string;
      try {
        text = await openText(age, row.by_phrase, { phrase });
      } catch {
        const count = (f?.count ?? 0) + 1;
        const wait = count < FREE_TRIES ? 0 : Math.min(LONGEST_WAIT_MS, 5000 * 2 ** (count - FREE_TRIES));
        failures.set(owner, { count, until: now() + wait });
        throw new VaultRefused("phrase", 403, "Ce n'est pas la bonne phrase.");
      }
      failures.delete(owner);
      return readSecret(text);
    };
    const result = turn.then(work, work);
    turn = result.catch(() => undefined);
    return result;
  }

  /** Both seals of a secret, each checked as far as it can be: the phrase's is opened again before it is kept. */
  async function sealByPhrase(secret: VaultSecret, phrase: string): Promise<string> {
    const text = packSecret(secret);
    const sealed = await sealText(age, text, workFactor === undefined ? { phrase } : { phrase, workFactor });
    if ((await openText(age, sealed, { phrase })) !== text) throw new Error("the vault sealed by the phrase does not open");
    return sealed;
  }

  async function create(owner: string, phrase: string): Promise<string> {
    const weak = phraseProblem(phrase);
    if (weak) throw new VaultRefused("weak", 400, weak);
    const exists = () => new VaultRefused("exists", 409, "Ce coffre existe déjà.");
    if (await rowOf(owner)) throw exists();
    const secret = await drawSecret(age);
    const at = stamp();
    const row = [owner, VAULT_FORMAT, await age.identityToRecipient(secret.identity), await sealByPhrase(secret, phrase), await sealText(age, packSecret(secret), { recipient: recovery }), recovery, at, at];
    // Never over another: the first of two creations stays, whichever ends first.
    const { changes } = await db.run("INSERT INTO vault (owner, format, recipient, by_phrase, by_recovery, recovery, created_at, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner) DO NOTHING", row);
    if (!changes) throw exists();
    return admit(owner, secret);
  }

  /** A new secret, sealed by this phrase and to this recovery key, and everything sealed again to it, at once. */
  async function reseal(owner: string, old: VaultSecret, phrase: string, to: string): Promise<void> {
    const rows = (table: string) => db.all<SealedRow>(`SELECT list, id, sealed FROM ${table} WHERE owner = ?`, [owner]);
    const next = await drawSecret(age);
    const writes = await rekey(age, owner, old, next, await rows("vault_records"), await rows("vault_inbox"));
    const vault = [await age.identityToRecipient(next.identity), await sealByPhrase(next, phrase), await sealText(age, packSecret(next), { recipient: to }), to, stamp(), owner];
    await db.batch([{ sql: "UPDATE vault SET recipient = ?, by_phrase = ?, by_recovery = ?, recovery = ?, changed_at = ? WHERE owner = ?", params: vault }, ...writes]);
    await swept();
    // The pages that have it open keep it open, with the new key.
    const o = opened.get(owner);
    old.key.fill(0);
    if (!o) return void next.key.fill(0);
    o.secret.key.fill(0);
    o.secret = next;
  }

  function checked(list: unknown, id: unknown, doc: unknown, rule = true): { list: string; id: string; doc: VaultDoc | null } {
    const no = (why: string) => new VaultRefused("record", 400, why);
    if (typeof list !== "string" || !lists.includes(list)) throw no("no such list");
    if (typeof id !== "string" || !isRecordId(id)) throw no("not a record's id");
    if (doc !== null && (typeof doc !== "object" || Array.isArray(doc) || (doc as VaultDoc).id !== id)) throw no("not a record");
    if (Buffer.byteLength(JSON.stringify(doc)) > MAX_RECORD_BYTES) throw no(`over ${MAX_RECORD_BYTES / 1024} KiB`);
    const why = rule && options.check?.(list, id, doc as VaultDoc | null);
    if (why) throw no(why);
    return { list, id, doc: doc as VaultDoc | null };
  }

  /** The fields a page changed, over the record as it is now (ADR-2026-12-28-kit-merge-fields): `alone` keeps others out. */
  async function merged(owner: string, key: Buffer, list: string, id: string, doc: VaultDoc | null, fields: unknown): Promise<VaultDoc | null> {
    if (!doc || fields === undefined) return doc;
    if (!Array.isArray(fields) || !fields.every((f) => typeof f === "string")) throw new VaultRefused("record", 400, "not the names of fields");
    const row = await db.first<{ sealed: string }>("SELECT sealed FROM vault_records WHERE owner = ? AND list = ? AND id = ?", [owner, list, id]);
    if (!row) return doc;
    let theirs: VaultDoc;
    try {
      theirs = openRecord(key, owner, list, id, row.sealed);
    } catch {
      return doc; // unreadable: this one takes its place, as it did
    }
    return withFields(theirs, doc, fields);
  }

  const put = (owner: string, list: string, sealed: string, id: string, over: boolean) => ({
    sql: `INSERT INTO vault_records (owner, list, id, sealed, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, list, id) DO ${over ? "UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at" : "NOTHING"}`,
    params: [owner, list, id, sealed, stamp()],
  });

  /** Takes in what arrived while it was closed. What does not open, or is not what it says, stays there, counted. */
  async function takeIn(owner: string, secret: VaultSecret): Promise<number> {
    let left = 0;
    for (const row of await db.all<{ list: string; id: string; sealed: string }>("SELECT list, id, sealed FROM vault_inbox WHERE owner = ? ORDER BY at, list, id", [owner])) {
      try {
        const m = JSON.parse(await openText(age, row.sealed, { identity: secret.identity })) as { owner?: unknown; list?: unknown; id?: unknown; doc?: unknown };
        if (m.owner !== owner || m.list !== row.list || m.id !== row.id || !inbox.includes(row.list) || !m.doc) throw new Error("not where it was sealed for");
        const { list, id, doc } = checked(m.list, m.id, m.doc);
        await db.batch([put(owner, list, sealRecord(secret.key, owner, list, doc as VaultDoc), id, false), { sql: "DELETE FROM vault_inbox WHERE owner = ? AND list = ? AND id = ? AND sealed = ?", params: [owner, list, id, row.sealed] }]);
      } catch {
        left += 1;
      }
    }
    return left;
  }

  async function add(list: string, doc: VaultDoc, owner = "local"): Promise<void> {
    if (!inbox.includes(list)) throw new VaultRefused("record", 400, `the list ${JSON.stringify(list)} is not written while the vault is closed: name it in inbox`);
    const change = checked(list, doc?.id, doc);
    await alone(owner, async () => {
      const row = await rowOf(owner);
      if (!row) throw new VaultRefused("new", 409, "Ce coffre n'est pas encore créé.");
      const sealed = await sealText(age, JSON.stringify({ owner, ...change }), { recipient: row.recipient });
      await db.run("INSERT INTO vault_inbox (owner, list, id, sealed, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, list, id) DO UPDATE SET sealed = excluded.sealed, at = excluded.at", [owner, list, change.id, sealed, stamp()]);
    });
  }

  // -------------------------------------------------------------- the routes

  const app = new Hono();
  const tokenOf = (c: Context) => c.req.header(VAULT_HEADER);

  async function stateOf(owner: string, token: string | undefined): Promise<VaultState> {
    const row = await rowOf(owner);
    const o = row ? openFor(owner, token) : undefined;
    return { state: !row ? "new" : o ? "open" : "closed", recovery: row?.recovery ?? recovery, recoveryChanged: !!row && row.recovery !== recovery, closesInMs: o ? Math.max(0, o.until - now()) : 0 };
  }

  /** A route of the vault: whose it is, a refusal in words, and no copy kept anywhere of what it answers. */
  const route = (work: (c: Context, owner: string, body: Record<string, unknown>) => Promise<Response>) => async (c: Context) => {
    c.header("Cache-Control", "no-store");
    const write = c.req.method === "POST";
    if (write && !writeAllowed(c.req.raw)) return c.json({ why: "a JSON body from this app's own page" }, 403);
    const owner = await ownerOf(c.req.raw);
    if (!owner) return c.json({ why: "nobody is signed in" }, 401);
    const body = write ? ((await c.req.json().catch(() => null)) as Record<string, unknown> | null) : {};
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ why: "a JSON object" }, 400);
    try {
      return await work(c, owner, body);
    } catch (error) {
      if (!(error instanceof VaultRefused)) throw error;
      if (error.retryAfter !== undefined) c.header("Retry-After", String(error.retryAfter));
      return c.json({ code: error.code, why: error.message }, error.status);
    }
  };
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 1000) : "");
  const need = (c: Context, owner: string): Opened => {
    const o = openFor(owner, tokenOf(c));
    if (!o) throw closed();
    return o;
  };

  /** Before a record is read or written: a file changed under the app (a new phrase by the rescue command) closes the vault. */
  const current = async (c: Context, owner: string): Promise<Opened> => {
    const o = need(c, owner);
    if ((await rowOf(owner))?.recipient !== (await age.identityToRecipient(o.secret.identity))) {
      close(owner);
      throw closed();
    }
    return need(c, owner);
  };

  app.get(path, route(async (c, owner) => c.json(await stateOf(owner, tokenOf(c)))));
  app.get(`${path}/draw`, route(async (c) => c.json({ phrase: drawPhrase() })));

  app.post(`${path}/create`, route(async (c, owner, body) => {
    const token = await create(owner, text(body.phrase));
    return c.json({ token, ...(await stateOf(owner, token)) }, 201);
  }));
  app.post(`${path}/open`, route(async (c, owner, body) => {
    const token = await alone(owner, async () => {
      const secret = await unlock(owner, text(body.phrase));
      if (unswept) await swept();
      return admit(owner, secret);
    });
    return c.json({ token, ...(await stateOf(owner, token)) });
  }));
  // For every page at once, and without asking which: closing is never refused.
  app.post(`${path}/close`, route(async (c, owner) => {
    close(owner);
    return c.json(await stateOf(owner, undefined));
  }));
  app.post(`${path}/touch`, route(async (c, owner) => {
    renew(owner, need(c, owner));
    return c.json(await stateOf(owner, tokenOf(c)));
  }));
  // The phrase again for both: a page left open is not enough to change what opens the vault.
  app.post(`${path}/phrase`, route(async (c, owner, body) => {
    const weak = phraseProblem(text(body.next));
    if (weak) throw new VaultRefused("weak", 400, weak);
    await alone(owner, async () => {
      const secret = await unlock(owner, text(body.phrase));
      await reseal(owner, secret, text(body.next), (await rowOf(owner))!.recovery);
    });
    return c.json(await stateOf(owner, tokenOf(c)));
  }));
  app.post(`${path}/recovery`, route(async (c, owner, body) => {
    // The page says which key it showed: one changed meanwhile is not taken unseen.
    if (body.recovery !== recovery) throw new VaultRefused("recovery", 409, "Ce n'est pas la clé de secours que l'app connaît maintenant.");
    await alone(owner, async () => reseal(owner, await unlock(owner, text(body.phrase)), text(body.phrase), recovery));
    return c.json(await stateOf(owner, tokenOf(c)));
  }));

  // Reading is not a gesture: a page that asks by itself does not keep the vault open.
  app.get(`${path}/records`, route((c, owner) => alone(owner, async () => {
    const { secret } = await current(c, owner);
    // (its own copy: a closing during the reading blanks the other)
    const mine = { key: Buffer.from(secret.key), identity: secret.identity };
    let unreadable = await takeIn(owner, mine);
    const answer: Record<string, VaultDoc[]> = Object.fromEntries(lists.map((name) => [name, []]));
    for (const row of await db.all<{ list: string; id: string; sealed: string }>("SELECT list, id, sealed FROM vault_records WHERE owner = ? ORDER BY list, id", [owner])) {
      if (!answer[row.list]) continue;
      try {
        answer[row.list]!.push(openRecord(mine.key, owner, row.list, row.id, row.sealed));
      } catch {
        // Said to the page, never thrown: the others still open, and an error's text could quote a record.
        unreadable += 1;
      }
    }
    mine.key.fill(0);
    if (!openFor(owner, tokenOf(c))) throw closed();
    return c.json({ lists: answer, unreadable });
  })));

  app.post(`${path}/records`, route((c, owner, body) => alone(owner, async () => {
    const before = await current(c, owner);
    const { list, id } = checked(body.list, body.record, body.doc, false);
    const whole = await merged(owner, before.secret.key, list, id, body.doc as VaultDoc | null, body.fields);
    // Asked again after the last wait: a closing in between blanked the key, and nothing may be sealed with that one.
    const o = need(c, owner);
    const { doc } = checked(list, id, whole);
    const write = doc ? put(owner, list, sealRecord(o.secret.key, owner, list, doc), id, true) : { sql: "DELETE FROM vault_records WHERE owner = ? AND list = ? AND id = ?", params: [owner, list, id] };
    renew(owner, o);
    await db.run(write.sql, write.params);
    return c.json({ status: "applied", ...(same(doc, body.doc) ? {} : { doc }) });
  })));

  return { routes: app, add, close };
}
