// The page's records (hub-apps ADR-2026-12-25-kit-page-base): one store for a page that runs as a Claude artifact today
// and as an app of the hub tomorrow. The page reads and writes lists of records by id, the same way in both; where they
// are kept is a place, named once:
//   import { artifactPlace, createRecords, localPlace, serverPlace } from "/kit/records.js";
//   const records = createRecords({ lists: ["trips", "bags"], places: [artifactPlace(), serverPlace("garden")] });
//   records.subscribe(draw);                      // told at once, then at each change
//   await records.ready;                          // the lists are read: writes are open
//   const done = records.put("trips", { id: "t1", name: "Lisbonne" });
//   hubui.toast("Voyage ajouté.", { undo: done.undo });
// A browser module, plain JavaScript with its types in JSDoc, served as it is (/kit/records.js). An artifact carries it,
// with outbox.js and reads.js beside it.
//
// What holds in every place:
// - A record is a plain JSON object with an `id` (letters, digits, « _ . ~ - », 128 at most), 256 KiB at most: the
//   artifact database's own limits, so what one place takes, the others take. What the store gives is frozen: change a
//   copy, `{ ...record, name }`.
// - A write shows at once, then goes to the place, one at a time for each record; what is typed fast is sent once.
// - A write that fails stays on the screen, and `status()` says so: `retry()` sends it again, `discard()` gives up.
// - Nothing is written before `ready`: a page that has not read its lists would write over what it has not seen.
// - The last write of a record that arrives wins, whole. Two people who change the same record at once: one is lost.

import { createOutbox, indexedDbStore, jsonSender } from "./outbox.js";
import { createReads, indexedDbReads } from "./reads.js";

/** @typedef {Readonly<{ id: string } & Record<string, any>>} RecordDoc */

/** One write: the record, whole, or null to remove it. @typedef {{ list: string, id: string, doc: RecordDoc | null }} Change */

/**
 * What a place tells the store: a list as it is there. `sure`: the place has answered (not a copy that may be old).
 * @typedef {{ list(name: string, docs: RecordDoc[], sure: boolean): void, failed(error: unknown): void }} PlaceEvents
 */

/**
 * Where the records are kept. `open` answers false when this page has no such place. `write` resolves once the place has
 * the record, or will have it whatever happens to the page (the outbox). `keeps`: whether it outlives the page. `echoes`:
 * whether `watch` tells this page's own writes too, before or after `write` resolves. `atOnce`: how many writes it takes at
 * the same time (no limit when it is left out).
 * @typedef {{
 *   name: string,
 *   keeps: boolean,
 *   echoes?: boolean,
 *   atOnce?: number,
 *   open(): Promise<boolean>,
 *   watch(lists: readonly string[], events: PlaceEvents): () => void,
 *   write(change: Change): Promise<void>,
 * }} Place
 */

/**
 * The store's state, for the page to show. `loading` (`slow` after 10 s), then `saved`, `saving`, or `error` with the
 * last `error` and how many writes `failed`. `place`: the place's name, and `keeps`: false when closing the page loses
 * everything, which the page must say.
 * @typedef {{ state: "loading" | "saved" | "saving" | "error", slow: boolean, place: string | null, keeps: boolean, saving: number, failed: number, error: unknown }} RecordsStatus
 */

/** What a write answers: `saved` settles with the place's answer; `undo` puts back what was there. @typedef {{ saved: Promise<void>, undo: () => Undone }} Written */

/** An undo: what it put back, and how many records it left alone, changed since by another write. @typedef {Written & { kept: number }} Undone */

/** The most a record weighs, as JSON: the artifact database's limit. */
export const MAX_RECORD_BYTES = 256 * 1024;
export const DUMP_FORMAT = "hubkit.records/v1";
const SLOW_MS = 10_000;
/** How long a write the place has taken stays shown over a list that does not say it yet. */
const ECHO_MS = 5000;

/** Whether a text can name a record in every place. @param {unknown} id @returns {id is string} */
export const isRecordId = (id) => typeof id === "string" && /^[A-Za-z0-9_.~-]{1,128}$/.test(id) && id !== "." && id !== "..";
/** Whether a text can name a list. @param {unknown} name @returns {name is string} */
export const isListName = (name) => typeof name === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(name);

