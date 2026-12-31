// The page's side of the vault (ADR-2026-12-25-kit-vault): the records of a page whose data stays sealed on the
// PC (@hub/web-kit/vault), read once the person has given their phrase. The records themselves are the kit's
// (/kit/records.js), over the vault's own place:
//   import { createRecords } from "/kit/records.js";
//   import { createVault } from "/kit/vault.js";
//   const vault = createVault();
//   vault.subscribe(() => {
//     if (vault.status().state !== "open") { records?.close(); records = null; return drawLock(); }
//     records ??= createRecords({ lists: ["entries"], places: [vault.place()] });
//   });
// A browser module, plain JavaScript with its types in JSDoc, served as it is.
//
// - Nothing stays on the device: no outbox, no last reads. Without the server there is nothing to read, and a write that
//   did not reach it fails, on the screen, instead of waiting in the browser in clear.
// - What opens the vault for this page is kept for this tab only (sessionStorage), so a reload does not ask the phrase
//   again. It is worth nothing once the vault is closed.
// - A key pressed or a touch keeps it open, told to the server once a minute at most; a page left alone closes with it.

export const VAULT_HEADER = "x-vault";
const TOUCH_MS = 60_000;

/** @typedef {import("./records.js").Place} Place */
/**
 * `state`: `loading`, `new` (to create), `closed`, `open`, or `away` when the server does not answer. `recovery`: the
 * recovery key's public half, to show when the vault is created. `recoveryChanged`: the app names another one now.
 * `unreadable`: how many records did not open at the last read; not zero is for the page to say.
 * @typedef {{ state: "loading" | "new" | "closed" | "open" | "away", recovery: string, recoveryChanged: boolean, closesInMs: number, unreadable: number }} VaultStatus
 */

/** What the server refused, in the person's words. `code`: phrase, wait, weak, closed, exists, new, recovery, record. */
export class VaultError extends Error {
  /** @param {string} code @param {string} why */
  constructor(code, why) {
    super(why);
    this.name = "VaultError";
    this.code = code;
    this.why = why;
  }
}

/**
 * The vault of this page's app.
 * @param {{ path?: string, window?: any, fetch?: typeof fetch }} [options]
 */
