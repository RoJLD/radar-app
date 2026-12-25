// The artifact face's fixture (hub-apps ADR-059): the reads an app's page makes of its own API, recorded once from the
// app's server, then answered by the page itself, read-only, where no server is (a Claude artifact). A module in plain
// JavaScript with its types in JSDoc and no import, so it runs as it is in Node (the recorder, `hub.ps1 artifact`) and
// in the page (the face; the web template serves this folder at /kit): what is recorded is what is replayed.
//
// It sits at `fetch`, the page's data boundary: an app's own API client, the kit's outbox and the runtime's server
// channel all go through it, so a face needs no change in the app's code. Recorded: GET answers only (status, type,
// body as text). Replayed: a recorded read as it was, an unrecorded read 404, any write 403 { readOnly: true }.
// The fixture carries no secret by itself: `hub.ps1 artifact` masks it (`@hub/web-kit/face`) before it enters a face.

export const FIXTURE_FORMAT = "hubkit.fixture/v1";

/** The paths a face answers by default: the app's API and its sign-in routes. */
export const FIXTURE_SCOPES = ["/api/", "/auth/"];

/**
 * One recorded answer.
 * @typedef {{ method: string, path: string, status: number, type: string, body: string }} FixtureEntry
 */

/**
 * A recorded fixture.
 * @typedef {{ format: string, at: string, source: string, scopes: string[], entries: FixtureEntry[] }} Fixture
 */

/**
 * A read to record: a path, or one path per item of an earlier answer (`each`: that answer's path, `key`: the item's
 * field put in `{key}` of `path`; `limit`: at most that many items).
 * @typedef {string | { each: string, key: string, path: string, limit?: number }} FixturePath
 */

/** @typedef {(input: string, init?: RequestInit) => Promise<Response>} FetchLike */

/** A request's path and query, whatever form it came in (a string, a URL, a Request). */
function pathOf(/** @type {unknown} */ input, /** @type {string} */ origin) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : /** @type {{ url: string }} */ (input).url;
  const u = new URL(raw, origin);
  return { sameOrigin: u.origin === new URL(origin).origin, path: u.pathname + u.search };
}

function methodOf(/** @type {unknown} */ input, /** @type {RequestInit | undefined} */ init) {
  const m = (init && init.method) || (input && typeof input === "object" && "method" in input ? /** @type {{ method: string }} */ (input).method : "GET");
  return String(m || "GET").toUpperCase();
}

/**
 * Records the reads a face declares from the app's server, in order (an `each` reads an answer recorded before it).
 * A read that fails is recorded with its status (a 401 is a face too); one the network refuses is not, and named in
 * `missed`.
 * @param {{ fetch: FetchLike, base: string, paths: FixturePath[], scopes?: string[], source?: string, at?: string }} o
 * @returns {Promise<Fixture & { missed: string[] }>}
 */
export async function recordFixture(o) {
  /** @type {FixtureEntry[]} */
  const entries = [];
  /** @type {string[]} */
  const missed = [];
  const base = o.base.replace(/\/$/, "");
  const read = async (/** @type {string} */ path) => {
    if (entries.some((e) => e.path === path) || missed.includes(path)) return;
    let r;
    try {
      r = await o.fetch(base + path, { method: "GET", headers: { accept: "application/json" } });
    } catch {
      missed.push(path);
      return;
    }
    entries.push({ method: "GET", path, status: r.status, type: r.headers.get("content-type") || "", body: r.status === 204 ? "" : await r.text() });
  };
  for (const p of o.paths) {
    if (typeof p === "string") {
      await read(p);
      continue;
    }
    if (!p || typeof p.each !== "string" || typeof p.key !== "string" || typeof p.path !== "string") throw new Error("a fixture path is a string or { each, key, path }");
    await read(p.each);
    const from = entries.find((e) => e.path === p.each);
    let items = [];
    try {
      items = from && from.status < 300 ? JSON.parse(from.body) : [];
    } catch {
      items = [];
    }
    if (!Array.isArray(items)) items = [];
    for (const item of items.slice(0, p.limit ?? items.length)) {
      const v = item && typeof item === "object" ? item[p.key] : undefined;
      if (typeof v === "string" || typeof v === "number") await read(p.path.split(`{${p.key}}`).join(encodeURIComponent(String(v))));
    }
  }
  return { format: FIXTURE_FORMAT, at: o.at || new Date().toISOString(), source: o.source || base, scopes: o.scopes || FIXTURE_SCOPES.slice(), entries, missed };
}