/** @template T @param {T} value @returns {T} */
function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * The record as every place keeps it: what JSON carries, frozen.
 * @param {unknown} doc
 * @returns {RecordDoc}
 */
function plain(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new TypeError("a record is an object with an id");
  const json = JSON.stringify(doc);
  const copy = JSON.parse(json);
  if (!isRecordId(copy.id)) throw new TypeError(`a record's id is 1 to 128 letters, digits, « _ . ~ - », not ${JSON.stringify(copy.id)}`);
  if (new TextEncoder().encode(json).length > MAX_RECORD_BYTES) throw new RangeError(`the record ${copy.id} is over ${MAX_RECORD_BYTES / 1024} KiB: keep its files apart`);
  return freeze(copy);
}

/** Whether two records say the same, whatever the order of their fields. @param {any} a @param {any} b @returns {boolean} */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/**
 * The records of a page. `lists`: their names. `places`: where they may be kept, the first one this page has is taken;
 * with none, they live in memory and `status().keeps` is false.
 * @param {{ lists: readonly string[], places?: readonly Place[], newId?: () => string, now?: () => Date }} options
 */
export function createRecords({ lists, places = [], newId = () => crypto.randomUUID(), now = () => new Date() }) {
  for (const name of lists) if (!isListName(name)) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
  /** What the place said last. @type {Map<string, Map<string, RecordDoc>>} */
  const there = new Map(lists.map((name) => [name, new Map()]));
  /**
   * The writes the place does not have yet, or has taken and not told back yet (`taken`), by « list/id ». `before`: what
   * the place said when the first left; `sent`: what left since.
   * @type {Map<string, { change: Change, running: boolean, taken: boolean, error: unknown, before: RecordDoc | null, sent: (RecordDoc | null)[], waiting: { resolve: () => void, reject: (error: unknown) => void }[] }>}
   */
  const waiting = new Map();
  /** The writes that wait for their turn, and how many are on their way. @type {(() => void)[]} */
  const line = [];
  let going = 0;
  const unread = new Set(lists);
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {Place | null} */
  let place = null;
  /** @type {() => void} */
  let unwatch = () => undefined;
  /** The place's own failure: its lists no longer follow. @type {unknown} */
  let broken = null;
  let open = false;
  let slow = false;
  let closed = false;
  let telling = false;

  /** @type {() => void} */
  let opened = () => undefined;
  /** @type {(error: unknown) => void} */
  let refused = () => undefined;
  /** @type {Promise<void>} */
  const ready = new Promise((resolve, reject) => {
    opened = resolve;
    refused = reject;
  });
  ready.catch(() => undefined); // (a page that only subscribes reads the failure in status())
  const timer = setTimeout(() => {
    slow = true;
    tell();
  }, SLOW_MS);

  /** @param {() => void} listener */
  function tellOne(listener) {
    try {
      listener();
    } catch (error) {
      // A drawing that fails must not stop the store nor the other listeners, and must not be silent either.
      console.error(error);
    }
  }
  /** Tells the listeners once for all the changes made in one go. */
  function tell() {
    if (telling || closed) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      if (!closed) [...listeners].forEach(tellOne);
    });
  }

  /** @param {string} list */
  function listOf(list) {
    const docs = there.get(list);
    if (!docs) throw new TypeError(`no list ${JSON.stringify(list)}: name it in createRecords`);
    return docs;
  }
  /** @param {string} list @param {string} id @returns {RecordDoc | null} */
  function read(list, id) {
    const docs = listOf(list);
    const mine = waiting.get(`${list}/${id}`);
    return mine ? mine.change.doc : (docs.get(id) ?? null);
  }

  function start() {
    broken = null;
    unwatch = /** @type {Place} */ (place).watch(lists, {
      list(name, docs, sure) {
        if (closed) return;
        there.set(name, new Map(docs.map((d) => [d.id, freeze(d)])));
        for (const [key, w] of waiting) if (w.taken && w.change.list === name && toldBack(w)) waiting.delete(key);
        if (sure) broken = null;
        if (sure && unread.delete(name) && !unread.size && !open) {
          open = true;
          clearTimeout(timer);
          opened();
        }
        tell();
      },
      failed(error) {
        if (closed) return;
        broken = error;
        clearTimeout(timer);
        if (!open) refused(error);
        tell();
      },
    });
  }

  async function begin() {
    for (const candidate of [...places, memoryPlace()]) {
      let has = false;
      try {
        has = await candidate.open();
      } catch {
        // a place that cannot open is a place this page does not have
      }
      if (closed) return;
      if (has) {
        place = candidate;
        break;
      }
    }
    start();
  }

  /**
   * Whether the place's list already knows a write it has taken: it says it, or it says something newer, which is neither
   * what was there before nor one of this page's own earlier writes on their way back.
   * @param {{ change: Change, before: RecordDoc | null, sent: (RecordDoc | null)[] }} w
   */
  function toldBack({ change, before, sent }) {
    const said = listOf(change.list).get(change.id) ?? null;
    // (put back as it was: what the place says may be from before, with the write in between still to come back)
    if (same(said, change.doc)) return !(sent.length > 1 && same(before, change.doc));
    return ![before, ...sent].some((doc) => same(doc, said));
  }

  /** One write to the place, once it has room for it. @param {Change} change */
  async function toPlace(change) {
    const to = /** @type {Place} */ (place);
    if (going >= (to.atOnce ?? Infinity)) await new Promise((go) => line.push(() => go(undefined)));
    going += 1;
    try {
      await to.write(change);
    } finally {
      going -= 1;
      line.shift()?.();
    }
  }

  /** Sends a record's waiting write, then the one that took its place meanwhile. @param {string} key */
  async function send(key) {
    const w = waiting.get(key);
    if (!w || w.running || w.taken) return;
    w.running = true;
    w.error = null;
    tell();
    const { change } = w;
    if (!w.sent.length) w.before = listOf(change.list).get(change.id) ?? null;
    w.sent.push(change.doc);
    const asked = w.waiting.splice(0);
    try {
      await toPlace(change);
      // (a place that echoes tells it itself, and maybe another person's write since: not to be covered)
      if (!place?.echoes) {
        if (change.doc) listOf(change.list).set(change.id, change.doc);
        else listOf(change.list).delete(change.id);
      }
      asked.forEach((a) => a.resolve());
    } catch (error) {
      if (w.change === change) w.error = error;
      asked.forEach((a) => a.reject(error));
    }
    w.running = false;
    if (w.change !== change) await send(key);
    else if (!w.error) {
      if (!place?.echoes || toldBack(w)) waiting.delete(key);
      else {
        w.taken = true;
        setTimeout(() => {
          if (waiting.get(key) !== w || !w.taken || w.change !== change) return;
          waiting.delete(key);
          tell();
        }, ECHO_MS);
      }
    }
    tell();
  }

  /** @param {Change} change @returns {Promise<void>} */
  function queue(change) {
    const key = `${change.list}/${change.id}`;
    const w = waiting.get(key) ?? { change, running: false, taken: false, error: null, before: null, sent: [], waiting: [] };
    w.change = change;
    w.taken = false;
    waiting.set(key, w);
    const saved = new Promise((resolve, reject) => w.waiting.push({ resolve: () => resolve(undefined), reject }));
    // After this turn: several writes of one record in a row are one.
    queueMicrotask(() => void send(key));
    return /** @type {Promise<void>} */ (saved);
  }

  /** @param {{ list: string, id: string, doc: RecordDoc | null, before: RecordDoc | null }[]} steps @returns {Written} */
  function apply(steps) {
    const saved = Promise.all(steps.map(({ list, id, doc }) => queue({ list, id, doc }))).then(() => undefined);
    saved.catch(() => undefined); // (told by status() to a page that does not wait for it)
    tell();
    return {
      saved,
      undo() {
        const back = steps.filter((s) => same(read(s.list, s.id), s.doc));
        return { ...apply(back.map((s) => ({ list: s.list, id: s.id, doc: s.before, before: s.doc }))), kept: steps.length - back.length };
      },
    };
  }

  /**
   * Several writes as one gesture, with one undo: a record to keep, or `{ remove: id }`. They are checked before any is
   * made; the place then takes them one by one, so a failure can leave some of them waiting.
   * @param {{ list: string, put?: { id?: string } & Record<string, any>, remove?: string }[]} changes
   * @returns {Written}
   */
  function write(changes) {
    if (closed) throw new Error("the records are closed");
    if (!open) throw new Error("the records are not read yet: wait for ready");
    /** @type {Map<string, { list: string, id: string, doc: RecordDoc | null, before: RecordDoc | null }>} */
    const steps = new Map();
    for (const c of changes) {
      listOf(c.list);
      const doc = c.put ? plain({ ...c.put, id: c.put.id ?? newId() }) : null;
      const id = doc ? doc.id : c.remove;
      if (!isRecordId(id)) throw new TypeError("a write is { list, put: record } or { list, remove: id }");
      steps.set(`${c.list}/${id}`, { list: c.list, id, doc, before: read(c.list, id) });
    }
    return apply([...steps.values()].filter((s) => !same(s.before, s.doc)));
  }

  /** @param {string} list @returns {RecordDoc[]} */
  function all(list) {
    const docs = new Map(listOf(list));
    for (const { change } of waiting.values()) {
      if (change.list !== list) continue;
      if (change.doc) docs.set(change.id, change.doc);
      else docs.delete(change.id);
    }
    return [...docs.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  void begin();

  return {
    /** Resolves once every list is read; rejects when the place fails before that. */
    ready,
    /** A list's records, by id: the page sorts them as it shows them. */
    all,
    /** One record, or null. */
    get: read,
    write,

    /** Adds or replaces a record, whole; without an id, it is given one. @param {string} list @param {{ id?: string } & Record<string, any>} record */
    put: (list, record) => write([{ list, put: record }]),

    /** Removes a record. @param {string} list @param {string} id */
    remove: (list, id) => write([{ list, remove: id }]),

    /** @returns {RecordsStatus} */
    status() {
      const failed = [...waiting.values()].filter((w) => w.error);
      const error = failed[0]?.error ?? broken;
      const saving = [...waiting.values()].filter((w) => !w.error && !w.taken).length;
      const state = error ? "error" : !open ? "loading" : saving ? "saving" : "saved";
      return { state, slow: slow && !open, place: place?.name ?? null, keeps: place?.keeps ?? false, saving, failed: failed.length, error };
    },

    /** Tells `listener` at once, then after each change of the records or of the state. @param {() => void} listener @returns {() => void} */
    subscribe(listener) {
      listeners.add(listener);
      tellOne(listener);
      return () => void listeners.delete(listener);
    },

    /** Sends again the writes that failed, and follows the lists again if the place had stopped. */
    retry() {
      if (closed || !place) return;
      if (broken) {
        unwatch();
        start();
      }
      for (const [key, w] of waiting) if (w.error) void send(key);
      tell();
    },

    /** Gives up the writes that failed: the page shows what the place has. */
    discard() {
      for (const [key, w] of waiting) if (w.error && !w.running) waiting.delete(key);
      tell();
    },

    /** Every record as one JSON document: the copy the page offers, and the way from an artifact to its app. */
    dump: () => ({ format: DUMP_FORMAT, at: now().toISOString(), lists: Object.fromEntries(lists.map((name) => [name, all(name)])) }),

    /**
     * Writes a dump's records, over those of the same id; the others stay. Refused whole when it is not a dump of these
     * lists.
     * @param {any} dump
     * @returns {Written}
     */
    load(dump) {
      if (!dump || dump.format !== DUMP_FORMAT || !dump.lists || typeof dump.lists !== "object") throw new TypeError(`not a copy of records (${DUMP_FORMAT})`);
      const changes = Object.entries(dump.lists).flatMap(([list, docs]) => {
        if (!Array.isArray(docs)) throw new TypeError(`the copy's list ${list} is not a list`);
        return docs.map((put) => {
          if (!isRecordId(put?.id)) throw new TypeError(`the copy's list ${list} has a record without an id`);
          return { list, put };
        });
      });
      return write(changes);
    },

    /** Stops following the place, for a page that leaves its records. */
    close() {
      closed = true;
      clearTimeout(timer);
      unwatch();
    },
  };
}

// ---------------------------------------------------------------- the places

/**
 * In memory: the last resort, the tests, a demonstration. Lost with the page.
 * @param {Record<string, RecordDoc[]>} [initial]
 * @returns {Place}
 */
export function memoryPlace(initial = {}) {
  return {
    name: "memory",
    keeps: false,
    open: async () => true,
    watch(lists, events) {
      for (const name of lists) events.list(name, (initial[name] ?? []).map(plain), true);
      return () => undefined;
    },
    write: async () => undefined,
  };
}

/**
 * This browser's localStorage, about 5 MB for the whole origin: a page with neither database nor server. One entry for
 * each record, so two tabs never write over each other's lists.
 * @param {string} name the app's id
 * @param {{ window?: any }} [deps]
 * @returns {Place}
 */
export function localPlace(name, { window = globalThis } = {}) {
  const prefix = `${name}:records:`;
  return {
    name: "local",
    keeps: true,
    async open() {
      // (a sandboxed frame throws as soon as it is named)
      window.localStorage.setItem(`${prefix}?`, "1");
      window.localStorage.removeItem(`${prefix}?`);
      return true;
    },
    watch(lists, events) {
      /** @param {string} list */
      const read = (list) => {
        const start = `${prefix}${list}/`;
        const store = window.localStorage;
        const docs = [];
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          if (!key?.startsWith(start)) continue;
          try {
            docs.push(plain(JSON.parse(store.getItem(key))));
          } catch {
            // an entry that is not a record: left where it is, not shown
          }
        }
        events.list(list, docs, true);
      };
      lists.forEach(read);
      /** @param {StorageEvent} e */
      const onStorage = (e) => {
        for (const list of lists) if (e.key === null || e.key.startsWith(`${prefix}${list}/`)) read(list);
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
    async write({ list, id, doc }) {
      const key = `${prefix}${list}/${id}`;
      if (doc) window.localStorage.setItem(key, JSON.stringify(doc));
      else window.localStorage.removeItem(key);
    },
  };
}

/**
 * The artifact's own database (capability `db`): a list is a collection, shared by those who open the artifact. With
 * `own: true`, each person has their lists, which nobody else reads (capability `user` declared too): under
 * data/users/<id>/lists/.
 * A list too large for the platform to read whole (it says so for ever) never opens.
 * @param {{ own?: boolean, claude?: { use(name: string): Promise<any> } | undefined }} [options]
 * @returns {Place}
 */
export function artifactPlace({ own = false, claude = /** @type {any} */ (globalThis).claude } = {}) {
  /** @type {any} */
  let db = null;
  let base = "";
  return {
    name: "artifact",
    keeps: true,
    echoes: true,
    // The database refuses a page that writes too much at the same time: a copy of hundreds of records goes in turn.
    atOnce: 4,
    async open() {
      if (typeof claude?.use !== "function") return false;
      db = await claude.use("db");
      if (!db) return false;
      if (own) {
        const id = await (await claude.use("user"))?.id();
        // Never the shared lists instead: what was meant for one person would be read by all.
        if (!id) return false;
        base = `data/users/${id}/lists/`;
      }
      return true;
    },
    watch(lists, events) {
      const stops = lists.map((name) =>
        db.collection(base + name).onSnapshot(
          (/** @type {any} */ snap) => {
            const docs = snap.docs.map((/** @type {any} */ d) => ({ ...d.data(), id: d.id }));
            events.list(name, docs, !snap.metadata.fromCache);
          },
          events.failed,
        ),
      );
      return () => stops.forEach((stop) => stop());
    },
    async write({ list, id, doc }) {
      const ref = db.doc(`${base}${list}/${id}`);
      const go = () => (doc ? ref.set(doc) : ref.delete());
      try {
        await go();
      } catch (error) {
        // « Retry once after a short randomized delay » is the platform's own advice for this code alone.
        if (/** @type {any} */ (error)?.code !== "unavailable") throw error;
        await new Promise((resolve) => setTimeout(resolve, 300 + Math.random() * 700));
        await go();
      }
    },
  };
}

/** A write the server refused: sending it again would not help. `why`: its reason, for the person. */
export class RecordRefused extends Error {
  /** @param {string} why */
  constructor(why) {
    super(why);
    this.name = "RecordRefused";
    this.why = why;
  }
}

/**
 * The app's own server (@hub/web-kit/records' routes), through the kit's outbox and reads: the lists open offline on what
 * the server said last, and what is written offline waits on the device, a closed page included. The server is asked again
 * when the page is looked at, when the network is back, and every `refreshMs` while it is looked at.
 * `place.outbox` is for the status chip, and with `place.reads` for an app with a sign-in, which tells both who is there
 * (outbox.setOwner, reads.clear) before it creates its records.
 * @param {string} name the app's id
 * @param {{ path?: string, outbox?: ReturnType<typeof createOutbox>, reads?: ReturnType<typeof createReads>, refreshMs?: number, window?: any }} [options]
 */
export function serverPlace(name, { path = "/api/records", outbox = createOutbox({ send: jsonSender(path), store: indexedDbStore(`${name}-records`) }), reads = createReads({ store: indexedDbReads(`${name}-records-reads`) }), refreshMs = 60_000, window = globalThis } = {}) {
  /** Raised by each write: a read asked before it does not know it. */
  let writes = 0;

  /** The lists with this device's waiting writes over them. @param {readonly string[]} lists @param {any} data @param {PlaceEvents} events @param {boolean} sure */
  async function give(lists, data, events, sure) {
    const queued = await outbox.pending();
    for (const list of lists) {
      const docs = new Map((data?.lists?.[list] ?? []).map((/** @type {RecordDoc} */ d) => [d.id, d]));
      for (const e of queued) {
        if (e.list !== list) continue;
        if (e.doc) docs.set(e.record, /** @type {RecordDoc} */ (e.doc));
        else docs.delete(e.record);
      }
      events.list(list, /** @type {RecordDoc[]} */ ([...docs.values()]), sure);
    }
  }

  /** @type {Place & { outbox: typeof outbox, reads: typeof reads }} */
  const place = {
    name: "server",
    keeps: true,
    outbox,
    reads,
    // An artifact has no server of its own: its address answers, but not for the app.
    open: async () => typeof window.claude?.use !== "function" && /^https?:$/.test(window.location?.protocol ?? ""),

    watch(lists, events) {
      let stopped = false;
      let answered = false;
      const refresh = async () => {
        for (let turn = 0; turn < 5 && !stopped; turn += 1) {
          const before = writes;
          let read;
          try {
            read = await reads.get(path);
          } catch (error) {
            if (!stopped) events.failed(error);
            return;
          }
          if (stopped) return;
          // Something was written since the question: the answer may be older than the screen. Asked again.
          if (before !== writes) continue;
          answered = true;
          await give(lists, read.data, events, true);
          return;
        }
      };
      const look = () => {
        if (window.document?.visibilityState === "hidden") return;
        // What waits goes first, so the answer holds it.
        outbox.flush().catch(() => undefined).then(refresh);
      };
      reads.last(path).then((last) => {
        if (last && !stopped && !answered) return give(lists, last.data, events, false);
      }).catch(() => undefined);
      look();
      const timer = setInterval(look, refreshMs);
      window.addEventListener("online", look);
      window.document?.addEventListener("visibilitychange", look);
      return () => {
        stopped = true;
        clearInterval(timer);
        window.removeEventListener("online", look);
        window.document?.removeEventListener("visibilitychange", look);
      };
    },

    async write({ list, id, doc }) {
      writes += 1;
      const event = await outbox.add({ list, record: id, doc });
      try {
        // A flush already running left before this event: the next one takes it.
        for (let turn = 0; turn < 3; turn += 1) {
          const answer = (await outbox.flush()).sent.find((r) => r.id === event.id);
          if (answer?.status === "refused") throw new RecordRefused(String(answer.why ?? "le serveur a refusé cet enregistrement"));
          if (answer) break;
        }
      } catch (error) {
        // Offline, or the server failed: kept in the outbox, sent later. The status chip says that it waits.
        if (error instanceof RecordRefused) throw error;
      } finally {
        writes += 1;
      }
    },
  };
  return place;
}
