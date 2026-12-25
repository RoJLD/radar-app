// The page's offline outbox (hub-apps ADR-028): what the user does offline is queued in IndexedDB, each event with
// its own client id, and replayed once the network is back. A browser module, plain JavaScript with its types in
// JSDoc, so the app's server serves it as it is: the web template mounts this folder at /kit
// (`import { createOutbox, indexedDbStore, jsonSender } from "/kit/outbox.js"`). Plantes' queue of the round
// (web/api.js), with IndexedDB instead of localStorage and one flush at a time.
//
// Replayed once: a flush sends the queue in one call and removes each event the server answered (applied, duplicate
// or refused; a refused event would be refused again); an event it did not answer stays for the next flush. Only one
// flush runs at a time: a second call while one is running gets the same result, so a reconnection and a click never
// send the same queue twice. The server's part: it applies each id once (an event sent again, after an answer lost
// on the way, is a duplicate), and answers { results: [{ id, status }] }.
//
// Its state (web-kit 0.9.0, hub-apps ADR-084): `status()` and `subscribe(listener)` tell how many events wait, whether
// a flush runs and how the last one ended, what the kit's status chip (ui/status.js) shows.
//
// Whose writes (web-kit 0.13.0, hub-apps ADR-2026-12-24-outbox-owner): an app with a sign-in gives the outbox an
// `owner` (null until it knows who is signed in), then `setOwner(id)` once the server says who, at the page's load and at
// each sign-in, and `signOut({ queued })` before its own sign-out. Each event then carries its author (`owner`), and a
// flush sends only the events of the person this page is signed in as, never those kept for another; a page that another
// tab has signed in or out since sends nothing until it is told again. An app with no sign-in gives no `owner`: nothing
// changes for it.

/**
 * An event in the queue: the app's own fields, plus its client id, when it was noted and, for an app with a sign-in,
 * who wrote it (`owner`: the person's id, null when nobody was signed in).
 * @typedef {{ id: string, at: string, owner?: string | null } & Record<string, unknown>} OutboxEvent
 */

/**
 * The server's answer for one event.
 * @typedef {{ id: string, status: "applied" | "duplicate" | "refused" } & Record<string, unknown>} OutboxResult
 */

/**
 * Where the queue lives: in order of arrival. Optional, and shared by every tab of the app: who the device was last told
 * is signed in (`signedIn`: a person's id, null for nobody, undefined when no page told it yet), which `setOwner` and
 * `signOut` write.
 * @typedef {{
 *   all(): Promise<OutboxEvent[]>,
 *   add(event: OutboxEvent): Promise<void>,
 *   remove(ids: readonly string[]): Promise<void>,
 *   signedIn?: () => Promise<string | null | undefined>,
 *   setSignedIn?: (owner: string | null) => Promise<void>,
 * }} OutboxStore
 */

/**
 * Sends a batch; answers the server's results. Throws when the network or the server fails: the queue stays.
 * @typedef {(events: OutboxEvent[]) => Promise<{ results: OutboxResult[] }>} OutboxSender
 */

/** A send that did not reach the server, or that the server failed (status 0: no answer). */
export class OutboxSendError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message);
    this.name = "OutboxSendError";
    this.status = status;
  }
}

/**
 * A sender that POSTs { events } as JSON to the app's endpoint (same origin, its cookies) and reads { results }.
 * @param {string} url e.g. "/api/events"
 * @param {{ fetch?: typeof globalThis.fetch }} [deps]
 * @returns {OutboxSender}
 */
export function jsonSender(url, { fetch = globalThis.fetch.bind(globalThis) } = {}) {
  return async (events) => {
    let res;
    try {
      res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) });
    } catch {
      throw new OutboxSendError(0, "offline: the server did not answer");
    }
    if (!res.ok) throw new OutboxSendError(res.status, `the server answered ${res.status}`);
    const body = await res.json();
    if (!body || !Array.isArray(body.results)) throw new OutboxSendError(res.status, "the server's answer has no results");
    return body;
  };
}

/**
 * The queue in memory: for the tests (two outboxes on one store are two tabs), and a browser without IndexedDB (lost
 * with the page).
 * @returns {OutboxStore}
 */