/** Whether a value reads as a fixture this module wrote. */
export function isFixture(/** @type {unknown} */ v) {
  const f = /** @type {Partial<Fixture>} */ (v);
  return !!f && typeof f === "object" && f.format === FIXTURE_FORMAT && Array.isArray(f.entries) && Array.isArray(f.scopes);
}

const json = (/** @type {number} */ status, /** @type {unknown} */ body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

/**
 * A `fetch` that answers the fixture's scopes from the fixture: a recorded read as it was (its query too), an
 * unrecorded read 404, any write 403 `{ readOnly: true }`. A request outside the scopes or the origin goes to
 * `fallback` (the page's own fetch), or 404 without one.
 * @param {Fixture} fixture
 * @param {{ fallback?: FetchLike, origin?: string }} [o]
 * @returns {(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>}
 */
export function fixtureFetch(fixture, o = {}) {
  if (!isFixture(fixture)) throw new Error(`not a fixture (${FIXTURE_FORMAT})`);
  const origin = o.origin || (typeof location !== "undefined" && /^https?:$/.test(location.protocol) ? location.origin : "http://face.invalid");
  const byPath = new Map(fixture.entries.map((e) => [e.path, e]));
  return async (input, init) => {
    const { sameOrigin, path } = pathOf(input, origin);
    if (!sameOrigin || !fixture.scopes.some((s) => path.startsWith(s))) {
      if (o.fallback) return o.fallback(/** @type {string} */ (/** @type {unknown} */ (input)), init);
      return json(404, { error: "hors de la face artefact" });
    }
    const method = methodOf(input, init);
    if (method !== "GET" && method !== "HEAD") return json(403, { error: "face artefact : lecture seule", readOnly: true });
    const e = byPath.get(path);
    if (!e) return json(404, { error: "pas dans la face artefact" });
    const noBody = method === "HEAD" || e.status === 204 || e.status === 304;
    return new Response(noBody ? null : e.body, { status: e.status, headers: e.type ? { "content-type": e.type } : {} });
  };
}

/**
 * Puts the fixture in the page: its `fetch` for the fixture's scopes (the rest goes to the page's own), the service
 * worker refused (a face caches nothing), `HUB_FACE` set to 'artifact', and a small badge with the fixture's date
 * unless `badge` is false. Returns `uninstall()`.
 * @param {Fixture} fixture
 * @param {{ win?: any, badge?: boolean }} [o]
 */
export function installFixture(fixture, o = {}) {
  const win = o.win || globalThis;
  const own = win.fetch;
  win.fetch = fixtureFetch(fixture, { fallback: own ? own.bind(win) : undefined, origin: win.location && /^https?:$/.test(win.location.protocol) ? win.location.origin : undefined });
  win.HUB_FACE = "artifact";
  const sw = win.navigator && win.navigator.serviceWorker;
  let ownRegister = null;
  if (sw && typeof sw.register === "function") {
    ownRegister = sw.register;
    try {
      sw.register = () => Promise.reject(new Error("face artefact : pas de service worker"));
    } catch {
      ownRegister = null;
    }
  }
  /** @type {any} */
  let el = null;
  const doc = win.document;
  if (o.badge !== false && doc && typeof doc.createElement === "function") {
    el = doc.createElement("div");
    el.className = "hubkit-face-badge";
    el.setAttribute("role", "note");
    el.textContent = `Face artefact · lecture seule · données du ${String(fixture.at).slice(0, 10)}`;
    el.setAttribute("style", "position:fixed;left:8px;bottom:8px;z-index:2147483000;padding:2px 8px;border-radius:9px;font:11px/1.6 system-ui,sans-serif;background:#0008;color:#fff;pointer-events:none");
    const put = () => doc.body && doc.body.append(el);
    if (doc.body) put();
    else doc.addEventListener("DOMContentLoaded", put, { once: true });
  }
  return {
    uninstall() {
      win.fetch = own;
      if (ownRegister) sw.register = ownRegister;
      if (el) el.remove();
    },
  };
}
