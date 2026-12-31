// The page's last data (ADR-2026-12-23-page-first-reads): what the app's own GET answers said last, kept in
// IndexedDB beside the outbox, so that the page opens on it with its age while the server is off or slow. A browser
// module, plain JavaScript with its types in JSDoc, served as it is by the web template at /kit
// (`import { ageText, createReads, indexedDbReads } from "/kit/reads.js"`).
//
// The server stays the truth: `get` always asks it first, and gives the kept answer only when it does not answer, or
// fails. What is given that way says so (`stale`, `at`, `error`): the page shows its age (`ageText`), never old data as if
// it were new.
//
// Never kept: an error, an answer that is not JSON, and an answer marked `Cache-Control: private` or `no-store`. That is
// stricter than HTTP, where `private` lets the reader's own browser keep it: here it is the app's word for « not on this
// device », and it also drops the copy kept before.
//
// One person's reads, and the store does not know whose: call `clear()` at each sign-in and sign-out, and wait for it (it
// throws when the store could not be emptied). An answer 401 empties it too. The store is in a session, which each clear
// changes: an answer is kept only while the store is still in the session it was asked in, whichever tab cleared it.

/**
 * An answer kept: the path asked, when this browser received it, what it said.
 * @typedef {{ path: string, at: string, data: unknown }} KeptRead
 */

/**
 * Where the answers live: the last one of each path, and the session they belong to. `clear` empties it and changes its
 * session, both or neither; `put` keeps nothing once the store has left the session it is given. `change` rewrites what is
 * kept of a path, in one go for every tab, under the same rule; left out, it is a get then a put.
 * @typedef {{
 *   session(): Promise<number>,
 *   get(path: string): Promise<KeptRead | undefined>,
 *   put(read: KeptRead, session: number): Promise<void>,
 *   change?(path: string, patch: (data: any) => unknown, session: number): Promise<void>,
 *   remove(path: string): Promise<void>,
 *   clear(): Promise<void>,
 * }} ReadStore
 */

/**
 * What a page gets: the data, when the server gave it, whether it is the kept one, and then why (status 0: no answer).
 * @typedef {{
 *   data: any,
 *   at: string,
 *   stale: boolean,
 *   error: { status: number, message: string } | null,
 * }} Read
 */

/**
 * What came of asking the server: its answer, or a failure; `refused` when the failure is the server's own word.
 * @typedef {{ read: Read, keep: boolean } | { failure: ReadError, refused: boolean }} Said
 */

/** A read with nothing to show: the server refused it, or did not answer and nothing was kept (status 0: no answer). */
export class ReadError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message);
    this.name = "ReadError";
    this.status = status;
  }
}

/**
 * The answers in memory: for the tests, and a browser without IndexedDB (lost with the page).
 * @returns {ReadStore}
 */
export function memoryReads() {
  /** @type {Map<string, KeptRead>} */
  const reads = new Map();
  let current = 0;
  return {
    session: async () => current,
    get: async (path) => reads.get(path),
    put: async (read, session) => {
      if (session === current) reads.set(read.path, read);
    },
    change: async (path, patch, session) => {
      const read = reads.get(path);
      if (read && session === current) reads.set(path, { ...read, data: patch(read.data) });
    },
    remove: async (path) => {
      reads.delete(path);
    },
    clear: async () => {
      reads.clear();
      current += 1;
    },
  };
}

/**
 * (outbox.js has the same six lines and does not export them: this module must open alone, offline.)
 * @template T
 * @param {IDBRequest<T>} req
 * @returns {Promise<T>}
 */