export function memoryStore() {
  /** @type {OutboxEvent[]} */
  let events = [];
  /** @type {string | null | undefined} */
  let who;
  return {
    signedIn: async () => who,
    setSignedIn: async (owner) => {
      who = owner;
    },
    all: async () => events.slice(),
    add: async (e) => {
      events.push(e);
    },
    remove: async (ids) => {
      const gone = new Set(ids);
      events = events.filter((e) => !gone.has(e.id));
    },
  };
}

/**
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

/**
 * The queue in IndexedDB: the database `name`, its store `events` keyed by arrival (autoIncrement), so `all` is in
 * order; it survives a closed tab, a reboot and the app's updates. Who the device was last told is signed in is the
 * origin's localStorage key `<name>:signed-in`, which every tab reads at once (the database keeps its version 1, so a
 * tab still on an older page never waits for an upgrade); without localStorage, nothing is kept and each page goes by
 * what it was told itself.
 * @param {string} name e.g. "<app>-outbox"
 * @param {{ indexedDB?: IDBFactory, localStorage?: Pick<Storage, "getItem" | "setItem"> }} [deps]
 * @returns {OutboxStore}
 */
export function indexedDbStore(name, { indexedDB = globalThis.indexedDB, localStorage } = {}) {
  const key = `${name}:signed-in`;
  // Looked up when used: a runtime without it (Node, a sandboxed frame) throws or has none.
  const storage = () => {
    try {
      return localStorage ?? globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  /** @type {Promise<IDBDatabase> | null} */
  let opened = null;
  const db = () => {
    if (!opened) {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("events")) req.result.createObjectStore("events", { autoIncrement: true });
      };
      opened = done(req);
    }
    return opened;
  };
  /** @param {IDBTransactionMode} mode */
  const store = async (mode) => (await db()).transaction("events", mode).objectStore("events");
  return {
    signedIn: async () => {
      const raw = storage()?.getItem(key);
      if (raw == null) return undefined;
      try {
        const v = JSON.parse(raw);
        return typeof v === "string" || v === null ? v : undefined;
      } catch {
        return undefined;
      }
    },
    setSignedIn: async (owner) => {
      storage()?.setItem(key, JSON.stringify(owner));
    },
    all: async () => /** @type {OutboxEvent[]} */ (await done((await store("readonly")).getAll())),
    add: async (e) => {
      await done((await store("readwrite")).add(e));
    },
    remove: async (ids) => {
      const gone = new Set(ids);
      const s = await store("readwrite");
      const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
      await Promise.all(keys.filter((_, i) => gone.has(/** @type {OutboxEvent} */ (values[i]).id)).map((k) => done(s.delete(k))));
    },
  };
}

/**
 * The outbox's state, what a status chip shows (web-kit 0.9.0, hub-apps ADR-084): how many events wait, whether a
 * flush runs, the last flush's failure (status 0: no answer, the network or the server down; otherwise the server's
 * HTTP status), how many events the last flush saw refused, and when a flush last reached the server. For an app with
 * a sign-in (web-kit 0.13.0): `pending` counts the writes of the person this page is signed in as, `others` those kept
 * on this device for someone else (or for nobody signed in), and `elsewhere` says that another tab has signed someone
 * else in or out since this page was told who it is: it sends nothing until it is told again.
 * @typedef {{
 *   pending: number,
 *   flushing: boolean,
 *   error: { status: number, message: string } | null,
 *   refused: number,
 *   flushed: string | null,
 *   others: number,
 *   elsewhere: boolean,
 * }} OutboxStatus
 */

/**
 * What a sign-out did with the leaver's writes: sent before the sign-out (`refused`: sent, and refused by the server,
 * so gone), kept for when they sign in again on this device, or dropped. The page says what is not sent.
 * @typedef {{ sent: number, refused: number, kept: number, dropped: number }} OutboxSignOut
 */

/** What a sign-out does with the leaver's writes: `send` (then keep what could not be sent), `keep` or `drop`. */
export const SIGN_OUT_QUEUED = Object.freeze(["send", "keep", "drop"]);

/** The person an event was written by: null for nobody signed in, and for an event queued before owners (web-kit 0.13.0). @param {OutboxEvent} e */
const ownerOf = (e) => (typeof e.owner === "string" ? e.owner : null);

/** A person's id as the app gives it (a non-empty string), or null for nobody. @param {unknown} owner */
function checkOwner(owner) {
  if (owner === null || (typeof owner === "string" && owner !== "")) return owner;
  throw new TypeError("an outbox's owner is a person's id (a non-empty string), or null for nobody signed in");
}

