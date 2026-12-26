// @hub/web-kit/update/node: an app that lives alone says in its page that a version is out, and takes it on a click
// (hub-apps ADR-2026-12-26-kit-update-notice). Its page's side is ../client/update.js.
//
//   const update = createUpdate({ root: REPO, port: listen });
//   routes.route("/", update.routes);      // GET and POST /api/app/update
//   ... once the server listens: update.start();
//
// It looks when the server starts and then once a day, beside the app's work, and takes nothing by itself. The click runs
// `node tools/app.mjs update --apply` in a process of its own: that command stops this server, copies the data, goes back
// when the new version fails (../alone/update.ts), and chooses which published version may be taken; nothing of it is
// decided here.
//
// This runs code read from the network, so only the page open on this computer may ask: a loopback Host, no proxy in
// between, the page's own Origin and a JSON body (../hub/node.ts has the same rule). Of the request, one commit is read,
// and it must be the one this server has just offered. A phone sees the announcement, without the button.
//
// The hub starts or holds the app: one owner of its updates, the hub. Nothing is looked for here.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { execFile, type Exec } from "../ai/node.ts";
import { readConfig, readLink, type AloneConfig } from "../alone/config.ts";
import { readAsked, writeAsked, type UpdateEnd, type UpdateFault } from "../alone/progress.ts";
import { planUpdate, readJournal } from "../alone/update.ts";
import { hubRequestAllowed, record } from "../hub/node.ts";

/** The route's path. */
export const UPDATE_PATH = "/api/app/update";
/** How many lines of news the page is given, the newest first. */
export const NEWS_MAX = 8;

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

export interface UpdateOptions {
  /** The app's folder. */
  root: string;
  /** The port this server listens on. */
  port: number;
  env?: Record<string, string | undefined>;
  exec?: Exec;
  now?: () => number;
  /** How long after start() the first look comes, 5 s by default: the page is served first. */
  firstMs?: number;
  /** Starts the update on its own, given its arguments; for the tests. */
  launch?: (args: readonly string[], failed: (why: string) => void) => void;
  log?: (line: string) => void;
}

export interface UpdateAnswer {
  /** false: the hub updates this app, or it cannot update itself. */
  managed: boolean;
  /** The version to take; null: none, or not known yet. */
  offer: { to: string; news: string[]; more: boolean } | null;
  /** Whether the page that asks may take it: opened on this computer, on a server its own command started. */
  may: boolean;
  /** The last update asked from the page. The words of the program that failed stay on this computer. */
  last: { id: string; state: "running" | UpdateEnd; code?: UpdateFault; detail?: string } | null;
}

/** Nobody is there to answer git: without this, a private repo's sign-in window could open by itself. */
const quiet = (exec: Exec): Exec => (command, args, o) => exec(command, command === "git" ? ["-c", "credential.interactive=false", ...args] : args, o);

export function createUpdate(options: UpdateOptions): { routes: Hono; look: () => Promise<void>; start: () => () => void } {
  const { root, port, env = process.env, now = Date.now, firstMs = 5_000, log = console.warn } = options;
  const exec = quiet(options.exec ?? execFile);
  const command = join(root, "tools", "app.mjs");

  const launch =
    options.launch ??
    ((args, failed) => {
      const out = openSync(join(root, "data", "update.log"), "w");
      const child = spawn(process.execPath, [...args], { cwd: root, detached: true, windowsHide: true, stdio: ["ignore", out, out] });
      closeSync(out);
      child.on("error", (e) => failed(e.message));
      child.unref();
    });

  /** The app as its own command sees it; null: the hub has it, or it does not live alone. */
  function alone(): AloneConfig | null {
    try {
      return env.HUB_ROOT || readLink(root) || !existsSync(join(root, ".git")) || !existsSync(command) ? null : readConfig(root, port);
    } catch {
      return null;
    }
  }

  /** Whether the app's command started this server: it stops no other, and would refuse. */
  function ours(): boolean {
    try {
      return (JSON.parse(readFileSync(join(root, "data", "server.json"), "utf8")) as { pid?: unknown }).pid === process.pid;
    } catch {
      return false;
    }
  }

  const running = () => readAsked(root, now())?.state === "running";

  let offer: UpdateAnswer["offer"] = null;
  let lookedAt: number | null = null;
  let looking: Promise<void> | null = null;

  async function lookOnce(): Promise<void> {
    const cfg = alone();
    // While an update runs, by the page or by hand, the folder is its own.
    if (!cfg || running() || readJournal(cfg)) return;
    try {
      const plan = await planUpdate(cfg, exec);
      offer = plan.from === plan.to && !plan.kit ? null : { to: plan.to, news: plan.news.slice(0, NEWS_MAX), more: plan.news.length > NEWS_MAX };
      lookedAt = now();
    } catch (e) {
      // No network, or a folder someone works in: the next hour asks again, the page says nothing.
      log(`no look for a new version: ${(e as Error).message}`);
    }
  }
  /** Looks now; a look under way is waited for, never doubled. */
  const look = () => (looking ??= lookOnce().finally(() => (looking = null)));

  const routes = new Hono();
  routes.use(UPDATE_PATH, async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  routes.get(UPDATE_PATH, (c) => {
    const here = hubRequestAllowed(c.req.raw);
    const cfg = alone();
    const asked = readAsked(root, now());
    const last = asked && { id: asked.id, state: asked.state, ...(asked.code ? { code: asked.code } : {}), ...(here && asked.detail ? { detail: asked.detail } : {}) };
    return c.json({ managed: cfg !== null, offer: cfg ? offer : null, may: here && cfg !== null && ours(), last } satisfies UpdateAnswer);
  });

  routes.post(UPDATE_PATH, async (c) => {
    const no = (code: string, status: 400 | 403 | 409 | 415) => c.json({ ok: false, code }, status);
    if (!hubRequestAllowed(c.req.raw, true)) return no("elsewhere", 403);
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return no("json", 415);
    const { to } = record(await c.req.json().catch(() => null));
    if (typeof to !== "string" || !/^[0-9a-f]{40,64}$/.test(to)) return no("version", 400);
    // Looked at again now: what is taken is what the person has just read, not yesterday's.
    await look();
    const cfg = alone();
    if (!cfg || !ours()) return no("unmanaged", 409);
    if (running() || readJournal(cfg)) return no("running", 409);
    if (!offer || offer.to !== to) return no("changed", 409);
    const id = randomUUID();
    const asked = { id, to, at: now(), pid: null, state: "running" } as const;
    writeAsked(root, asked);
    const failed = (why: string) => writeAsked(root, { ...asked, state: "refused", code: "other", detail: why });
    try {
      launch([command, "update", "--apply", "--expect", to, "--port", String(port)], failed);
    } catch (e) {
      failed((e as Error).message);
    }
    return c.json({ ok: true, id }, 202);
  });

  /** Looks soon, then once a day; answers what stops it. A computer that slept looks when it wakes. */
  function start(): () => void {
    const first = setTimeout(() => void look(), firstMs);
    const hourly = setInterval(() => {
      if (lookedAt === null || now() - lookedAt >= DAY) void look();
    }, HOUR);
    first.unref();
    hourly.unref();
    return () => {
      clearTimeout(first);
      clearInterval(hourly);
    };
  }

  return { routes, look, start };
}