export function createVault({ path = "/api/vault", window = globalThis, fetch = (...a) => globalThis.fetch(...a) } = {}) {
  const KEPT = `vault:${path}`;
  /** @type {VaultStatus} */
  let status = { state: "loading", recovery: "", recoveryChanged: false, closesInMs: 0, unreadable: 0 };
  /** @type {string | null} */
  let token = null;
  try {
    token = window.sessionStorage.getItem(KEPT);
  } catch {
    // no storage here: a reload will ask the phrase again
  }
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let touched = Date.now();
  let stopped = false;

  /** @param {Partial<VaultStatus>} next */
  function set(next) {
    status = { ...status, ...next };
    if (status.state !== "open") {
      status = { ...status, closesInMs: 0, unreadable: 0 };
      if (status.state !== "away") keep(null);
    }
    clearTimeout(timer);
    // Asked again when it should be closed: another tab may have kept it open.
    if (status.state === "open" && !stopped) timer = setTimeout(() => void refresh(), status.closesInMs + 500);
    for (const l of [...listeners]) {
      try {
        l();
      } catch (error) {
        console.error(error);
      }
    }
  }
  /** @param {string | null} value */
  function keep(value) {
    token = value;
    try {
      if (value) window.sessionStorage.setItem(KEPT, value);
      else window.sessionStorage.removeItem(KEPT);
    } catch {
      // (as above)
    }
  }

  /** @param {string} at @param {object} [body] @returns {Promise<any>} */
  async function ask(at, body) {
    /** @type {Record<string, string>} */
    const headers = { accept: "application/json" };
    if (token) headers[VAULT_HEADER] = token;
    if (body) headers["content-type"] = "application/json";
    const res = await fetch(path + at, { method: body ? "POST" : "GET", headers, cache: "no-store", ...(body ? { body: JSON.stringify(body) } : {}) });
    const answer = await res.json().catch(() => null);
    if (res.ok && answer) return answer;
    if (res.status === 423) set({ state: "closed" });
    throw new VaultError(answer?.code ?? "server", answer?.why ?? `Le serveur a répondu ${res.status}.`);
  }
  /** @param {any} a */
  const told = (a) => set({ state: a.state, recovery: a.recovery, recoveryChanged: a.recoveryChanged, closesInMs: a.closesInMs });

  /** @param {string} at @param {object} body */
  async function enter(at, body) {
    const a = await ask(at, body);
    keep(a.token);
    touched = Date.now();
    told(a);
  }

  /** Asks the server where the vault stands. */
  async function refresh() {
    try {
      told(await ask(""));
    } catch {
      set({ state: "away" });
    }
  }

  function gesture() {
    if (status.state !== "open" || Date.now() - touched < TOUCH_MS) return;
    touched = Date.now();
    ask("/touch", {}).then(told, () => undefined);
  }
  const look = () => {
    if (window.document?.visibilityState !== "hidden") void refresh();
  };
  window.addEventListener?.("keydown", gesture, { passive: true, capture: true });
  window.addEventListener?.("pointerdown", gesture, { passive: true, capture: true });
  window.document?.addEventListener("visibilitychange", look);
  window.addEventListener?.("online", look);
  void refresh();

  return {
    status: () => status,

    /** Tells `listener` at once, then at each change. @param {() => void} listener @returns {() => void} */
    subscribe(listener) {
      listeners.add(listener);
      listener();
      return () => void listeners.delete(listener);
    },

    refresh,
    /** A phrase drawn at random, to propose. @returns {Promise<string>} */
    draw: async () => (await ask("/draw")).phrase,
    /** Creates the vault, open for this page. @param {string} phrase */
    create: (phrase) => enter("/create", { phrase }),
    /** Opens it: about a second. Rejects with a VaultError. @param {string} phrase */
    open: (phrase) => enter("/open", { phrase }),
    /** Closes it for every page. The screen is told even when the server is away. */
    async close() {
      const asked = ask("/close", {});
      set({ state: "closed" });
      await asked;
    },
    /** @param {string} phrase the one that opens it now @param {string} next */
    changePhrase: async (phrase, next) => told(await ask("/phrase", { phrase, next })),
    /** Seals it to the recovery key `status().recoveryChanged` speaks of; `recovery`: the one the page showed. @param {string} phrase @param {string} recovery */
    changeRecovery: async (phrase, recovery) => told(await ask("/recovery", { phrase, recovery })),

    /**
     * The vault as a place of the records. It opens only here, on the app's server; in an artifact it is absent, and an
     * app that names no other place then keeps nothing (`status().keeps`).
     * @returns {Place}
     */
    place() {
      let writes = 0;
      return {
        name: "vault",
        keeps: true,
        atOnce: 4,
        open: async () => typeof window.claude?.use !== "function" && /^https?:$/.test(window.location?.protocol ?? ""),
        watch(lists, events) {
          let off = false;
          const read = async () => {
            try {
              for (let turn = 0; turn < 5 && !off; turn += 1) {
                const before = writes;
                const a = await ask("/records");
                // Something was written since the question: the answer may be older than the screen.
                if (off || before !== writes) continue;
                if (a.unreadable !== status.unreadable) set({ unreadable: a.unreadable });
                for (const list of lists) events.list(list, a.lists[list] ?? [], true);
                return;
              }
            } catch (error) {
              if (!off) events.failed(error);
            }
          };
          const again = () => {
            if (window.document?.visibilityState !== "hidden" && status.state === "open") void read();
          };
          void read();
          window.document?.addEventListener("visibilitychange", again);
          return () => {
            off = true;
            window.document?.removeEventListener("visibilitychange", again);
          };
        },
        async write({ list, id, doc, fields }) {
          writes += 1;
          try {
            const { doc: stored } = await ask("/records", { list, record: id, doc, ...(fields ? { fields } : {}) });
            touched = Date.now();
            return stored;
          } finally {
            writes += 1;
          }
        },
      };
    },

    /** Stops following the page, for one that leaves the vault. */
    stop() {
      stopped = true;
      clearTimeout(timer);
      listeners.clear();
      window.removeEventListener?.("keydown", gesture, { capture: true });
      window.removeEventListener?.("pointerdown", gesture, { capture: true });
      window.document?.removeEventListener("visibilitychange", look);
      window.removeEventListener?.("online", look);
    },
  };
}