function done(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** The key of the row that says the store's session: no path is empty. */
const SESSION = "";

/** Drawn, not counted: a database deleted and made again must not be in the session a running read was asked in. */
const newSession = () => ({ path: SESSION, session: Math.random() });

/** @param {IDBObjectStore} rows @returns {Promise<number>} */
const sessionOf = async (rows) => (await done(rows.get(SESSION)))?.session;

/**
 * The answers in IndexedDB: the database `name`, its store `reads` keyed by path; it survives a closed tab, a reboot and
 * the app's updates.
 * @param {string} name e.g. "<app>-reads"
 * @param {{ indexedDB?: IDBFactory }} [deps]
 * @returns {ReadStore}
 */
export function indexedDbReads(name, { indexedDB = globalThis.indexedDB } = {}) {
  /** @type {Promise<IDBDatabase> | null} */
  let opened = null;
  const open = async () => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("reads")) req.result.createObjectStore("reads", { keyPath: "path" }).put(newSession());
    };
    const base = await done(req);
    // Another tab deletes or upgrades the database: left open here, it would block that tab, then every opening after it.
    base.onversionchange = () => {
      base.close();
      opened = null;
    };
    // The browser closed it (the site's data cleared): the next read opens it again.
    base.onclose = () => {
      opened = null;
    };
    return base;
  };
  const db = () => {
    // (an opening that failed is tried again at the next read, not remembered)
    opened ??= open().catch((err) => {
      opened = null;
      throw err;
    });
    return opened;
  };
  /**
   * One transaction, over only once it is written: a request that succeeded is undone with a transaction that fails.
   * @template T
   * @param {IDBTransactionMode} mode
   * @param {(rows: IDBObjectStore) => Promise<T>} use
   * @returns {Promise<T>}
   */
  const within = async (mode, use) => {
    const tx = (await db()).transaction("reads", mode);
    const written = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error("the browser undid the transaction"));
    });
    const answer = use(tx.objectStore("reads"));
    await Promise.all([answer, written]);
    return answer;
  };
  return {
    session: () => within("readonly", sessionOf),
    get: (path) => within("readonly", (rows) => done(rows.get(path))),
    put: (read, session) => within("readwrite", async (rows) => {
      if ((await sessionOf(rows)) === session) rows.put(read);
    }),
    change: (path, patch, session) => within("readwrite", async (rows) => {
      if ((await sessionOf(rows)) !== session) return;
      const read = await done(rows.get(path));
      if (read) rows.put({ ...read, data: patch(read.data) });
    }),
    remove: (path) => within("readwrite", async (rows) => {
      rows.delete(path);
    }),
    clear: () => within("readwrite", async (rows) => {
      rows.clear();
      rows.put(newSession());
    }),
  };
}

/**
 * Whether an answer may stay on this device: a success the server does not mark `private` or `no-store`.
 * @param {Response} res
 * @returns {boolean}
 */
export function keepable(res) {
  const marks = (res.headers.get("cache-control") ?? "").toLowerCase().split(",").map((d) => (d.trim().split("=")[0] ?? "").trim());
  return res.ok && !marks.includes("private") && !marks.includes("no-store");
}

/**
 * The app's own path: another origin's answers are not this app's data. (No tab or line break: a URL drops them, and
 * « / /elsewhere » with a tab in it would leave the app.)
 * @param {string} path
 */
function ownPath(path) {
  if (!/^\/(?![/\\])[^\t\n\r]*$/.test(path)) throw new TypeError("reads take a path of this app, « /api/... »");
}

const NO_ANSWER = "offline: the server did not answer";

/**
 * The reads: `get` asks the server and falls back on what it said last, `last` gives that at once without asking,
 * `clear` forgets it all. `timeoutMs` is how long the server is waited for, `storeMs` the browser's store.
 * @param {{ store?: ReadStore, fetch?: typeof globalThis.fetch, now?: () => Date, timeoutMs?: number, storeMs?: number }} [options]
 */
