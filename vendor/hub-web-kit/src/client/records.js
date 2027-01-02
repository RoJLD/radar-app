// The page's records (ADR-2026-12-25-kit-page-base): one store for a page that runs as a Claude artifact today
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
// - What this page wrote is taken back step by step (`undo()`, `redo()`), the last 50 writes.
// - `replace(copy)` puts a whole copy in the place of what is there, seen all at once, in the places that can.
// - On the app's server, two devices that change different fields of one record both keep theirs; of the same field, the
//   last write that arrives wins. In the other places the last write wins, whole.

import { createOutbox, indexedDbStore, jsonSender } from "./outbox.js";
import { createReads, indexedDbReads } from "./reads.js";

/** @typedef {Readonly<{ id: string } & Record<string, any>>} RecordDoc */

/**
 * One write: the record, whole, or null to remove it. `fields`: those the page changed, when the record was there before.
 * @typedef {{ list: string, id: string, doc: RecordDoc | null, fields?: string[] }} Change
 */

/**
 * What a place tells the store: a list as it is there. `sure`: the place has answered (not a copy that may be old).
 * @typedef {{ list(name: string, docs: RecordDoc[], sure: boolean): void, failed(error: unknown): void }} PlaceEvents
 */

/**
 * Where the records are kept. `open` answers false when this page has no such place. `write` resolves once the place has
 * the record, or will have it whatever happens to the page (the outbox); it answers the record as the place has it, when
 * that is not the one written (another device's fields are in it). `keeps`: whether it outlives the page. `echoes`:
 * whether `watch` tells this page's own writes too, before or after `write` resolves. `atOnce`: how many writes it takes at
 * the same time (no limit when it is left out).
 * @typedef {{
 *   name: string,
 *   keeps: boolean,
 *   echoes?: boolean,
 *   atOnce?: number,
 *   open(): Promise<boolean>,
 *   watch(lists: readonly string[], events: PlaceEvents): () => void,
 *   write(change: Change): Promise<RecordDoc | void>,
 *   replace?(lists: Record<string, RecordDoc[]>, progress: (done: number, total: number) => void): Promise<void>,
 * }} Place
 */

/**
 * The store's state, for the page to show. `loading` (`slow` after 10 s), then `saved`, `saving`, or `error` with the
 * last `error` and how many writes `failed`. `place`: the place's name, and `keeps`: false when closing the page loses
 * everything, which the page must say. `replacing`: how far `replace` is.
 * @typedef {{ state: "loading" | "saved" | "saving" | "error", slow: boolean, place: string | null, keeps: boolean, saving: number, failed: number, error: unknown, replacing: { done: number, total: number } | null }} RecordsStatus
 */

/** What a write answers: `saved` settles with the place's answer; `undo` puts back what was there. @typedef {{ saved: Promise<void>, undo: () => Undone }} Written */

/** A write's records, as they were and as they became (null: not there). @typedef {{ list: string, id: string, doc: RecordDoc | null, before: RecordDoc | null }[]} News */
/** A write in the history; `typed`: when its last letter was written, for a text saved as it is typed. @typedef {{ label: string, news: News, typed: number }} Step */
/** @typedef {{ label?: string, history?: boolean, typing?: boolean }} WriteOptions */
/** `from`: the record as the page's form had it when it opened. What the form left as it was stays as it is now. @typedef {WriteOptions & { from?: RecordDoc | null }} PutOptions */
/** What an undo is limited to: a list, a record, or what a function says yes to. @typedef {{ list: string, id?: string } | ((record: { list: string, id: string }) => boolean)} About */

/** An undo: how many records it put back (`done`), and how many it left alone, changed since by another write (`kept`); `records`: those of the step. @typedef {Written & { done: number, kept: number, records: { list: string, id: string }[] }} Undone */

/** The most a record weighs, as JSON: the artifact database's limit. */
export const MAX_RECORD_BYTES = 256 * 1024;
export const DUMP_FORMAT = "hubkit.records/v1";
const SLOW_MS = 10_000;
/** How long a write the place has taken stays shown over a list that does not say it yet. */
const ECHO_MS = 5000;
/** How many writes can be taken back. */
const HISTORY = 50;
/** How long a text being typed stays one step. */
const TYPING_MS = 5000;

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
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/** The fields that differ from one record to the next, those added and taken off included. @param {RecordDoc} before @param {RecordDoc} doc */
const changedFields = (before, doc) => [...new Set([...Object.keys(before), ...Object.keys(doc)])].filter((k) => Object.hasOwn(before, k) !== Object.hasOwn(doc, k) || !same(before[k], doc[k]));

