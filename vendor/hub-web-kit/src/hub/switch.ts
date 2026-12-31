// @hub/web-kit/hub/switch: what a hub's own page needs to switch to the other hubs and back (
// ADR-2026-12-20-hubs-way-back). Three answers, all through hub.ps1, for this PC's own page only:
//   GET  /api/hub/hubs          the list of hubs, as hub.ps1 hubs -Json gives it (the kit's menu, ui/hubs.js, draws it)
//   GET  /api/hub/hubs?state=1  whether each one answers; Hub d'apps too, which has no address in the list; and, for the
//                               hubs of this PC that serve a card (hub/card), what it says in words
//   POST /api/hub/open          {"place": "machine/DESK-1"} or {}: hub.ps1 open, which opens Hub d'apps or brings its
//                               window forward. The place is one of its routes; hub.ps1 checks it again.
//
// The guards are keep's (hub/node.ts): a loopback Host, no proxy, never another site; to open, also the page's own
// Origin and a JSON body. Hub d'apps' page has a token per start: it stays between hub.ps1 and the browser. Nothing
// hub.ps1 prints reaches the page but its JSON answer's own fields, and the file that holds the token is read for its
// port alone. Node only.
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join } from "node:path";
import { Hono } from "hono";
import { execFile, type Exec } from "../ai/node.ts";
import { CARD_MAX, CARD_PATH, cardWords } from "./card.ts";
import { hubFolder } from "./cache.ts";
import { hubRequestAllowed, lastJson, record } from "./node.ts";

export const HUBS_PATH = "/api/hub/hubs";
export const OPEN_PATH = "/api/hub/open";

/** Hub d'apps' routes a page may ask for (hub.ps1's $HubPlaceShape): its tabs, an app's page, a machine's sheet. */
export const HUB_PLACE = /^(accueil|catalogue|atlas|reglages|labo|dev|app\/[a-z0-9][a-z0-9-]{0,63}|machine\/[A-Za-z0-9][A-Za-z0-9_-]{0,62})$/;

export interface SwitchOptions {
  /** The environment the hub gave the server (HUB_ROOT, HUB_MACHINE, HUB_CACHE): process.env by default. */
  env?: Record<string, string | undefined>;
  /** How long a hub.ps1 may take, 60 s by default: opening may start Hub d'apps' server first. */
  timeoutMs?: number;
  /** How long every state together may take, 1.5 s by default. */
  probeMs?: number;
  exec?: Exec;
  fetch?: typeof fetch;
  now?: () => number;
  /** The platform, for the tests. */
  platform?: string;
}