export function createReads({ store = memoryReads(), fetch = globalThis.fetch.bind(globalThis), now = () => new Date(), timeoutMs = 10_000, storeMs = 2_000 } = {}) {
  let asked = 0;
  // Raised by the app's clear(): what was asked before it is not for whoever is here after it.
  let people = 0;
  // The clears begun, and the latest one done: while they differ (one runs, or failed), nothing kept is given.
  let clears = 0;
  let cleared = 0;
  /** Each path being read: its requests that run, the server's word on the latest one it answered, and the last one asked before a change(). @type {Map<string, { running: number, turn: number, said: Said | null, changed: number }>} */
  const paths = new Map();

  /**
   * The store's answer, or a failure when it takes too long (a database another tab blocks). A store that fails (a full
   * disk, a private window) loses the last data, never the read: only clear() tells it.
   * @template T
   * @param {Promise<T>} answer
   * @returns {Promise<T>}
   */
  const soon = (answer) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the browser's store does not answer")), storeMs);
    answer.then(resolve, reject).finally(() => clearTimeout(timer));
  });

  /** @param {string} path @returns {Promise<KeptRead | undefined>} */
  async function kept(path) {
    const before = clears;
    if (cleared !== before) return undefined;
    const read = await soon(store.get(path)).catch(() => undefined);
    return before === clears ? read : undefined;
  }

  async function forgetAll() {
    const mine = (clears += 1);
    await soon(store.clear().then(() => {
      cleared = Math.max(cleared, mine);
    }));
  }

  /** @param {string} path @returns {Promise<Said>} */
  async function ask(path) {
    let res;
    try {
      res = await fetch(path, { credentials: "same-origin", cache: "no-store", redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { failure: new ReadError(0, NO_ANSWER), refused: false };
    }
    // (a browser gives no status for a redirect it was told not to follow)
    const status = res.type === "opaqueredirect" ? 302 : res.status;
    if (!res.ok) return { failure: new ReadError(status, `the server answered ${status}`), refused: status >= 300 && status < 500 && status !== 429 };
    try {
      return { read: { data: await res.json(), at: now().toISOString(), stale: false, error: null }, keep: keepable(res) };
    } catch (err) {
      // (an answer cut or stalled half way is no answer)
      return { failure: err instanceof SyntaxError ? new ReadError(status, "the server's answer is not JSON") : new ReadError(0, NO_ANSWER), refused: false };
    }
  }

  /** What the server's word leaves on the device. @param {string} path @param {Said} said @param {number | null} session */
  async function record(path, said, session) {
    if ("failure" in said) {
      const { status } = said.failure;
      // A redirect leads to a sign-in page, most often: the session ended, as with 401.
      if (status === 401 || status < 400) await forgetAll();
      else if (status === 403 || status === 404 || status === 410) await soon(store.remove(path));
    } else if (!said.keep) await soon(store.remove(path));
    else if (session !== null) await soon(store.put({ path, at: said.read.at, data: said.read.data }, session));
  }

  return {
    /**
     * The last answer kept, without asking: what a page shows first. Null when there is none.
     * @param {string} path
     * @returns {Promise<Read | null>}
     */
    async last(path) {
      ownPath(path);
      const read = await kept(path);
      return read ? { data: read.data, at: read.at, stale: true, error: null } : null;
    },

    /**
     * The server's answer, kept for later; the last one, `stale`, when the server does not answer or fails. Throws a
     * ReadError when there is none; when the server refuses the read (4xx, or a redirect), what was kept of it being then
     * forgotten; and when clear() was called before the answer. Of two reads of one path at once, the one asked first gives
     * what the server said to the other, when that came before.
     * @param {string} path e.g. "/api/plants?room=2"
     * @returns {Promise<Read>}
     */
    async get(path) {
      ownPath(path);
      const mine = people;
      const samePerson = () => {
        if (mine !== people) throw new ReadError(0, "clear() was called before the answer");
      };
      const turn = (asked += 1);
      const calls = paths.get(path) ?? { running: 0, turn: 0, said: null, changed: 0 };
      paths.set(path, calls);
      calls.running += 1;
      try {
        // The store's session is read before the question: the answer is kept for that one alone.
        const session = await soon(store.session()).catch(() => null);
        let said = await ask(path);
        samePerson();
        if (calls.said && calls.turn > turn) said = calls.said;
        else if ("read" in said || said.refused) {
          calls.turn = turn;
          calls.said = said;
          // (an answer asked before a change may not hold it: what is kept does)
          if (!("read" in said) || turn > calls.changed) await record(path, said, session).catch(() => undefined);
          samePerson();
        }
        if ("read" in said) return said.read;
        const read = said.refused ? undefined : await kept(path);
        if (!read) throw said.failure;
        return { data: read.data, at: read.at, stale: true, error: { status: said.failure.status, message: said.failure.message } };
      } finally {
        calls.running -= 1;
        if (!calls.running) paths.delete(path);
      }
    },

    /**
     * The session of what is kept now, for `change`; null when the browser's store does not say.
     * @returns {Promise<number | null>}
     */
    session: () => soon(store.session()).catch(() => null),

    /**
     * Puts in the kept answer what the page has just written on the server, so that a server that stops before the next
     * read does not bring back what was there before. Nothing when no answer is kept, or when `session`, read as the write
     * began, is over: a write never lands in the next person's data. A store that fails loses it in silence.
     * @param {string} path @param {(data: any) => unknown} patch gives the new data, without changing the one it is given
     * @param {number | null} session
     * @returns {Promise<void>}
     */
    async change(path, patch, session) {
      ownPath(path);
      const calls = paths.get(path);
      if (calls) calls.changed = asked;
      if (session === null) return;
      const work = async () => {
        if (store.change) return store.change(path, patch, session);
        const read = await store.get(path);
        if (read) await store.put({ ...read, data: patch(read.data) }, session);
      };
      await soon(work()).catch(() => undefined);
    },

    /**
     * Forgets every answer, for every tab: at each sign-in and sign-out. Throws when the store could not be emptied: the
     * last person's data may still be on the device, and this page gives nothing kept until a clear() succeeds.
     * @returns {Promise<void>}
     */
    async clear() {
      people += 1;
      await forgetAll();
    },
  };
}

/** @type {readonly [Intl.RelativeTimeFormatUnit, number][]} */
const UNITS = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000], ["second", 1000]];

/**
 * How old an answer is, in words: « il y a 5 minutes ». "" when that cannot be known: a date it cannot read, or one more
 * than a minute ahead (the clock was set back since). The page then says it in its own words.
 * @param {string} at the read's `at`
 * @param {{ now?: Date, locale?: string }} [options]
 * @returns {string}
 */
export function ageText(at, { now = new Date(), locale = "fr" } = {}) {
  const age = now.getTime() - Date.parse(at);
  if (Number.isNaN(age) || age < -60_000) return "";
  const [unit, ms] = UNITS.find(([, size]) => age >= size) ?? ["second", 1000];
  return new Intl.RelativeTimeFormat(locale).format(-Math.max(1, Math.floor(age / ms)), unit);
}
