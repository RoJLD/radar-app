// An app's Node server: its API and its page on 127.0.0.1 only. The loopback bind and the Host check keep other
// machines and other pages out (DNS rebinding); a write sent by another site's page is refused (writes.ts); the page gets its guards (headers.ts); each file is
// asked for again (askAgain), so an update reaches the page whole. Taken from Radar's and Plantes' src/node/server.ts, the stricter
// of the two where they differ (ADR-017). Each app passes its routes and its configuration:
//
//   const server = buildServer({ routes: createRadar({ db, auth }), port, webRoot: join(REPO, "web"),
//     mounts: [{ prefix: "/devkit", dir: join(REPO, "devkit") }] });
//   startServer({ fetch: server.fetch, port }, () => console.log(`radar: http://127.0.0.1:${port}/`));
import { serve, type ServerType } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context, type Env, type Schema } from "hono";
import { relative } from "node:path";
import { certificateFolder, doorPort } from "../alone/certificate.ts";
import { bodyMaxFrom, TOO_LARGE, withinBody } from "./body.ts";
import { openDoor } from "./door.ts";
import { setHsts, setSecurityHeaders, type HeaderOptions } from "./headers.ts";
import { rateLimit, REFUSALS, type RateLimitOptions } from "./limit.ts";
import { FOREIGN_WRITE, writeAllowed } from "./writes.ts";

export { clientAddress, clientBlock, isLoopback, peerAddress, rateLimit, REFUSALS, type RateLimitOptions } from "./limit.ts";
export { FOREIGN_WRITE, writeAllowed } from "./writes.ts";
export { BODY_MAX, TOO_LARGE } from "./body.ts";

/** The only address the server listens on. */
export const LOOPBACK = "127.0.0.1";

/** A folder served under a path: `/devkit/devkit.js` from `<dir>/devkit.js`. */
export interface StaticMount {
  prefix: string;
  dir: string;
}

export interface ServerOptions<E extends Env = Env, S extends Schema = Schema, B extends string = string> extends HeaderOptions {
  /** The app's routes (a Hono app: its API, its sign-in), mounted at the root, tried before the static files. */
  routes: Hono<E, S, B>;
  /** The port the server listens on: the Host check needs it. */
  port: number;
  /** The page's folder (absolute or relative to the working directory); none for a service, which has no page. */
  webRoot?: string;
  /** Other folders served under a path (the kit's devkit, a core shared by the page and the API). */
  mounts?: readonly StaticMount[];
  /**
   * Host headers answered besides 127.0.0.1:<port>, localhost:<port> and <name>.localhost:<port>: none by default (Radar's). An app behind an
   * HTTPS proxy names its public host here, e.g. [hostOf(origin)] (Plantes' passkey origin).
   */
  allowedHosts?: readonly string[];
  /**
   * Whether the server answers a request, instead of the two lines above: for an app whose hosts change while it runs
   * (../opening's `admit`), which then checks the loopback names too. A write from another site stays refused.
   */
  admit?: (request: Request) => boolean | Promise<boolean>;
  /** Answers the page (index.html) for an unknown path, for a router in the page (Radar's); off by default: 404. */
  spaFallback?: boolean;
  /**
   * The rate limit on the sign-in routes, /auth/* (./limit.ts): 20 writes a minute per client by default, the client
   * read loopback-aware, and 30 refusals an hour (REFUSALS; `refusals: false` for none); options to change it, false for
   * none (an app that limits them itself).
   */
  authLimit?: RateLimitOptions | false;
  /** The largest body a request may have, in bytes (BODY_MAX, 32 MiB, by default); a larger one is answered 413. */
  bodyMax?: number;
}

/** Whether the visitor came by HTTPS, by the word of the local proxy in front (the server itself speaks http). */
const byHttps = (forwardedProto: string | undefined) => forwardedProto?.split(",").at(-1)?.trim().toLowerCase() === "https";

/**
 * A name under .localhost ("garden.localhost") is this computer's too: RFC 6761 keeps it from ever being a public name.
 * Cookies ignore the port, so at 127.0.0.1 each app receives the others'; at a name of its own it receives its own alone.
 */
const OWN_NAME = /^[a-z0-9][a-z0-9-]{0,62}\.localhost$/;
/** Whether a Host header names this computer, with this port. */
export const isHere = (host: string, port: number): boolean => {
  const at = host.lastIndexOf(":"), name = host.slice(0, at);
  return host.slice(at + 1) === String(port) && (name === LOOPBACK || name === "localhost" || OWN_NAME.test(name));
};

/** Whether a Host header is the server's own: its loopback names with its port, or one the app allowed. */
export function hostAllowed(host: string | undefined, port: number, allowedHosts: readonly string[] = []): boolean {
  if (!host) return false;
  return isHere(host, port) || allowedHosts.includes(host);
}

/** A mount's path: segments of letters, digits, `.`, `_`, `-`, none starting with a dot (no `..`). */
const PREFIX = /^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

/** serveStatic takes a root relative to the working directory: the server may start from anywhere. */
const rel = (dir: string) => relative(process.cwd(), dir) || ".";