const MACHINE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
// The menu's own rule (ui/hubs.js), applied again: these are the addresses this server asks.
const ADDRESS = /^(https:\/\/[^\s@\\/?#]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)([/?#]|$)/;
const LOCAL = /^http:/;
const KEPT_MS = 600_000; // hub.ps1 hubs asks the engine once in ten minutes: so does this
const RETRY_MS = 60_000; // a list that came with an error
const TOKEN = /[A-Za-z0-9_-]{40,}/g;

type Hubs = Record<string, unknown> & { hubs: Record<string, unknown>[] };

/** The routes: a Hono app to mount beside the app's own routes. */
export function switchRoutes(options: SwitchOptions = {}): Hono {
  const { env = process.env, timeoutMs = 60_000, probeMs = 1500, now = Date.now, platform = process.platform } = options;
  const exec = options.exec ?? execFile;
  const ask = options.fetch ?? fetch;
  const root = env.HUB_ROOT ?? "";
  const machine = env.HUB_MACHINE || env.COMPUTERNAME || hostname();
  const script = root && isAbsolute(root) ? join(root, "hub.ps1") : "";
  const cache = hubFolder(env);

  const missing = (): string => (!script || !existsSync(script) ? "the hub did not start this app" : MACHINE.test(machine) ? "" : "no machine name");
  const hub = (...args: string[]) =>
    exec(platform === "win32" ? "powershell.exe" : "pwsh", ["-NoProfile", "-NonInteractive", ...(platform === "win32" ? ["-ExecutionPolicy", "Bypass"] : []), "-File", script, ...args, "-Json", "-Machine", machine], { cwd: root, timeoutMs });

  // One read at a time, kept like hub.ps1 keeps its own; a read that failed is not kept.
  let kept: { doc: Hubs; until: number } | null = null;
  let reading: Promise<Hubs | null> | null = null;
  const read = (): Promise<Hubs | null> => {
    if (kept && now() < kept.until) return Promise.resolve(kept.doc);
    reading ??= hub("hubs")
      .then((r) => {
        const doc = lastJson(r.out);
        if (!doc || !Array.isArray(doc.hubs)) return null;
        const hubs = { ...doc, hubs: doc.hubs.map(record) };
        kept = { doc: hubs, until: now() + (doc.error ? RETRY_MS : KEPT_MS) };
        return hubs;
      })
      .finally(() => (reading = null));
    return reading;
  };

  /** Hub d'apps' address while its server runs: the port alone, of the file that also holds its token. */
  const own = (): string | null => {
    try {
      const port = record(JSON.parse(readFileSync(join(cache, `serve-${machine}.json`), "utf8").replace(/^\uFEFF/, ""))).port;
      return Number.isInteger(port) && Number(port) > 0 && Number(port) < 65536 ? `http://127.0.0.1:${port}/` : null;
    } catch {
      return null;
    }
  };

  const answers = async (url: string | null, signal: AbortSignal): Promise<boolean> => {
    if (!url) return false;
    try {
      const r = await ask(url, { redirect: "manual", signal });
      void r.body?.cancel().catch(() => undefined);
      return r.status < 500;
    } catch {
      return false;
    }
  };
  /** What a hub of this PC says of itself; "" without a card. */
  const words = async (url: string, signal: AbortSignal): Promise<string> => {
    try {
      const r = await ask(new URL(CARD_PATH, url).href, { redirect: "manual", signal });
      const text = r.ok ? await r.text() : "";
      return text && text.length <= CARD_MAX ? cardWords(JSON.parse(text)) : "";
    } catch {
      return "";
    }
  };
  const states = async (doc: Hubs): Promise<{ states: Record<string, boolean>; says: Record<string, string> }> => {
    const signal = AbortSignal.timeout(probeMs);
    const states: Record<string, boolean> = {};
    const says: Record<string, string> = {};
    await Promise.all(doc.hubs.map(async (h) => {
      const url = h.self === true ? own() : typeof h.url === "string" && ADDRESS.test(h.url) ? h.url : undefined;
      if (url === undefined) return;
      const id = String(h.id);
      states[id] = await answers(url, signal);
      const said = states[id] && h.self !== true && url !== null && LOCAL.test(url) ? await words(url, signal) : "";
      if (said) says[id] = said;
    }));
    return { states, says };
  };

  // One opening at a time: a second click finds the window the first one opened.
  let queue: Promise<unknown> = Promise.resolve();
  const open = async (place: string): Promise<{ ok: true; window: string } | { ok: false; why: string }> => {
    const r = await hub("open", ...(place ? [place] : []));
    const said = lastJson(r.out);
    if (r.code === 0 && said?.ok === true) return { ok: true, window: said.window === "focused" ? "focused" : "opened" };
    const why = r.timedOut ? `the hub did not answer in ${Math.round(timeoutMs / 1000)} s` : typeof said?.why === "string" ? said.why.replace(TOKEN, "…") : `hub.ps1 open failed (exit ${r.code})`;
    return { ok: false, why };
  };

  const routes = new Hono();
  for (const path of [HUBS_PATH, OPEN_PATH])
    routes.use(path, async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    });
  routes.get(HUBS_PATH, async (c) => {
    if (!hubRequestAllowed(c.req.raw)) return c.json({ ok: false, why: "this PC only (127.0.0.1)" }, 403);
    const why = missing();
    if (why) return c.json({ ok: false, why }, 503);
    const doc = await read();
    if (!doc) return c.json({ ok: false, why: "the hubs could not be read" }, 502);
    return c.json(c.req.query("state") === "1" ? { v: 1, ...(await states(doc)) } : doc);
  });
  routes.post(OPEN_PATH, async (c) => {
    if (!hubRequestAllowed(c.req.raw, true)) return c.json({ ok: false, why: "this PC's own page only" }, 403);
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return c.json({ ok: false, why: "a JSON body is needed" }, 415);
    const body = (await c.req.json().catch(() => null)) as unknown;
    const place = record(body).place ?? "";
    if (body === null || typeof body !== "object" || typeof place !== "string" || (place && !HUB_PLACE.test(place))) return c.json({ ok: false, why: "not a place of Hub d'apps" }, 400);
    const why = missing();
    if (why) return c.json({ ok: false, why }, 503);
    const run = queue.then(() => open(place));
    queue = run.catch(() => undefined);
    const answer = await run;
    return c.json(answer, answer.ok ? 200 : 502);
  });
  return routes;
}