/**
 * The outbox: `add` queues an event, `flush` sends the queue, `watch` flushes when the browser is back online,
 * `status` and `subscribe` tell its state; for an app with a sign-in, `setOwner` and `signOut` say who writes.
 * `owner` (web-kit 0.13.0): who is signed in when the page starts, a person's id, or null while the page does not know
 * yet; left out by an app with no sign-in, whose events then carry no owner and all go.
 * @param {{ send: OutboxSender, store?: OutboxStore, newId?: () => string, now?: () => Date, owner?: string | null }} options
 */
export function createOutbox({ send, store = memoryStore(), newId = () => crypto.randomUUID(), now = () => new Date(), owner }) {
  /** @type {Promise<{ sent: OutboxResult[], refused: OutboxResult[], left: number }> | null} */
  let running = null;
  /** Whether the events carry their author: an `owner` given, or a setOwner or signOut since. */
  let owners = owner !== undefined;
  /** The person this page is signed in as (null: nobody). @type {string | null} */
  let me = checkOwner(owner === undefined ? null : owner);
  /** @type {OutboxStatus} */
  let state = { pending: 0, flushing: false, error: null, refused: 0, flushed: null, others: 0, elsewhere: false };
  /** @type {Set<(status: OutboxStatus) => void>} */
  const listeners = new Set();

  /** Tells a listener the state; a listener that throws never stops the queue nor the others. @param {(status: OutboxStatus) => void} listener */
  function tellOne(listener) {
    try {
      listener(state);
    } catch {
      // the listener's own failure
    }
  }

  /** A new state, told to each listener. @param {Partial<OutboxStatus>} patch */
  function tell(patch) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) tellOne(listener);
  }

  /**
   * Whether another tab has told the device someone else is signed in (or nobody) since this page was told: the
   * device's word can only stop this page from sending, never let it send another's writes. A store that cannot say
   * stops nothing.
   */
  async function elsewhere() {
    if (!owners || !store.signedIn) return false;
    try {
      const who = await store.signedIn();
      return who !== undefined && who !== me;
    } catch {
      return false;
    }
  }

  /**
   * The queue split: this page's person's events, in order, and the others'; with no owners, every event is this page's.
   * @param {OutboxEvent[]} queue
   */
  function split(queue) {
    if (!owners) return { mine: queue, others: [] };
    return { mine: queue.filter((e) => ownerOf(e) === me), others: queue.filter((e) => ownerOf(e) !== me) };
  }

  /** Tells the device who is signed in; a store that cannot keep it leaves each page to what it was told. @param {string | null} who */
  async function tellDevice(who) {
    try {
      if (store.setSignedIn) await store.setSignedIn(who);
    } catch {
      // the browser's storage refused it (full, or off)
    }
  }

  /** The counts read from the store, and whether another tab signed someone else in. */
  async function counts() {
    const { mine, others } = split(await store.all());
    return { pending: mine.length, others: others.length, elsewhere: await elsewhere() };
  }

  async function flushOnce() {
    const { mine, others } = split(await store.all());
    const away = await elsewhere();
    if (away || !mine.length) {
      if (state.pending !== mine.length || state.others !== others.length || state.elsewhere !== away) tell({ pending: mine.length, others: others.length, elsewhere: away });
      return { sent: [], refused: [], left: mine.length };
    }
    tell({ flushing: true, pending: mine.length, others: others.length, elsewhere: false });
    try {
      const { results } = await send(mine);
      const queued = new Set(mine.map((e) => e.id));
      const answered = results.filter((r) => queued.has(r.id));
      await store.remove(answered.map((r) => r.id));
      const after = await counts();
      const done = { sent: answered, refused: answered.filter((r) => r.status === "refused"), left: after.pending };
      tell({ ...after, flushing: false, error: null, refused: done.refused.length, flushed: now().toISOString() });
      return done;
    } catch (err) {
      const e = /** @type {{ status?: unknown, message?: unknown }} */ (err ?? {});
      tell({ flushing: false, error: { status: typeof e.status === "number" ? e.status : 0, message: typeof e.message === "string" ? e.message : String(err) } });
      throw err;
    }
  }

  const outbox = {
    /**
     * Queues an event with a new client id (kept when the event has one) and the time; answers the queued event. For
     * an app with a sign-in, the event carries the person this page is signed in as (`owner`), which is the outbox's
     * field: an event that brings its own is refused.
     * @param {Record<string, unknown>} event
     * @returns {Promise<OutboxEvent>}
     */
    async add(event) {
      if (owners && "owner" in event) throw new TypeError("owner is the outbox's field: the person signed in, from createOutbox or setOwner");
      const e = /** @type {OutboxEvent} */ ({ ...event, id: typeof event.id === "string" ? event.id : newId(), at: typeof event.at === "string" ? event.at : now().toISOString(), ...(owners ? { owner: me } : {}) });
      await store.add(e);
      if (listeners.size) tell(await counts());
      return e;
    },

    /** The events waiting to be sent for the person this page is signed in as (all of them with no sign-in), in order. */
    pending: async () => split(await store.all()).mine,

    /** Who this page is signed in as: a person's id, null for nobody; undefined for an app with no sign-in. */
    owner: () => (owners ? me : undefined),

    /**
     * The state now, its counts read from the store (events queued by an earlier page included).
     * @returns {Promise<OutboxStatus>}
     */
    async status() {
      state = { ...state, ...(await counts()) };
      return state;
    },

    /**
     * Who is signed in, as the server says, at the page's load and at each sign-in (a person's id, or null for nobody):
     * this page then writes as them and sends their writes only, those kept for them on this device included; the
     * device is told too, so another tab still signed in as someone else stops sending. Waits for a flush that runs.
     * @param {string | null} person
     * @returns {Promise<OutboxStatus>}
     */
    async setOwner(person) {
      const who = checkOwner(person);
      if (running) await running.catch(() => undefined);
      owners = true;
      me = who;
      await tellDevice(who);
      tell(await counts());
      return state;
    },

    /**
     * Before the app's own sign-out (while the server still knows the leaver): what becomes of their writes waiting
     * here. `send` (the default) sends them now and keeps what could not go (offline, unanswered) for their next
     * sign-in on this device; `keep` sends nothing; `drop` removes them, and the page says how many. After it, this
     * page writes as nobody signed in, and the device is told. Never sends when another tab has signed someone else in.
     * @param {{ queued?: "send" | "keep" | "drop" }} [options]
     * @returns {Promise<OutboxSignOut>}
     */
    async signOut({ queued = "send" } = {}) {
      if (!SIGN_OUT_QUEUED.includes(queued)) throw new TypeError(`a sign-out's queued writes are ${SIGN_OUT_QUEUED.join(", ")}, not ${String(queued)}`);
      if (running) await running.catch(() => undefined);
      owners = true;
      let sent = 0;
      let refused = 0;
      let dropped = 0;
      if (queued === "send") {
        try {
          const r = await outbox.flush();
          refused = r.refused.length;
          sent = r.sent.length - refused;
        } catch {
          // offline, or the server failed: kept for their author
        }
      } else if (queued === "drop") {
        const theirs = split(await store.all()).mine;
        await store.remove(theirs.map((e) => e.id));
        dropped = theirs.length;
      }
      const kept = split(await store.all()).mine.length;
      me = null;
      await tellDevice(null);
      tell(await counts());
      return { sent, refused, kept, dropped };
    },

    /**
     * Tells `listener` the state at once (read from the store), then at each change: an event queued, a flush that
     * starts, ends or fails. Answers the function that stops it.
     * @param {(status: OutboxStatus) => void} listener
     * @returns {() => void}
     */
    subscribe(listener) {
      listeners.add(listener);
      outbox.status().then(
        () => {
          if (listeners.has(listener)) tellOne(listener);
        },
        () => undefined,
      );
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * Sends the queue once: one flush at a time (a call while one runs answers the same). Answers what the server
     * answered, the refused among them and how many are left; throws as the sender does, the queue kept.
     */
    flush() {
      if (!running) running = flushOnce().finally(() => (running = null));
      return running;
    },

    /**
     * Flushes on the window's `online` event (a failure waits for the next one); answers the function that stops it.
     * @param {Pick<EventTarget, "addEventListener" | "removeEventListener">} [target]
     * @param {(error: unknown) => void} [onError]
     */
    watch(target = globalThis, onError = () => undefined) {
      const onOnline = () => {
        outbox.flush().catch(onError);
      };
      target.addEventListener("online", onOnline);
      return () => target.removeEventListener("online", onOnline);
    },
  };
  return outbox;
}
