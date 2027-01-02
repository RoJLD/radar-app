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
    DUMP_FORMAT: () => DUMP_FORMAT,
    MAX_RECORD_BYTES: () => MAX_RECORD_BYTES,
    RecordRefused: () => RecordRefused,
    artifactPlace: () => artifactPlace,
    createRecords: () => createRecords,
    isListName: () => isListName,
    isRecordId: () => isRecordId,
    localPlace: () => localPlace,
    memoryPlace: () => memoryPlace,
    same: () => same,
    serverPlace: () => serverPlace,
    withFields: () => withFields
  });

  // outbox.js
  var OutboxSendError = class extends Error {
    /** @param {number} status @param {string} message */
    constructor(status, message) {
      super(message);
      this.name = "OutboxSendError";
      this.status = status;
    }
  };
  function jsonSender(url, { fetch = globalThis.fetch.bind(globalThis) } = {}) {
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
  function memoryStore() {
    let events = [];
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
      }
    };
  }
  function done(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function indexedDbStore(name, { indexedDB = globalThis.indexedDB, localStorage } = {}) {
    const key = `${name}:signed-in`;
    const storage = () => {
      try {
        return localStorage ?? globalThis.localStorage ?? null;
      } catch {
        return null;
      }
    };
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
    const store = async (mode) => (await db()).transaction("events", mode).objectStore("events");
    return {
      signedIn: async () => {
        const raw = storage()?.getItem(key);
        if (raw == null) return void 0;
        try {
          const v = JSON.parse(raw);
          return typeof v === "string" || v === null ? v : void 0;
        } catch {
          return void 0;
        }
      },
      setSignedIn: async (owner) => {
        storage()?.setItem(key, JSON.stringify(owner));
      },
      all: async () => (
        /** @type {OutboxEvent[]} */
        await done((await store("readonly")).getAll())
      ),
      add: async (e) => {
        await done((await store("readwrite")).add(e));
      },
      remove: async (ids) => {
        const gone = new Set(ids);
        const s = await store("readwrite");
        const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
        await Promise.all(keys.filter((_, i) => gone.has(
          /** @type {OutboxEvent} */
          values[i].id
        )).map((k) => done(s.delete(k))));
      }
    };
  }
  var SIGN_OUT_QUEUED = Object.freeze(["send", "keep", "drop"]);
  var ownerOf = (e) => typeof e.owner === "string" ? e.owner : null;
  function checkOwner(owner) {
    if (owner === null || typeof owner === "string" && owner !== "") return owner;
    throw new TypeError("an outbox's owner is a person's id (a non-empty string), or null for nobody signed in");
  }
  function createOutbox({ send, store = memoryStore(), newId = () => crypto.randomUUID(), now = () => /* @__PURE__ */ new Date(), owner }) {
    let running = null;
    let owners = owner !== void 0;
    let me = checkOwner(owner === void 0 ? null : owner);
    let state = { pending: 0, flushing: false, error: null, refused: 0, flushed: null, others: 0, elsewhere: false };
    const listeners = /* @__PURE__ */ new Set();
    function tellOne(listener) {
      try {
        listener(state);
      } catch {
      }
    }
    function tell(patch) {
      state = { ...state, ...patch };
      for (const listener of [...listeners]) tellOne(listener);
    }
    async function elsewhere() {
      if (!owners || !store.signedIn) return false;
      try {
        const who = await store.signedIn();
        return who !== void 0 && who !== me;
      } catch {
        return false;
      }
    }
    function split(queue) {
      if (!owners) return { mine: queue, others: [] };
      return { mine: queue.filter((e) => ownerOf(e) === me), others: queue.filter((e) => ownerOf(e) !== me) };
    }
    async function tellDevice(who) {
      try {
        if (store.setSignedIn) await store.setSignedIn(who);
      } catch {
      }
    }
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
        const done3 = { sent: answered, refused: answered.filter((r) => r.status === "refused"), left: after.pending };
        tell({ ...after, flushing: false, error: null, refused: done3.refused.length, flushed: now().toISOString() });
        return done3;
      } catch (err) {
        const e = (
          /** @type {{ status?: unknown, message?: unknown }} */
          err ?? {}
        );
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
        const e = (
          /** @type {OutboxEvent} */
          { ...event, id: typeof event.id === "string" ? event.id : newId(), at: typeof event.at === "string" ? event.at : now().toISOString(), ...owners ? { owner: me } : {} }
        );
        await store.add(e);
        if (listeners.size) tell(await counts());
        return e;
      },
      /** The events waiting to be sent for the person this page is signed in as (all of them with no sign-in), in order. */
      pending: async () => split(await store.all()).mine,
      /** Who this page is signed in as: a person's id, null for nobody; undefined for an app with no sign-in. */
      owner: () => owners ? me : void 0,
      /**
       * The state now, its counts read from the store (events queued by an earlier page included).
       * @returns {Promise<OutboxStatus>}
       */
      async status() {
        state = { ...state, ...await counts() };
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
        if (running) await running.catch(() => void 0);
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
        if (running) await running.catch(() => void 0);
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
          () => void 0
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
        if (!running) running = flushOnce().finally(() => running = null);
        return running;
      },
      /**
       * Flushes on the window's `online` event (a failure waits for the next one); answers the function that stops it.
       * @param {Pick<EventTarget, "addEventListener" | "removeEventListener">} [target]
       * @param {(error: unknown) => void} [onError]
       */
      watch(target = globalThis, onError = () => void 0) {
        const onOnline = () => {
          outbox.flush().catch(onError);
        };
        target.addEventListener("online", onOnline);
        return () => target.removeEventListener("online", onOnline);
      }
    };
    return outbox;
  }

  // reads.js
  var ReadError = class extends Error {
    /** @param {number} status @param {string} message */
    constructor(status, message) {
      super(message);
      this.name = "ReadError";
      this.status = status;
    }
  };
  function memoryReads() {
    const reads = /* @__PURE__ */ new Map();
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
      }
    };
  }
  function done2(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  var SESSION = "";
  var newSession = () => ({ path: SESSION, session: Math.random() });
  var sessionOf = async (rows) => (await done2(rows.get(SESSION)))?.session;
  function indexedDbReads(name, { indexedDB = globalThis.indexedDB } = {}) {
    let opened = null;
    const open = async () => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("reads")) req.result.createObjectStore("reads", { keyPath: "path" }).put(newSession());
      };
      const base = await done2(req);
      base.onversionchange = () => {
        base.close();
        opened = null;
      };
      base.onclose = () => {
        opened = null;
      };
      return base;
    };
    const db = () => {
      opened ??= open().catch((err) => {
        opened = null;
        throw err;
      });
      return opened;
    };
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
      get: (path) => within("readonly", (rows) => done2(rows.get(path))),
      put: (read, session) => within("readwrite", async (rows) => {
        if (await sessionOf(rows) === session) rows.put(read);
      }),
      change: (path, patch, session) => within("readwrite", async (rows) => {
        if (await sessionOf(rows) !== session) return;
        const read = await done2(rows.get(path));
        if (read) rows.put({ ...read, data: patch(read.data) });
      }),
      remove: (path) => within("readwrite", async (rows) => {
        rows.delete(path);
      }),
      clear: () => within("readwrite", async (rows) => {
        rows.clear();
        rows.put(newSession());
      })
    };
  }
  function keepable(res) {
    const marks = (res.headers.get("cache-control") ?? "").toLowerCase().split(",").map((d) => (d.trim().split("=")[0] ?? "").trim());
    return res.ok && !marks.includes("private") && !marks.includes("no-store");
  }
  function ownPath(path) {
    if (!/^\/(?![/\\])[^\t\n\r]*$/.test(path)) throw new TypeError("reads take a path of this app, « /api/... »");
  }
  var NO_ANSWER = "offline: the server did not answer";
  function createReads({ store = memoryReads(), fetch = globalThis.fetch.bind(globalThis), now = () => /* @__PURE__ */ new Date(), timeoutMs = 1e4, storeMs = 2e3 } = {}) {
    let asked = 0;
    let people = 0;
    let clears = 0;
    let cleared = 0;
    const paths = /* @__PURE__ */ new Map();
    const soon = (answer) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the browser's store does not answer")), storeMs);
      answer.then(resolve, reject).finally(() => clearTimeout(timer));
    });
    async function kept(path) {
      const before = clears;
      if (cleared !== before) return void 0;
      const read = await soon(store.get(path)).catch(() => void 0);
      return before === clears ? read : void 0;
    }
    async function forgetAll() {
      const mine = clears += 1;
      await soon(store.clear().then(() => {
        cleared = Math.max(cleared, mine);
      }));
    }
    async function ask(path) {
      let res;
      try {
        res = await fetch(path, { credentials: "same-origin", cache: "no-store", redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        return { failure: new ReadError(0, NO_ANSWER), refused: false };
      }
      const status = res.type === "opaqueredirect" ? 302 : res.status;
      if (!res.ok) return { failure: new ReadError(status, `the server answered ${status}`), refused: status >= 300 && status < 500 && status !== 429 };
      try {
        return { read: { data: await res.json(), at: now().toISOString(), stale: false, error: null }, keep: keepable(res) };
      } catch (err) {
        return { failure: err instanceof SyntaxError ? new ReadError(status, "the server's answer is not JSON") : new ReadError(0, NO_ANSWER), refused: false };
      }
    }
    async function record(path, said, session) {
      if ("failure" in said) {
        const { status } = said.failure;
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
        const turn = asked += 1;
        const calls = paths.get(path) ?? { running: 0, turn: 0, said: null, changed: 0 };
        paths.set(path, calls);
        calls.running += 1;
        try {
          const session = await soon(store.session()).catch(() => null);
          let said = await ask(path);
          samePerson();
          if (calls.said && calls.turn > turn) said = calls.said;
          else if ("read" in said || said.refused) {
            calls.turn = turn;
            calls.said = said;
            if (!("read" in said) || turn > calls.changed) await record(path, said, session).catch(() => void 0);
            samePerson();
          }
          if ("read" in said) return said.read;
          const read = said.refused ? void 0 : await kept(path);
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
        await soon(work()).catch(() => void 0);
      },
      /**
       * Forgets every answer, for every tab: at each sign-in and sign-out. Throws when the store could not be emptied: the
       * last person's data may still be on the device, and this page gives nothing kept until a clear() succeeds.
       * @returns {Promise<void>}
       */
      async clear() {
        people += 1;
        await forgetAll();
      }
    };
  }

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
    let done3 = [];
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
      const last = done3.at(-1);
      if (typing && last?.typed && !undone.length && Date.now() - last.typed < TYPING_MS && last.news.length === news.length && news.every((n) => last.news.some((l) => l.list === n.list && l.id === n.id && same(l.doc, n.before)))) {
        last.news = last.news.map((l) => ({ ...l, doc: news.find((n) => n.list === l.list && n.id === l.id)?.doc ?? null }));
        last.typed = Date.now();
        return { saved: made.saved, undo: () => undoOf(last) };
      }
      return kept({ label: label ?? nameOf?.(news.map(({ list, id, doc, before }) => ({ list, id, doc, before }))) ?? "", news, typed: typing ? Date.now() : 0 }, made);
    }
    function kept(step, made) {
      done3 = [...done3, step].slice(-HISTORY);
      undone = [];
      return { saved: made.saved, undo: () => undoOf(step) };
    }
    const undoOf = (step) => done3.includes(step) ? back(step) : takeBack(step.news);
    function back(step) {
      const u = takeBack(step.news);
      done3 = done3.filter((s) => s !== step);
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
        const step = news.length ? done3.at(-1) : void 0;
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
        const step = replacing ? void 0 : those(done3, about).at(-1);
        return step ? { label: step.label, ...back(step) } : null;
      },
      /** Makes again what `undo` took back last, or null. @param {About} [about] @returns {(Undone & { label: string }) | null} */
      redo(about) {
        const step = replacing ? void 0 : those(undone, about).at(-1);
        if (!step) return null;
        const made = takeBack(step.news.map((s) => ({ ...s, doc: s.before, before: s.doc })));
        undone = undone.filter((s) => s !== step);
        if (made.done) done3 = [...done3, { ...step, typed: 0 }];
        return { label: step.label, ...made };
      },
      /** What can be taken back and made again, the last one first; `about`, as for `undo`. @param {About} [about] */
      history: (about) => ({ undo: those(done3, about).map((s) => s.label).reverse(), redo: those(undone, about).map((s) => s.label).reverse() }),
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
            done3 = [];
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
  function artifactPlace({ own = false, claude = (
    /** @type {any} */
    globalThis.claude
  ), window = globalThis } = {}) {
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
          if (!id) return false;
          base = `data/users/${id}/lists/`;
        }
        return true;
      },
      watch(lists, events) {
        const stops = lists.map(
          (name) => db.collection(base + name).onSnapshot(
            (snap) => {
              const docs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
              events.list(name, docs, !snap.metadata.fromCache);
            },
            events.failed
          )
        );
        return () => stops.forEach((stop) => stop());
      },
      async write({ list, id, doc }) {
        const ref = db.doc(`${base}${list}/${id}`);
        const go = () => doc ? ref.set(doc) : ref.delete();
        try {
          await go();
        } catch (error) {
          if (
            /** @type {any} */
            error?.code !== "unavailable"
          ) throw error;
          await new Promise((resolve) => setTimeout(resolve, 300 + Math.random() * 700));
          await go();
        }
      }
      // Under the list's own path, so that the rules the artifact declares for « trips » hold there too.
    }, (list, g) => `${list}/${g}/records`, () => window.localStorage, "hubkit:records-left");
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
          await many(Object.entries(all).flatMap(([list, docs]) => docs.map((doc) => ({ list: named(list, g), id: doc.id, doc }))), (done3) => progress(done3, total));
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
  var RecordRefused = class extends Error {
    /** @param {string} why */
    constructor(why) {
      super(why);
      this.name = "RecordRefused";
      this.why = why;
    }
  };
  function serverPlace(name, { path = "/api/records", outbox = createOutbox({ send: jsonSender(path), store: indexedDbStore(`${name}-records`) }), reads = createReads({ store: indexedDbReads(`${name}-records-reads`) }), refreshMs = 6e4, window = globalThis, fetch = globalThis.fetch.bind(globalThis) } = {}) {
    let writes = 0;
    const withChange = (data, { list, id, doc, fields }) => {
      const docs = data?.lists?.[list] ?? [];
      const theirs = docs.find((d) => d.id === id);
      const others = docs.filter((d) => d.id !== id);
      return { ...data, lists: { ...data?.lists, [list]: doc ? [...others, theirs && fields ? withFields(theirs, doc, fields) : doc] : others } };
    };
    async function give(lists, data, events, sure) {
      const queued = await outbox.pending();
      const now = queued.reduce((d, e) => withChange(
        d,
        /** @type {Change} */
        { list: e.list, id: e.record, doc: e.doc, fields: e.fields }
      ), data);
      for (const list of lists) events.list(list, now?.lists?.[list] ?? [], sure);
    }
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
            if (before !== writes) continue;
            answered = true;
            await give(lists, read.data, events, true);
            return;
          }
        };
        const look = () => {
          if (window.document?.visibilityState === "hidden") return;
          outbox.flush().catch(() => void 0).then(refresh);
        };
        reads.last(path).then((last) => {
          if (last && !stopped && !answered) return give(lists, last.data, events, false);
        }).catch(() => void 0);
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
        const session = reads.session();
        let before = null;
        const inCopy = (data) => (
          /** @type {RecordDoc | null} */
          data?.lists?.[list]?.find((d) => d.id === id) ?? null
        );
        let kept = doc;
        const keep = async (what) => reads.change(path, (data) => {
          before ??= { doc: inCopy(data) };
          const next = withChange(data, what);
          kept = inCopy(next);
          return next;
        }, await session);
        const putBack = async () => reads.change(path, (data) => before && same(inCopy(data), kept) ? withChange(data, { list, id, doc: before.doc }) : data, await session);
        const event = await outbox.add({ list, record: id, doc, ...fields ? { fields } : {} });
        void keep({ list, id, doc, fields });
        try {
          for (let turn = 0; turn < 3; turn += 1) {
            const answer = (await outbox.flush()).sent.find((r) => r.id === event.id);
            if (answer?.status === "refused") {
              void putBack().then(() => reads.get(path)).catch(() => void 0);
              throw new RecordRefused(String(answer.why ?? "le serveur a refusé cet enregistrement"));
            }
            if (answer) {
              const stored = (
                /** @type {RecordDoc | undefined} */
                answer.doc
              );
              void keep(stored ? { list, id, doc: stored } : { list, id, doc, fields });
              return stored;
            }
          }
        } catch (error) {
          if (error instanceof RecordRefused) throw error;
        } finally {
          writes += 1;
        }
      },
      async replace(all, progress) {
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
        await reads.get(path).catch(() => void 0);
      }
    };
    return place;
  }
  return __toCommonJS(stdin_exports);
})();