/**
 * A record with the fields a page changed, over what another device made of it. A field is taken whole, a list in it too.
 * @template {{ id: string } & Record<string, any>} T
 * @param {T} theirs @param {T} mine @param {readonly string[]} fields @returns {T}
 */
export function withFields(theirs, mine, fields) {
  const out = new Map(Object.entries(theirs));
  for (const k of fields) {
    if (Object.hasOwn(mine, k)) out.set(k, mine[k]);
    else out.delete(k);
  }
  return /** @type {T} */ (Object.fromEntries(out));
}

/**
 * The records of a page. `lists`: their names. `places`: where they may be kept, the first one this page has is taken;
 * with none, they live in memory and `status().keeps` is false. `nameOf`: the name in the history of a write that has no
 * `label`, from its records (`[{ list, id, doc, before }]`: `before` null for a new one, `doc` null for a removal).
 * @param {{ lists: readonly string[], places?: readonly Place[], newId?: () => string, now?: () => Date, nameOf?: (changes: News) => string }} options
 */
export function createRecords({ lists, places = [], newId = () => crypto.randomUUID(), now = () => new Date(), nameOf }) {
  for (const name of lists) if (!isListName(name) || name === NOW) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
  /** What the place said last. @type {Map<string, Map<string, RecordDoc>>} */
  const there = new Map(lists.map((name) => [name, new Map()]));
  /**
   * The writes the place does not have yet, or has taken and not told back yet (`taken`), by « list/id ». `before`: what
   * the place said when the first left; `sent`: what left since. `base`: what the place took last, that the next write changes.
   * @type {Map<string, { change: Change, running: boolean, taken: boolean, error: unknown, before: RecordDoc | null, base: RecordDoc | null, sent: (RecordDoc | null)[], waiting: { resolve: () => void, reject: (error: unknown) => void }[] }>}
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
  /** A replacement on its way: how many records are written. @type {{ done: number, total: number } | null} */
  let replacing = null;
  /** This page's writes that can be taken back, and those taken back. @type {Step[]} */
  let done = [];
  /** @type {Step[]} */
  let undone = [];
  /** The writes of a gesture made of several, while it is made. @type {News | null} */
  let gathering = null;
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

  /** One write to the place, once it has room for it. @param {Change} change @returns {Promise<RecordDoc | void>} */
  async function toPlace(change) {
    const to = /** @type {Place} */ (place);
    if (going >= (to.atOnce ?? Infinity)) await new Promise((go) => line.push(() => go(undefined)));
    going += 1;
    try {
      return await to.write(change);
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
    if (!w.sent.length) w.before = w.base = listOf(change.list).get(change.id) ?? null;
    w.sent.push(change.doc);
    const asked = w.waiting.splice(0);
    try {
      const stored = (await toPlace(w.base && change.doc ? { ...change, fields: changedFields(w.base, change.doc) } : change)) ?? change.doc;
      // (a write refused is not what the next one starts from: its fields go again)
      w.base = change.doc;
      // (a place that echoes tells it itself, and maybe another person's write since: not to be covered)
      if (!place?.echoes) {
        if (stored) listOf(change.list).set(change.id, freeze(stored));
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
    const w = waiting.get(key) ?? { change, running: false, taken: false, error: null, before: null, base: null, sent: [], waiting: [] };
    w.change = change;
    w.taken = false;
    waiting.set(key, w);
    const saved = new Promise((resolve, reject) => w.waiting.push({ resolve: () => resolve(undefined), reject }));
    // After this turn: several writes of one record in a row are one.
    queueMicrotask(() => void send(key));
    return /** @type {Promise<void>} */ (saved);
  }

  /** @param {News} steps @returns {Written} */
  function apply(steps) {
    const saved = Promise.all(steps.map(({ list, id, doc }) => queue({ list, id, doc }))).then(() => undefined);
    saved.catch(() => undefined); // (told by status() to a page that does not wait for it)
    tell();
    return { saved, undo: () => takeBack(steps) };
  }

  /** Puts records back as they were before their writes, but those changed since. @param {News} steps @returns {Undone} */
  function takeBack(steps) {
    const back = steps.filter((s) => same(read(s.list, s.id), s.doc));
    return { ...apply(back.map((s) => ({ list: s.list, id: s.id, doc: s.before, before: s.doc }))), done: back.length, kept: steps.length - back.length, records: steps.map(({ list, id }) => ({ list, id })) };
  }

  /**
   * Several writes as one gesture, with one undo: a record to keep, or `{ remove: id }`. They are checked before any is
   * made; the place then takes them one by one, so a failure can leave some of them waiting.
   * `label`: its name in the history (« Voyage supprimé »); `history: false` keeps it out (what the page does by itself).
   * `typing: true`: a text saved as it is typed. Its writes, each within five seconds of the last, are one step.
   * `from`, beside a `put`: the record a form was filled with. Only the fields that differ from it are put, over the record
   * as it is now: another device's change, come while the form was open, is not covered by what the form still shows.
   * @param {{ list: string, put?: { id?: string } & Record<string, any>, from?: RecordDoc | null, remove?: string }[]} changes
   * @param {WriteOptions} [options]
   * @returns {Written}
   */
  function write(changes, { label, history = true, typing = false } = {}) {
    if (closed) throw new Error("the records are closed");
    if (!open) throw new Error("the records are not read yet: wait for ready");
    if (replacing) throw new Error("the records are being replaced: wait for its end");
    /** @type {Map<string, { list: string, id: string, doc: RecordDoc | null, before: RecordDoc | null }>} */
    const steps = new Map();
    for (const c of changes) {
      listOf(c.list);
      let doc = c.put ? plain({ ...c.put, id: c.put.id ?? newId() }) : null;
      const id = doc ? doc.id : c.remove;
      if (!isRecordId(id)) throw new TypeError("a write is { list, put: record } or { list, remove: id }");
      const before = read(c.list, id);
      if (doc && c.from) {
        const from = plain(c.from);
        if (from.id !== id) throw new TypeError(`from is the record ${from.id}, not ${id}`);
        // (removed meanwhile: it comes back whole, nothing typed is lost)
        if (before) doc = plain(withFields(before, doc, changedFields(from, doc)));
      }
      steps.set(`${c.list}/${id}`, { list: c.list, id, doc, before });
    }
    const news = [...steps.values()].filter((s) => !same(s.before, s.doc));
    const made = apply(news);
    if (gathering && history) gathering.push(...news);
    if (!history || !news.length || gathering) return made;
    const last = done.at(-1);
    if (typing && last?.typed && !undone.length && Date.now() - last.typed < TYPING_MS && last.news.length === news.length && news.every((n) => last.news.some((l) => l.list === n.list && l.id === n.id && same(l.doc, n.before)))) {
      // The same step goes on: from what was there before its first letter to what is there now.
      last.news = last.news.map((l) => ({ ...l, doc: news.find((n) => n.list === l.list && n.id === l.id)?.doc ?? null }));
      last.typed = Date.now();
      return { saved: made.saved, undo: () => undoOf(last) };
    }
    return kept({ label: label ?? nameOf?.(news.map(({ list, id, doc, before }) => ({ list, id, doc, before }))) ?? "", news, typed: typing ? Date.now() : 0 }, made);
  }

  /**
   * Keeps a write in the history. Its own undo, a toast's button, takes it out of there too.
   * @param {Step} step @param {Written} made @returns {Written}
   */
  function kept(step, made) {
    done = [...done, step].slice(-HISTORY);
    undone = [];
    return { saved: made.saved, undo: () => undoOf(step) };
  }
  /** @param {Step} step */
  const undoOf = (step) => (done.includes(step) ? back(step) : takeBack(step.news));

  /** Takes a step of the history back. One whose records all changed since is no longer a step. @param {Step} step */
  function back(step) {
    const u = takeBack(step.news);
    done = done.filter((s) => s !== step);
    if (u.done) undone = [...undone, step];
    return u;
  }
  /** The steps that are about what the page asks. @param {Step[]} steps @param {About} [about] */
  function those(steps, about) {
    const mine = typeof about === "function" ? about : (/** @type {{ list: string, id: string }} */ r) => !about || (r.list === about.list && (about.id === undefined || r.id === about.id));
    return steps.filter((s) => s.news.some(mine));
  }

  /** A copy's lists, checked whole before anything is written. @param {any} dump @returns {Record<string, RecordDoc[]>} */
  function read_(dump) {
    if (!dump || dump.format !== DUMP_FORMAT || !dump.lists || typeof dump.lists !== "object") throw new TypeError(`not a copy of records (${DUMP_FORMAT})`);
    return Object.fromEntries(
      Object.entries(dump.lists).map(([list, docs]) => {
        listOf(list);
        if (!Array.isArray(docs)) throw new TypeError(`the copy's list ${list} is not a list`);
        const read = docs.map((doc) => {
          if (!isRecordId(doc?.id)) throw new TypeError(`the copy's list ${list} has a record without an id`);
          return plain(doc);
        });
        // (the same record twice: the last one, as a write after the other)
        return [list, [...new Map(read.map((d) => [d.id, d])).values()]];
      }),
    );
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

    /**
     * Adds or replaces a record, whole; without an id, it is given one. A form gives `from`, the record it was opened with.
     * @param {string} list @param {{ id?: string } & Record<string, any>} record @param {PutOptions} [options]
     */
    put: (list, record, { from, ...options } = {}) => write([{ list, put: record, from }], options),

    /**
     * Makes one step of several writes: `work` calls put, remove and write, and reads what they did, all before it returns
     * (nothing asynchronous in it).
     * @param {() => void} work @param {{ label?: string }} [options] @returns {Written}
     */
    together(work, { label } = {}) {
      if (gathering) {
        work();
        return { saved: Promise.resolve(), undo: () => takeBack([]) };
      }
      /** @type {News} */
      const news = [];
      gathering = news;
      try {
        work();
      } finally {
        gathering = null;
        // (what was written before an error is a step too: it can be taken back)
        /** @type {Map<string, News[number]>} */
        const whole = new Map();
        for (const n of news) whole.set(`${n.list}/${n.id}`, { ...n, before: (whole.get(`${n.list}/${n.id}`) ?? n).before });
        news.splice(0, news.length, ...[...whole.values()].filter((n) => !same(n.before, n.doc)));
        if (news.length) kept({ label: label ?? nameOf?.(news) ?? "", news, typed: 0 }, { saved: Promise.resolve(), undo: () => takeBack(news) });
      }
      const step = news.length ? done.at(-1) : undefined;
      const saved = Promise.all(news.map(({ list, id, doc }) => queue({ list, id, doc }))).then(() => undefined);
      saved.catch(() => undefined);
      return { saved, undo: () => (step ? undoOf(step) : takeBack([])) };
    },

    /** Removes a record. @param {string} list @param {string} id @param {WriteOptions} [options] */
    remove: (list, id, options) => write([{ list, remove: id }], options),

    /**
     * Takes back this page's last write, then the one before: what it was called, or null when there is none.
     * `about`: only among those of a list, of a record (`{ list, id }`), or of the records a function says yes to.
     * @param {About} [about] @returns {(Undone & { label: string }) | null}
     */
    undo(about) {
      const step = replacing ? undefined : those(done, about).at(-1);
      return step ? { label: step.label, ...back(step) } : null;
    },

    /** Makes again what `undo` took back last, or null. @param {About} [about] @returns {(Undone & { label: string }) | null} */
    redo(about) {
      const step = replacing ? undefined : those(undone, about).at(-1);
      if (!step) return null;
      const made = takeBack(step.news.map((s) => ({ ...s, doc: s.before, before: s.doc })));
      undone = undone.filter((s) => s !== step);
      if (made.done) done = [...done, { ...step, typed: 0 }];
      return { label: step.label, ...made };
    },

    /** What can be taken back and made again, the last one first; `about`, as for `undo`. @param {About} [about] */
    history: (about) => ({ undo: those(done, about).map((s) => s.label).reverse(), redo: those(undone, about).map((s) => s.label).reverse() }),

    /** @returns {RecordsStatus} */
    status() {
      const failed = [...waiting.values()].filter((w) => w.error);
      const error = failed[0]?.error ?? broken;
      const saving = [...waiting.values()].filter((w) => !w.error && !w.taken).length;
      const state = error ? "error" : !open ? "loading" : saving || replacing ? "saving" : "saved";
      return { state, slow: slow && !open, place: place?.name ?? null, keeps: place?.keeps ?? false, saving, failed: failed.length, error, replacing };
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

    /** Tells the listeners again: something they draw beside the records has changed (the files are there). */
    redraw: tell,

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
     * @param {any} dump @param {WriteOptions} [options]
     * @returns {Written}
     */
    load: (dump, options) => write(Object.entries(read_(dump)).flatMap(([list, docs]) => docs.map((put) => ({ list, put }))), options),

    /** Whether `replace` can put a whole copy at once where the records are kept. */
    canReplace: () => !!place?.replace,

    /**
     * Puts a copy in the place of everything there, for every page, all at once: until the last record is written,
     * nothing has changed, and a failure or a closed page leaves what was there. The page's own writes wait for its end.
     * Resolves to a function that puts back what was there, in the same way.
     * @param {any} dump
     * @returns {Promise<() => Promise<void>>}
     */
    async replace(dump) {
      const next = read_(dump);
      if (!open || closed) throw new Error("the records are not read yet: wait for ready");
      if (!place?.replace) throw new Error(`the place « ${place?.name} » cannot replace everything at once`);
      if (replacing) throw new Error("the records are being replaced: wait for its end");
      /** @type {Record<string, RecordDoc[]> | undefined} */
      let before;
      const to = place;
      /** @param {Record<string, RecordDoc[]>} docs */
      const go = async (docs) => {
        const whole = Object.fromEntries(lists.map((name) => [name, docs[name] ?? []]));
        const total = Object.values(whole).reduce((n, l) => n + l.length, 0);
        replacing = { done: 0, total };
        tell();
        try {
          // What was written just before goes first.
          while (waiting.size) {
            if ([...waiting.values()].some((w) => w.error)) throw new Error("some records could not be saved: retry or discard them first");
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          before ??= Object.fromEntries(lists.map((name) => [name, all(name)]));
          await /** @type {NonNullable<Place["replace"]>} */ (to.replace)(whole, (n) => {
            replacing = { done: n, total };
            tell();
          });
          for (const name of lists) there.set(name, new Map((whole[name] ?? []).map((d) => [d.id, d])));
          // What came before speaks of records that are no longer there.
          done = [];
          undone = [];
        } finally {
          replacing = null;
          tell();
        }
      };
      await go(next);
      return async () => {
        if (replacing) throw new Error("the records are being replaced: wait for its end");
        return go(/** @type {Record<string, RecordDoc[]>} */ (before));
      };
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
    replace: async () => undefined,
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
  return byGeneration({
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
  }, (list, g) => `${list}-${g}`, () => window.localStorage, `${prefix}?left`);
}

/**
 * The artifact's own database (capability `db`): a list is a collection, shared by those who open the artifact. With
 * `own: true`, each person has their lists, which nobody else reads (capability `user` declared too): under
 * data/users/<id>/lists/.
 * An artifact whose rules say who may write its lists gives « records-now » the strictest of these levels: whoever writes
 * there chooses what everyone reads.
 * A list too large for the platform to read whole (it says so for ever) never opens.
 * @param {{ own?: boolean, claude?: { use(name: string): Promise<any> } | undefined, window?: any }} [options]
 * @returns {Place}
 */
export function artifactPlace({ own = false, claude = /** @type {any} */ (globalThis).claude, window = globalThis } = {}) {
  /** @type {any} */
  let db = null;
  let base = "";
  return byGeneration({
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
    // Under the list's own path, so that the rules the artifact declares for « trips » hold there too.
  }, (list, g) => `${list}/${g}/records`, () => window.localStorage, "hubkit:records-left");
}

/** The list that says which generation of the others is the current one, in its record « now ». */
const NOW = "records-now";
/** How long a generation nobody points to is left alone: it may be on its way, from another page. */
const ABANDONED_MS = 60 * 60_000;
/** How long the other pages have to turn to a new generation before the last one is removed. */
const TURN_MS = 10_000;
/** @typedef {{ g: string, at: number }} Left a generation left to remove: when it was begun, 0 for one that was replaced */
/** A generation's name as a replacement makes it: it goes into a path. @param {unknown} g */
const isGeneration = (g) => typeof g === "string" && /^g[0-9a-z]{1,40}$/.test(g);

/**
 * A place whose lists can be replaced all at once, over one that only writes record by record. A replacement is written
 * beside, in lists of another name; one last write, the record « now » of the list « records-now »,
 * makes every page read those instead. Before a first replacement nothing is different: the lists have their own names.
 * What was there is removed ten seconds later by the page that replaced it; when that page is closed before, by the next
 * one that opens in the same browser, which remembers it (`memory`), and what was left half written an hour later at least.
 * The record « now » only says what to read, never what to erase: in a shared artifact someone else may have written it.
 * @param {Place} under
 * @param {(list: string, g: string) => string} nameOf the name of a list in a generation
 * @param {() => Storage} memory this browser's own, which may throw: what is left to remove then stays
 * @param {string} key
 * @returns {Place}
 */
function byGeneration(under, nameOf, memory, key) {
  /** The current generation: « » for the lists of their own names. */
  let now = "";
  /** @type {readonly string[]} */
  let names = [];
  /** Makes the page follow another generation. @type {(g: string) => void} */
  let turn = () => undefined;
  /** @param {string} list @param {string} g */
  const named = (list, g) => (g ? nameOf(list, g) : list);

  /** Says which generation is the current one. @param {string} g */
  const say = (g) => under.write({ list: NOW, id: "now", doc: { id: "now", g } });

  /** What this browser has left to remove once `now` is the current generation. @returns {{ now: string, left: Left[] }} */
  function kept() {
    try {
      const v = JSON.parse(memory().getItem(key) ?? "null");
      if (typeof v?.now === "string" && Array.isArray(v.left)) return { now: v.now, left: v.left.filter((/** @type {any} */ l) => (l?.g === "" || isGeneration(l?.g)) && typeof l.at === "number") };
    } catch {
      // no storage here, or not ours
    }
    return { now: "", left: [] };
  }
  /** @param {string} g @param {Left[]} left */
  function keep(g, left) {
    try {
      if (left.length) memory().setItem(key, JSON.stringify({ now: g, left }));
      else memory().removeItem(key);
    } catch {
      // (what a page closed too early leaves then stays: it takes room, and nobody reads it)
    }
  }

  /** One list, read once. @param {string} list @returns {Promise<RecordDoc[]>} */
  const once = (list) =>
    new Promise((resolve, reject) => {
      let over = false;
      /** @type {(() => void) | undefined} */
      let stop;
      const end = () => {
        over = true;
        stop?.();
      };
      stop = under.watch([list], {
        list(_, docs, sure) {
          if (over || !sure) return;
          end();
          resolve(docs);
        },
        failed(error) {
          if (over) return;
          end();
          reject(error);
        },
      });
      if (over) stop();
    });

  /** Many writes, as many at a time as the place takes. @param {Change[]} changes @param {(done: number) => void} [progress] */
  async function many(changes, progress) {
    let next = 0;
    let written = 0;
    /** @type {unknown[]} */
    const errors = [];
    const one = async () => {
      while (next < changes.length && !errors.length) {
        const change = /** @type {Change} */ (changes[next++]);
        try {
          await under.write(change);
          progress?.((written += 1));
        } catch (error) {
          errors.push(error);
        }
      }
    };
    // (all of them ended, a failure included: nothing is still being written when what was is removed)
    await Promise.all(Array.from({ length: Math.min(under.atOnce ?? 16, changes.length) }, one));
    if (errors.length) throw errors[0];
  }

  /** @param {string} g */
  async function clear(g) {
    for (const name of names) await many((await once(named(name, g))).map((d) => ({ list: named(name, g), id: d.id, doc: null })));
  }

  /** Removes generations nobody reads any more. @param {string[]} gone */
  async function clean(gone) {
    for (const g of gone) if (g !== now) await clear(g);
    const was = kept();
    keep(was.now, was.left.filter((l) => !gone.includes(l.g)));
  }

  return {
    ...under,
    watch(lists, events) {
      names = lists;
      let off = false;
      /** @type {() => void} */
      let stop = () => undefined;
      /** @type {string | null} */
      let followed = null;
      /** Whether the database has said which generation is the current one: a kept copy may name an old one. */
      let known = false;
      /** What the followed generation said for sure, until it is all shown together. @type {Map<string, RecordDoc[]>} */
      const read = new Map();
      let shown = false;
      const show = () => {
        if (shown || !known || read.size < lists.length) return;
        shown = true;
        for (const [name, docs] of read) events.list(name, docs, true);
      };
      /** @param {string} g */
      const follow = (g) => {
        if (off || followed === g) return;
        stop();
        followed = now = g;
        read.clear();
        shown = false;
        const mine = new Map(lists.map((l) => [named(l, g), l]));
        let over = false;
        const end = under.watch([...mine.keys()], {
          list(name, docs, sure) {
            if (off || over) return;
            const list = /** @type {string} */ (mine.get(name));
            if (shown) return events.list(list, docs, sure);
            if (sure) read.set(list, docs);
            // (a first copy that may be old is better than nothing; half of a new generation is not)
            if (!known) events.list(list, docs, false);
            show();
          },
          failed(error) {
            if (!off && !over) events.failed(error);
          },
        });
        stop = () => {
          over = true;
          end();
        };
      };
      const stopNow = under.watch([NOW], {
        list(_, docs, sure) {
          const doc = docs.find((d) => d.id === "now") ?? null;
          const first = sure && !known;
          if (sure) known = true;
          const g = isGeneration(doc?.g) ? /** @type {string} */ (doc?.g) : "";
          const mine = kept();
          // What a page of this browser, closed too early, did not remove; only while its own replacement is what is read.
          const gone = first && mine.now === g ? mine.left.filter((l) => l.at < Date.now() - ABANDONED_MS).map((l) => l.g) : [];
          if (gone.length) setTimeout(() => void (off ? undefined : clean(gone).catch(() => undefined)), TURN_MS);
          if (sure || followed === null) follow(g);
          show();
        },
        failed(error) {
          if (!off) events.failed(error);
        },
      });
      turn = follow;
      return () => {
        off = true;
        stopNow();
        stop();
      };
    },
    write: (change) => under.write({ ...change, list: named(change.list, now) }),

    async replace(all, progress) {
      const total = Object.values(all).reduce((n, l) => n + l.length, 0);
      const g = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const was = now;
      const before = kept();
      const left = before.now === was ? before.left : [];
      // Kept before anything is written: what a closed page leaves is known to the next one.
      keep(was, [...left, { g, at: Date.now() }]);
      try {
        await many(Object.entries(all).flatMap(([list, docs]) => docs.map((doc) => ({ list: named(list, g), id: doc.id, doc }))), (done) => progress(done, total));
        if (now !== was) throw new Error("the records were replaced from another page meanwhile: nothing was changed here");
      } catch (error) {
        // (what cannot be removed now stays in this browser's memory, for a next page)
        await clean([g]).catch(() => undefined);
        throw error;
      }
      // The one write that changes what every page reads. What was there is now what is left to remove.
      await say(g);
      keep(g, [...left, { g: was, at: 0 }]);
      turn(g);
      void (async () => {
        // The other pages first turn to the new lists: they must not see the old ones empty themselves.
        await new Promise((resolve) => setTimeout(resolve, TURN_MS));
        await clean([was]);
      })().catch(() => undefined); // (kept in this browser's memory: its next page removes them)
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
 * @param {{ path?: string, outbox?: ReturnType<typeof createOutbox>, reads?: ReturnType<typeof createReads>, refreshMs?: number, window?: any, fetch?: typeof globalThis.fetch }} [options]
 */
export function serverPlace(name, { path = "/api/records", outbox = createOutbox({ send: jsonSender(path), store: indexedDbStore(`${name}-records`) }), reads = createReads({ store: indexedDbReads(`${name}-records-reads`) }), refreshMs = 60_000, window = globalThis, fetch = globalThis.fetch.bind(globalThis) } = {}) {
  /** Raised by each write: a read asked before it does not know it. */
  let writes = 0;

  /** What the server said last, with a write in it. @param {any} data @param {Change} change */
  const withChange = (data, { list, id, doc, fields }) => {
    /** @type {RecordDoc[]} */
    const docs = data?.lists?.[list] ?? [];
    const theirs = docs.find((d) => d.id === id);
    const others = docs.filter((d) => d.id !== id);
    return { ...data, lists: { ...data?.lists, [list]: doc ? [...others, theirs && fields ? withFields(theirs, doc, fields) : doc] : others } };
  };

  /** The lists with this device's waiting writes over them. @param {readonly string[]} lists @param {any} data @param {PlaceEvents} events @param {boolean} sure */
  async function give(lists, data, events, sure) {
    const queued = await outbox.pending();
    const now = queued.reduce((d, e) => withChange(d, /** @type {Change} */ ({ list: e.list, id: e.record, doc: e.doc, fields: e.fields })), data);
    for (const list of lists) events.list(list, now?.lists?.[list] ?? [], sure);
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

    async write({ list, id, doc, fields }) {
      writes += 1;
      // Asked now, waited for only by the kept copy: the outbox takes the event before anything else can happen on the
      // page. A sign-out in the next task would otherwise leave it with no author, or with the next person's name.
      const session = reads.session();
      /** The record the copy held before this write. @type {{ doc: RecordDoc | null } | null} */
      let before = null;
      const inCopy = (/** @type {any} */ data) => /** @type {RecordDoc | null} */ (data?.lists?.[list]?.find((/** @type {RecordDoc} */ d) => d.id === id) ?? null);
      /** What this write made of it there: with its fields only, a newer read may have others. @type {RecordDoc | null} */
      let kept = doc;
      const keep = async (/** @type {Change} */ what) => reads.change(path, (data) => {
        before ??= { doc: inCopy(data) };
        const next = withChange(data, what);
        kept = inCopy(next);
        return next;
      }, await session);
      // (only over this write: a read, or another write, may have come since)
      const putBack = async () => reads.change(path, (data) => (before && same(inCopy(data), kept) ? withChange(data, { list, id, doc: before.doc }) : data), await session);
      const event = await outbox.add({ list, record: id, doc, ...(fields ? { fields } : {}) });
      // The copy on the device holds it from now on, whoever sends it (this page, a later one, the status chip): the
      // server may stop before the next read, and the record of before would then be written over this one.
      void keep({ list, id, doc, fields });
      try {
        // A flush already running left before this event: the next one takes it.
        for (let turn = 0; turn < 3; turn += 1) {
          const answer = (await outbox.flush()).sent.find((r) => r.id === event.id);
          // From here on nothing is waited for: a later write of this record starts only once this one is over, and a
          // sign-out that waited for the same flush would then go before it. The copy is changed in the order asked.
          if (answer?.status === "refused") {
            // (what was there before may be refused too, or gone since: the server says, when it can)
            void putBack().then(() => reads.get(path)).catch(() => undefined);
            throw new RecordRefused(String(answer.why ?? "le serveur a refusé cet enregistrement"));
          }
          if (answer) {
            // Again: a read asked in between may have kept the lists without it.
            const stored = /** @type {RecordDoc | undefined} */ (answer.doc);
            void keep(stored ? { list, id, doc: stored } : { list, id, doc, fields });
            return stored;
          }
        }
      } catch (error) {
        // Offline, or the server failed: kept in the outbox, sent later. The status chip says that it waits.
        if (error instanceof RecordRefused) throw error;
      } finally {
        writes += 1;
      }
    },

    async replace(all, progress) {
      // As it begins: whoever signs in before the server has answered does not get this copy.
      const session = reads.session();
      await outbox.flush();
      if ((await outbox.pending()).length) throw new RecordRefused("des modifications attendent encore d'être envoyées");
      const total = Object.values(all).reduce((n, l) => n + l.length, 0);
      writes += 1;
      try {
        const res = await fetch(`${path}/replace`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ lists: all }) });
        if (!res.ok) throw new RecordRefused((await res.json().catch(() => null))?.why ?? `le serveur a répondu ${res.status}`);
        progress(total, total);
        await reads.change(path, (data) => ({ ...data, lists: { ...data?.lists, ...all } }), await session);
      } finally {
        writes += 1;
      }
      // What this device shows offline is the new copy too.
      await reads.get(path).catch(() => undefined);
    },
  };
  return place;
}
