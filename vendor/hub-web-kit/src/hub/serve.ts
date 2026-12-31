// @hub/web-kit/hub/serve: a hub's own server, the same in every hub until then copied from one to the other: its page,
// the UI layer under /ui, the page modules under /kit, its health, its reads, its card, the menu of hubs and the switch
// « Laisser allumée », on 127.0.0.1 alone. A hub says who it is and what it reads; the rest is here, so that a fix
// reaches every hub with its next copy of the kit. Node only.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { privateData } from "../alone/private.ts";
import { buildServer, portFrom, startServer } from "../server/node.ts";
import { cardRoutes } from "./card.ts";
import { hubRoutes } from "./node.ts";
import { createHubReads, hubReadRoutes, type HubRead, type HubReads } from "./reads.ts";
import { switchRoutes } from "./switch.ts";

/** The app's folder: the nearest one up with a package.json, from a source or from the bundle (import.meta.url). */
export function appRoot(from: string): string {
  const start = dirname(fileURLToPath(from));
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

/** Who a hub is. */
export interface HubAbout {
  /** Its id in the hub, and its name as people read it. */
  id: string;
  label: string;
  /** Its folder: appRoot(import.meta.url). */
  root: string;
  /** Whether its page has a search: its card says so. */
  search?: boolean;
  /** How many entries wait for its owner; left out while the hub does not know. Asked at each read of its card, with its reads to count in. */
  waiting?: (reads: HubReads) => number | null;
  /** Routes of its own, before the common ones. /api/health among them, or it says { ok: true, app: id }. A function is given the hub's reads. */
  routes?: Hono | ((reads: HubReads) => Hono);
}

export interface HubServerOptions extends HubAbout {
  reads: HubReads;
  port: number;
  /** The environment the hub gave the server (HUB_ROOT, HUB_MACHINE): process.env by default. */
  env?: Record<string, string | undefined>;
}

/** The server around reads already made: the real ones, or a demo's. */
export function hubServer(options: HubServerOptions): Hono {
  const { id, label, root, reads, port, env = process.env, search = false, waiting } = options;
  const own = (file: string): Record<string, unknown> => JSON.parse(readFileSync(join(root, file), "utf8")) as Record<string, unknown>;
  const routes = new Hono();
  if (options.routes) routes.route("/", typeof options.routes === "function" ? options.routes(reads) : options.routes);
  routes.get("/api/health", (c) => c.json({ ok: true, app: id }));
  routes.route("/", hubReadRoutes(reads));
  routes.route("/", hubRoutes({ app: id, env }));
  routes.route("/", switchRoutes({ env }));
  routes.route("/", cardRoutes({
    id,
    label,
    version: String(own("package.json").version),
    kitVersion: String(own("kit.json").kit_version),
    search,
    now: () => ({ state: reads.state(), ...(waiting ? { waiting: waiting(reads) } : {}) }),
  }));
  return buildServer({
    routes,
    port,
    webRoot: join(root, "web"),
    mounts: [
      { prefix: "/ui", dir: join(root, "ui") },
      { prefix: "/kit", dir: join(root, "vendor", "hub-web-kit", "src", "client") },
    ],
  });
}

/** Its port: --port, else the variable, else its own. */
export interface HubPort {
  envVar: string;
  fallback: number;
}

/** Starts a hub on this PC, its last answers kept in data/reads, their owner's alone on a machine other people use too. */
export function startHub(about: HubAbout, reads: Record<string, HubRead>, port: HubPort): ReturnType<typeof startServer> {
  const listen = portFrom(process.argv.slice(2), process.env, { ...port, name: about.id });
  privateData(about.root);
  const kept = createHubReads({ reads, dir: join(about.root, "data", "reads"), log: (line) => console.error(`${about.id}: ${line}`) });
  return startServer({ fetch: hubServer({ ...about, reads: kept, port: listen }).fetch, port: listen }, () => console.log(`${about.id}: http://127.0.0.1:${listen}/`));
}