/**
 * A file (what serveStatic sends, dated by Last-Modified) is asked for again each time: with no Cache-Control, a browser
 * keeps it for a tenth of its age, and shows a page half old, half new for hours after an update. A file that has not
 * changed is answered 304, without its bytes. The tag must be the same one, never only « not newer »: an update, or
 * going back from one, can bring a file with an older date. An app's own Cache-Control stays.
 */
function askAgain(c: Context): void {
  const { headers, status } = c.res;
  const dated = headers.get("last-modified");
  if (!dated || (headers.get("cache-control") ?? "no-cache") !== "no-cache") return;
  headers.set("Cache-Control", "no-cache");
  if (status !== 200) return; // part of a file (206) has no tag here
  const tag = headers.get("etag") ?? `W/"${Date.parse(dated).toString(36)}-${headers.get("content-length") ?? ""}"`;
  headers.set("ETag", tag);
  const held = c.req.header("if-none-match")?.split(",").map((t) => t.trim());
  if (!held?.includes(tag)) return;
  const kept = new Headers(headers);
  kept.delete("content-length");
  void c.res.body?.cancel(); // closes the file
  c.res = undefined;
  c.res = new Response(null, { status: 304, headers: kept });
}

/** The app's server: the Host check, the writes' check and the guards, the app's routes, then its static files. */
export function buildServer<E extends Env, S extends Schema, B extends string>(options: ServerOptions<E, S, B>): Hono {
  const { routes, port, webRoot, mounts = [], allowedHosts = [], spaFallback = false, authLimit = {}, admit } = options;
  for (const m of mounts) if (!PREFIX.test(m.prefix)) throw new Error(`buildServer: not a mount prefix: ${m.prefix}`);
  const max = bodyMaxFrom(options.bodyMax);
  const root = new Hono();
  root.use("*", async (c, next) => {
    const https = byHttps(c.req.header("x-forwarded-proto"));
    const known = admit ? await admit(c.req.raw) : hostAllowed(c.req.header("host"), port, allowedHosts);
    const refused = !known ? "foreign host" : !writeAllowed(c.req.raw) ? FOREIGN_WRITE : null;
    if (refused) {
      const res = c.json({ error: refused }, 403);
      setSecurityHeaders(res.headers, c.req.path, options);
      return res;
    }
    const request = await withinBody(c.req.raw, max);
    if (request) {
      c.req.raw = request;
      await next();
    } else c.res = c.json({ error: TOO_LARGE }, 413);
    askAgain(c);
    setSecurityHeaders(c.res.headers, c.req.path, options);
    // Not at an address with a port: the browser keeps the promise for the name, and this computer's name is every app's.
    if (https && !/:\d+$/.test(c.req.header("host") ?? "")) setHsts(c.res.headers);
  });
  // The sign-in routes are rate limited per client (a guess at a code or a flood of challenges stops at 429).
  if (authLimit) root.use("/auth/*", rateLimit({ refusals: REFUSALS, ...authLimit }));
  root.use("/manifest.webmanifest", async (c, next) => {
    await next();
    c.header("Content-Type", "application/manifest+json; charset=utf-8");
  });
  root.route("/", routes);
  for (const m of mounts) {
    root.use(`${m.prefix}/*`, serveStatic({ root: rel(m.dir), rewriteRequestPath: (p) => p.slice(m.prefix.length) }));
  }
  if (webRoot === undefined) return root;
  root.use("/*", serveStatic({ root: rel(webRoot) }));
  if (spaFallback) root.get("*", serveStatic({ root: rel(webRoot), path: "index.html" }));
  return root;
}

export interface PortOptions {
  /** The environment variable read when --port is absent (RADAR_PORT). */
  envVar: string;
  /** The port when neither is given (the manifest's). */
  fallback: number;
  /** The app's name, in the error. */
  name?: string;
}

/** The port: `--port N` on the command line (how the hub's launcher passes the machine's), else envVar, else fallback. */
export function portFrom(argv: readonly string[], env: Record<string, string | undefined>, options: PortOptions): number {
  const i = argv.indexOf("--port");
  const raw = i >= 0 ? argv[i + 1] : env[options.envVar];
  const port = Number(raw ?? options.fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${options.name ?? "server"}: not a port: ${raw}`);
  return port;
}

/**
 * Listens on 127.0.0.1 only; there is no option for another address (ADR-017). On a computer that holds a certificate of
 * its own for the private network (../alone/certificate.ts), a second loopback port speaks https (./door.ts).
 */
export function startServer(
  { fetch, port }: { fetch: (request: Request) => Response | Promise<Response>; port: number },
  onListen?: (info: { address: string; port: number }) => void,
): ServerType {
  const server = serve({ fetch, hostname: LOOPBACK, port }, onListen);
  // Started by the app itself, or not at all: what goes wrong with the door is said by it, and the app lives without.
  const door = port ? openDoor({ fetch, port: doorPort(port), folder: certificateFolder() }) : null;
  if (door) server.once("close", () => door.close());
  return server;
}
