// @hub/web-kit/hub/node: the app's own switch « Laisser allumée » (ADR-2026-12-16-keep-on-switch). One route,
// /api/hub/keep: GET says whether this app's server stays on, on this machine (the hub's machine file, read only);
// POST {"on": true|false} changes it, through the hub's one writer (`hub.ps1 keep <app> on|off -Apply`), never by
// writing the file here. The hub says where it is when it starts the app (HUB_ROOT, HUB_MACHINE); an app that runs
// without the hub answers available: false, and its page shows no switch. Node only, never through a shell, the app's
// id fixed by the app: nothing of the request but one boolean reaches the command.
//
// It answers this PC only: a loopback Host, no forwarding header (a proxy that rewrites the Host is still a proxy),
// never another site; a change also needs the page's own Origin and a JSON body, which no form of another site sends.
// It never stops the app: the page that asks is served by it. The hub's page has that button.
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join } from "node:path";
import { Hono } from "hono";
import { execFile, type Exec } from "../ai/node.ts";
import { devRequestAllowed } from "../dev/node.ts";
import { dataDir } from "./data.ts";

/** The route's path. */
export const KEEP_PATH = "/api/hub/keep";

export interface HubOptions {
  /** The app's id in the hub (its manifest's id). */
  app: string;
  /** The environment the hub gave the server: process.env by default. */
  env?: Record<string, string | undefined>;
  /** How long hub.ps1 keep may take, 120 s by default: it waits up to 90 s for a server that does not answer. */
  timeoutMs?: number;
  exec?: Exec;
  /** The platform, for the tests. */
  platform?: string;
}

/**
 * Whether the app stays on; available: false when no hub says so here. logon: the hub's logon task as the last change
 * found it, absent when this server has not heard of it. A change answers ok; ok: false with saved: true when the
 * setting is written and the hub then failed at something else (why).
 */
export type KeepAnswer =
  | { available: true; on: boolean; ok?: boolean; saved?: boolean; why?: string; logon?: "in place" | "missing" }
  | { available: false; why: string };

const APP = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MACHINE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const FORWARDED = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"];

/** Whether a request comes from this PC's own page: for a read; a write needs its Origin too. */
export function hubRequestAllowed(request: Request, write = false): boolean {
  if (!devRequestAllowed(request)) return false;
  if (FORWARDED.some((h) => request.headers.has(h))) return false;
  return !write || request.headers.has("origin");
}

/** A JSON object, or an empty one. */
export const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The last JSON object of an output: a build's own lines may come before it. */
export function lastJson(out: string): Record<string, unknown> | null {
  for (const line of out.split(/\r?\n/).reverse()) {
    if (!line.trim().startsWith("{")) continue;
    try {
      return record(JSON.parse(line));
    } catch {
      // not the answer: an earlier line may be
    }
  }
  return null;
}

/** The route: a Hono app to mount beside the app's own routes. */
export function hubRoutes(options: HubOptions): Hono {
  const { app: id, env = process.env, timeoutMs = 120_000, platform = process.platform } = options;
  const exec = options.exec ?? execFile;
  if (!APP.test(id)) throw new Error(`hubRoutes: not an app id: ${id}`);
  const root = env.HUB_ROOT ?? "";
  const machine = env.HUB_MACHINE || env.COMPUTERNAME || hostname();
  const script = root && isAbsolute(root) ? join(root, "hub.ps1") : "";

  let logon: "in place" | "missing" | undefined;

  const read = (): KeepAnswer => {
    if (!script || !existsSync(script)) return { available: false, why: "the hub did not start this app" };
    if (!MACHINE.test(machine)) return { available: false, why: "no machine name" };
    try {
      // The file may start with a byte order mark (Windows PowerShell 5.1 writes one).
      const file = record(JSON.parse(readFileSync(join(dataDir(root), "machines", `${machine}.json`), "utf8").replace(/^﻿/, "")));
      const apps = record(file.apps);
      if (!Object.hasOwn(apps, id)) return { available: false, why: `${id} is not configured on ${machine}` };
      const on = record(apps[id]).warm === true;
      return { available: true, on, ...(on && logon ? { logon } : {}) };
    } catch {
      return { available: false, why: `no readable machines/${machine}.json in the hub` };
    }
  };

  // One change at a time: two quick clicks end on the second one's value.
  let queue: Promise<unknown> = Promise.resolve();
  const change = async (on: boolean): Promise<KeepAnswer> => {
    const before = read();
    if (!before.available) return before;
    const shell = platform === "win32" ? "powershell.exe" : "pwsh";
    const args = ["-NoProfile", "-NonInteractive", ...(platform === "win32" ? ["-ExecutionPolicy", "Bypass"] : []), "-File", script, "keep", id, on ? "on" : "off", "-Apply", "-Json", "-Machine", machine];
    const r = await exec(shell, args, { cwd: root, timeoutMs });
    const said = lastJson(r.out);
    const task = said?.task;
    if (task === "in place" || task === "missing") logon = task;
    const now = read();
    const state = now.available ? now : before;
    if (r.code === 0 && state.on === on) return { ...state, ok: true };
    const why = r.timedOut ? `the hub did not answer in ${Math.round(timeoutMs / 1000)} s` : String(said?.why || (r.err || r.out).trim().split(/\r?\n/).pop() || `exit ${r.code}`);
    return { ...state, ok: false, saved: state.on === on, why };
  };

  const routes = new Hono();
  routes.use(KEEP_PATH, async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  routes.get(KEEP_PATH, (c) => {
    if (!hubRequestAllowed(c.req.raw)) return c.json({ available: false, why: "this PC only (127.0.0.1)" }, 403);
    return c.json(read());
  });
  routes.post(KEEP_PATH, async (c) => {
    if (!hubRequestAllowed(c.req.raw, true)) return c.json({ available: false, why: "this PC's own page only" }, 403);
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return c.json({ ok: false, why: "a JSON body is needed" }, 415);
    const body = record(await c.req.json().catch(() => null));
    if (typeof body.on !== "boolean") return c.json({ ok: false, why: "on must be true or false" }, 400);
    const on = body.on;
    const run = queue.then(() => change(on));
    queue = run.catch(() => undefined);
    const answer = await run;
    return c.json(answer, answer.available && answer.ok === false ? 502 : 200);
  });
  return routes;
}
