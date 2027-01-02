// @ts-nocheck
/* @hub/web-kit, client/records.js (hub kit/web/scripts/page-bundle.mjs): generated, fix the kit instead. */
var HubRecords = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // <stdin>
  var stdin_exports = {};
  __export(stdin_exports, {
    createRecords: () => createRecords,
    isListName: () => isListName,
    isRecordId: () => isRecordId,
    localPlace: () => localPlace,
    memoryPlace: () => memoryPlace
  });

  // outbox.js
  var SIGN_OUT_QUEUED = Object.freeze(["send", "keep", "drop"]);

  // records.js
  var MAX_RECORD_BYTES = 256 * 1024;
  var DUMP_FORMAT = "hubkit.records/v1";
  var SLOW_MS = 1e4;
  var ECHO_MS = 5e3;
  var HISTORY = 50;
  var TYPING_MS = 5e3;
  var isRecordId = (id) => typeof id === "string" && /^[A-Za-z0-9_.~-]{1,128}$/.test(id) && id !== "." && id !== "..";
  var isListName = (name) => typeof name === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(name);
  function freeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  function plain(doc) {
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new TypeError("a record is an object with an id");
    const json = JSON.stringify(doc);
    const copy = JSON.parse(json);
    if (!isRecordId(copy.id)) throw new TypeError(`a record's id is 1 to 128 letters, digits, « _ . ~ - », not ${JSON.stringify(copy.id)}`);
    if (new TextEncoder().encode(json).length > MAX_RECORD_BYTES) throw new RangeError(`the record ${copy.id} is over ${MAX_RECORD_BYTES / 1024} KiB: keep its files apart`);
    return freeze(copy);
  }
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
  }
  var changedFields = (before, doc) => [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(doc)])].filter((k) => Object.hasOwn(before, k) !== Object.hasOwn(doc, k) || !same(before[k], doc[k]));
  function withFields(theirs, mine, fields) {
    const out = new Map(Object.entries(theirs));
    for (const k of fields) {
      if (Object.hasOwn(mine, k)) out.set(k, mine[k]);
      else out.delete(k);
    }
    return (
      /** @type {T} */
      Object.fromEntries(out)
    );
  }
  function createRecords({ lists, places = [], newId = () => crypto.randomUUID(), now = () => /* @__PURE__ */ new Date(), nameOf }) {
    for (const name of lists) if (!isListName(name) || name === NOW) throw new TypeError(`a list's name is lowercase letters, digits, « _ - », not ${JSON.stringify(name)}`);
    const there = new Map(lists.map((name) => [name, /* @__PURE__ */ new Map()]));
    const waiting = /* @__PURE__ */ new Map();
    const line = [];
    let going = 0;
    const unread = new Set(lists);
    const listeners = /* @__PURE__ */ new Set();
    let place = null;
    let unwatch = () => void 0;
    let broken = null;
    let open = false;
    let replacing = null;
    let done = [];
    let undone = [];
    let gathering = null;
    let slow = false;
    let closed = false;
    let telling = false;
    let opened = () => void 0;
    let refused = () => void 0;
    const ready = new Promise((resolve, reject) => {
      opened = resolve;
      refused = reject;
    });
    ready.catch(() => void 0);
    const timer = setTimeout(() => {
      slow = true;
      tell();
    }, SLOW_MS);
    function tellOne(listener) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
    function tell() {
      if (telling || closed) return;
      telling = true;
      queueMicrotask(() => {
        telling = false;
        if (!closed) [...listeners].forEach(tellOne);
      });
    }
    function listOf(list) {
      const docs = there.get(list);
      if (!docs) throw new TypeError(`no list ${JSON.stringify(list)}: name it in createRecords`);
      return docs;
    }
    function read(list, id) {
      const docs = listOf(list);
      const mine = waiting.get(`${list}/${id}`);
      return mine ? mine.change.doc : docs.get(id) ?? null;
    }
    function start() {
      broken = null;
      unwatch = /** @type {Place} */
      place.watch(lists, {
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
        }
      });
    }
    async function begin() {
      for (const candidate of [...places, memoryPlace()]) {
        let has = false;
        try {
          has = await candidate.open();
        } catch {
        }
        if (closed) return;
        if (has) {
          place = candidate;
          break;
        }
      }
      start();
    }
    function toldBack({ change, before, sent }) {
      const said = listOf(change.list).get(change.id) ?? null;
      if (same(said, change.doc)) return !(sent.length > 1 && same(before, change.doc));
      return ![before, ...sent].some((doc) => same(doc, said));
    }
    async function toPlace(change) {
      const to = (
        /** @type {Place} */
        place
      );
      if (going >= (to.atOnce ?? Infinity)) await new Promise((go) => line.push(() => go(void 0)));
      going += 1;
      try {
        return await to.write(change);
      } finally {
        going -= 1;
        line.shift()?.();
      }
    }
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
        const stored = await toPlace(w.base && change.doc ? { ...change, fields: changedFields(w.base, change.doc) } : change) ?? change.doc;
        w.base = change.doc;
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
    function queue(change) {
      const key = `${change.list}/${change.id}`;
      const w = waiting.get(key) ?? { change, running: false, taken: false, error: null, before: null, base: null, sent: [], waiting: [] };
      w.change = change;
      w.taken = false;
      waiting.set(key, w);
      const saved = new Promise((resolve, reject) => w.waiting.push({ resolve: () => resolve(void 0), reject }));
      queueMicrotask(() => void send(key));
      return (
        /** @type {Promise<void>} */
        saved
      );
    }
    function apply(steps) {
      const saved = Promise.all(steps.map(({ list, id, doc }) => queue({ list, id, doc }))).then(() => void 0);
      saved.catch(() => void 0);
      tell();
      return { saved, undo: () => takeBack(steps) };
    }
    function takeBack(steps) {
      const back2 = steps.filter((s) => same(read(s.list, s.id), s.doc));
      return { ...apply(back2.map((s) => ({ list: s.list, id: s.id, doc: s.before, before: s.doc }))), done: back2.length, kept: steps.length - back2.length, records: steps.map(({ list, id }) => ({ list, id })) };
    }
    function write(changes, { label, history = true, typing = false } = {}) {
      if (closed) throw new Error("the records are closed");
      if (!open) throw new Error("the records are not read yet: wait for ready");
      if (replacing) throw new Error("the records are being replaced: wait for its end");
      const steps = /* @__PURE__ */ new Map();
      for (const c of changes) {
        listOf(c.list);
        let doc = c.put ? plain({ ...c.put, id: c.put.id ?? newId() }) : null;
        const id = doc ? doc.id : c.remove;
        if (!isRecordId(id)) throw new TypeError("a write is { list, put: record } or { list, remove: id }");
        const before = read(c.list, id);
        if (doc && c.from) {
          const from = plain(c.from);
          if (from.id !== id) throw new TypeError(`from is the record ${from.id}, not ${id}`);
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
        last.news = last.news.map((l) => ({ ...l, doc: news.find((n) => n.list === l.list && n.id === l.id)?.doc ?? null }));
        last.typed = Date.now();
        return { saved: made.saved, undo: () => undoOf(last) };
      }
      return kept({ label: label ?? nameOf?.(news.map(({ list, id, doc, before }) => ({ list, id, doc, before }))) ?? "", news, typed: typing ? Date.now() : 0 }, made);
    }
    function kept(step, made) {
      done = [...done, step].slice(-HISTORY);
      undone = [];
      return { saved: made.saved, undo: () => undoOf(step) };
    }
    const undoOf = (step) => done.includes(step) ? back(step) : takeBack(step.news);
    function back(step) {
      const u = takeBack(step.news);
      done = done.filter((s) => s !== step);
      if (u.done) undone = [...undone, step];
      return u;
    }
    function those(steps, about) {
      const mine = typeof about === "function" ? about : (r) => !about || r.list === about.list && (about.id === void 0 || r.id === about.id);
      return steps.filter((s) => s.news.some(mine));
    }
    function read_(dump) {
      if (!dump || dump.format !== DUMP_FORMAT || !dump.lists || typeof dump.lists !== "object") throw new TypeError(`not a copy of records (${DUMP_FORMAT})`);
      return Object.fromEntries(
        Object.entries(dump.lists).map(([list, docs]) => {
          listOf(list);
          if (!Array.isArray(docs)) throw new TypeError(`the copy's list ${list} is not a list`);
          const read2 = docs.map((doc) => {
            if (!isRecordId(doc?.id)) throw new TypeError(`the copy's list ${list} has a record without an id`);
            return plain(doc);
          });
          return [list, [...new Map(read2.map((d) => [d.id, d])).values()]];
        })
      );
    }
    function all(list) {
      const docs = new Map(listOf(list));
      for (const { change } of waiting.values()) {
        if (change.list !== list) continue;
        if (change.doc) docs.set(change.id, change.doc);
        else docs.delete(change.id);
      }
      return [...docs.values()].sort((a, b) => a.id < b.id ? -1 : 1);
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
        const news = [];
        gathering = news;
        try {
          work();
        } finally {
          gathering = null;
          const whole = /* @__PURE__ */ new Map();
          for (const n of news) whole.set(`${n.list}/${n.id}`, { ...n, before: (whole.get(`${n.list}/${n.id}`) ?? n).before });
          news.splice(0, news.length, ...[...whole.values()].filter((n) => !same(n.before, n.doc)));
          if (news.length) kept({ label: label ?? nameOf?.(news) ?? "", news, typed: 0 }, { saved: Promise.resolve(), undo: () => takeBack(news) });
        }
        const step = news.length ? done.at(-1) : void 0;
        const saved = Promise.all(news.map(({ list, id, doc }) => queue({ list, id, doc }))).then(() => void 0);
        saved.catch(() => void 0);
        return { saved, undo: () => step ? undoOf(step) : takeBack([]) };
      },
      /** Removes a record. @param {string} list @param {string} id @param {WriteOptions} [options] */
      remove: (list, id, options) => write([{ list, remove: id }], options),
      /**
       * Takes back this page's last write, then the one before: what it was called, or null when there is none.
       * `about`: only among those of a list, of a record (`{ list, id }`), or of the records a function says yes to.
       * @param {About} [about] @returns {(Undone & { label: string }) | null}
       */
      undo(about) {
        const step = replacing ? void 0 : those(done, about).at(-1);
        return step ? { label: step.label, ...back(step) } : null;
      },
      /** Makes again what `undo` took back last, or null. @param {About} [about] @returns {(Undone & { label: string }) | null} */
      redo(about) {
        const step = replacing ? void 0 : those(undone, about).at(-1);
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
        let before;
        const to = place;
        const go = async (docs) => {
          const whole = Object.fromEntries(lists.map((name) => [name, docs[name] ?? []]));
          const total = Object.values(whole).reduce((n, l) => n + l.length, 0);
          replacing = { done: 0, total };
          tell();
          try {
            while (waiting.size) {
              if ([...waiting.values()].some((w) => w.error)) throw new Error("some records could not be saved: retry or discard them first");
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            before ??= Object.fromEntries(lists.map((name) => [name, all(name)]));
            await /** @type {NonNullable<Place["replace"]>} */
            to.replace(whole, (n) => {
              replacing = { done: n, total };
              tell();
            });
            for (const name of lists) there.set(name, new Map((whole[name] ?? []).map((d) => [d.id, d])));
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
          return go(
            /** @type {Record<string, RecordDoc[]>} */
            before
          );
        };
      },
      /** Stops following the place, for a page that leaves its records. */
      close() {
        closed = true;
        clearTimeout(timer);
        unwatch();
      }
    };
  }
  function memoryPlace(initial = {}) {
    return {
      name: "memory",
      keeps: false,
      open: async () => true,
      watch(lists, events) {
        for (const name of lists) events.list(name, (initial[name] ?? []).map(plain), true);
        return () => void 0;
      },
      write: async () => void 0,
      replace: async () => void 0
    };
  }
  function localPlace(name, { window = globalThis } = {}) {
    const prefix = `${name}:records:`;
    return byGeneration({
      name: "local",
      keeps: true,
      async open() {
        window.localStorage.setItem(`${prefix}?`, "1");
        window.localStorage.removeItem(`${prefix}?`);
        return true;
      },
      watch(lists, events) {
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
            }
          }
          events.list(list, docs, true);
        };
        lists.forEach(read);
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
      }
    }, (list, g) => `${list}-${g}`, () => window.localStorage, `${prefix}?left`);
  }
  var NOW = "records-now";
  var ABANDONED_MS = 60 * 6e4;
  var TURN_MS = 1e4;
  var isGeneration = (g) => typeof g === "string" && /^g[0-9a-z]{1,40}$/.test(g);
  function byGeneration(under, nameOf, memory, key) {
    let now = "";
    let names = [];
    let turn = () => void 0;
    const named = (list, g) => g ? nameOf(list, g) : list;
    const say = (g) => under.write({ list: NOW, id: "now", doc: { id: "now", g } });
    function kept() {
      try {
        const v = JSON.parse(memory().getItem(key) ?? "null");
        if (typeof v?.now === "string" && Array.isArray(v.left)) return { now: v.now, left: v.left.filter((l) => (l?.g === "" || isGeneration(l?.g)) && typeof l.at === "number") };
      } catch {
      }
      return { now: "", left: [] };
    }
    function keep(g, left) {
      try {
        if (left.length) memory().setItem(key, JSON.stringify({ now: g, left }));
        else memory().removeItem(key);
      } catch {
      }
    }
    const once = (list) => new Promise((resolve, reject) => {
      let over = false;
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
        }
      });
      if (over) stop();
    });
    async function many(changes, progress) {
      let next = 0;
      let written = 0;
      const errors = [];
      const one = async () => {
        while (next < changes.length && !errors.length) {
          const change = (
            /** @type {Change} */
            changes[next++]
          );
          try {
            await under.write(change);
            progress?.(written += 1);
          } catch (error) {
            errors.push(error);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(under.atOnce ?? 16, changes.length) }, one));
      if (errors.length) throw errors[0];
    }
    async function clear(g) {
      for (const name of names) await many((await once(named(name, g))).map((d) => ({ list: named(name, g), id: d.id, doc: null })));
    }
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
        let stop = () => void 0;
        let followed = null;
        let known = false;
        const read = /* @__PURE__ */ new Map();
        let shown = false;
        const show = () => {
          if (shown || !known || read.size < lists.length) return;
          shown = true;
          for (const [name, docs] of read) events.list(name, docs, true);
        };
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
              const list = (
                /** @type {string} */
                mine.get(name)
              );
              if (shown) return events.list(list, docs, sure);
              if (sure) read.set(list, docs);
              if (!known) events.list(list, docs, false);
              show();
            },
            failed(error) {
              if (!off && !over) events.failed(error);
            }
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
            const g = isGeneration(doc?.g) ? (
              /** @type {string} */
              doc?.g
            ) : "";
            const mine = kept();
            const gone = first && mine.now === g ? mine.left.filter((l) => l.at < Date.now() - ABANDONED_MS).map((l) => l.g) : [];
            if (gone.length) setTimeout(() => void (off ? void 0 : clean(gone).catch(() => void 0)), TURN_MS);
            if (sure || followed === null) follow(g);
            show();
          },
          failed(error) {
            if (!off) events.failed(error);
          }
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
        keep(was, [...left, { g, at: Date.now() }]);
        try {
          await many(Object.entries(all).flatMap(([list, docs]) => docs.map((doc) => ({ list: named(list, g), id: doc.id, doc }))), (done) => progress(done, total));
          if (now !== was) throw new Error("the records were replaced from another page meanwhile: nothing was changed here");
        } catch (error) {
          await clean([g]).catch(() => void 0);
          throw error;
        }
        await say(g);
        keep(g, [...left, { g: was, at: 0 }]);
        turn(g);
        void (async () => {
          await new Promise((resolve) => setTimeout(resolve, TURN_MS));
          await clean([was]);
        })().catch(() => void 0);
      }
    };
  }
  return __toCommonJS(stdin_exports);
})();
