// Radar's verbs (ADR in notes/decisions.md, "Radar's artifact face"): what the artifact face and any page on the hub
// kit's runtime adapter (devkit/runtime.js) ask of Radar on this PC, through tools/verb.ps1.
//
//   node node_modules/tsx/dist/cli.mjs src/node/verbs.ts verb <name> <base64 of the JSON arguments>
//     prints one line: the base64 of the UTF-8 JSON envelope { ok, code, out, err } (or { ok: false, refused })
//   node node_modules/tsx/dist/cli.mjs src/node/verbs.ts snapshot [--out artifact/snapshot.js]
//     writes the page's read-only snapshot (the feed and the digest), out of git
//
// Each verb goes to Radar's local API when it answers on 127.0.0.1 (RADAR_PORT, else 8790; local mode, one user),
// else to its store directly (RADAR_DB, else data/radar.db) as the local user. Nothing else runs: the verbs and their
// arguments are checked before anything is read or written.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CATEGORIES, type Category, type Follow, type Item } from "../core/model.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { Store, type DigestAnswer } from "../store/store.ts";

/** The verbs' contract version: a verb or an argument is added without breaking a page; a change of meaning is 2. */
export const VERBS_API = 1;
export const LOCAL_USER = "local";
const REPO = join(import.meta.dirname, "..", "..");

export interface Envelope {
  ok: boolean;
  code: number;
  out: string;
  err: string;
  refused?: string;
}

export interface Feed {
  items: Item[];
  follows: Follow[];
}

/** Where the verbs read and write: the local API or the store, the same answers. */
export interface Backend {
  via: "api" | "store";
  feed(category?: Category): Promise<Feed>;
  digest(): Promise<DigestAnswer>;
  setSeen(id: string, seen: boolean): Promise<Item | null>;
}

type Kind = "category" | "item" | "bool";
interface VerbSpec {
  args: Record<string, Kind>;
  required?: string[];
  writes?: boolean;
  about: string;
}

export const VERBS: Record<string, VerbSpec> = {
  info: { args: {}, about: "Radar's verbs, their arguments and where they go (api or store)" },
  feed: { args: { category: "category" }, about: "the items, newest first, and the follows they belong to" },
  digest: { args: {}, about: "the last period's digest (GET /api/digest)" },
  seen: { args: { id: "item", seen: "bool" }, required: ["id"], writes: true, about: "marks an item seen (or not, seen: false)" },
};

const ITEM_ID = /^[A-Za-z0-9_-]{1,100}$/;

export const refuse = (why: string): Envelope => ({ ok: false, code: -1, out: "", err: why, refused: why });
const answer = (value: unknown): Envelope => ({ ok: true, code: 0, out: JSON.stringify(value), err: "" });
const failure = (why: string): Envelope => ({ ok: false, code: 1, out: "", err: why });

/** The verb's arguments checked against its table: the arguments, or why they are refused. */
export function checkArgs(verb: string, raw: unknown): { args: Record<string, unknown> } | { error: string } {
  const spec = VERBS[verb];
  if (!spec) return { error: `no such verb: ${verb}` };
  if (raw === null || raw === undefined) raw = {};
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "the arguments must be a JSON object" };
  const args: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const kind = spec.args[name];
    if (!kind) return { error: `unknown argument '${name}' for ${verb}` };
    if (value === null || value === undefined) continue;
    if (kind === "bool" && typeof value !== "boolean") return { error: `${name} must be true or false` };
    if (kind === "category" && !CATEGORIES.includes(value as Category)) return { error: `${name} must be one of ${CATEGORIES.join(", ")}` };
    if (kind === "item" && (typeof value !== "string" || !ITEM_ID.test(value))) return { error: `${name} is not an item id` };
    args[name] = value;
  }
  for (const name of spec.required ?? []) if (args[name] === undefined) return { error: `${name} is required for ${verb}` };
  return { args };
}

/** One verb: its arguments checked, then asked of the backend (opened only once the call is valid). */
export async function runVerb(verb: string, raw: unknown, open: () => Promise<Backend>): Promise<Envelope> {
  const checked = checkArgs(verb, raw);
  if ("error" in checked) return refuse(checked.error);
  const { args } = checked;
  let backend: Backend;
  try {
    backend = await open();
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  }
  try {
    switch (verb) {
      case "info":
        return answer({
          app: "radar",
          api: VERBS_API,
          via: backend.via,
          verbs: Object.entries(VERBS).map(([name, s]) => ({ name, about: s.about, args: s.args, writes: !!s.writes })),
        });
      case "feed":
        return answer(await backend.feed(args.category as Category | undefined));
      case "digest":
        return answer(await backend.digest());
      default: {
        const item = await backend.setSeen(args.id as string, args.seen !== false);
        return item ? answer(item) : failure(`no such item: ${String(args.id)}`);
      }
    }
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  }
}

/** The local API on the loopback, in local mode (one user, no sign-in). */
export function apiBackend(base: string, fetchFn: typeof fetch = globalThis.fetch): Backend {
  async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const r = await fetchFn(base + path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 401) throw new Error("Radar asks for a sign-in (passkey accounts): the verbs need its local mode (RADAR_AUTH=local)");
    const json = (await r.json().catch(() => null)) as T;
    if (r.status >= 400 && r.status !== 404) {
      throw new Error(`Radar's API answered ${r.status}: ${(json as { error?: string } | null)?.error ?? "?"}`);
    }
    return { status: r.status, json };
  }
  return {
    via: "api",
    async feed(category) {
      const q = category ? `?category=${category}` : "";
      const [items, follows] = await Promise.all([call<Item[]>("GET", `/api/items${q}`), call<Follow[]>("GET", "/api/follows")]);
      return { items: items.json, follows: follows.json };
    },
    async digest() {
      return (await call<DigestAnswer>("GET", "/api/digest")).json;
    },
    async setSeen(id, seen) {
      const r = await call<Item>("PATCH", `/api/items/${id}`, { seen });
      return r.status === 404 ? null : r.json;
    },
  };
}

/** The store directly, as the local user: when the server is not running. */
export function storeBackend(store: Store, userId: string = LOCAL_USER): Backend {
  return {
    via: "store",
    async feed(category) {
      const [items, follows] = await Promise.all([store.listItems(userId, category), store.listFollows(userId)]);
      return { items, follows };
    },
    digest: () => store.digestFor(userId),
    setSeen: (id, seen) => store.setSeen(userId, id, seen),
  };
}

export interface Where {
  port: number;
  dbPath: string;
}

export function whereFrom(env: Record<string, string | undefined>, repo: string = REPO): Where {
  const port = Number(env.RADAR_PORT ?? 8790);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`radar: not a port: ${env.RADAR_PORT}`);
  return { port, dbPath: resolve(repo, env.RADAR_DB ?? join("data", "radar.db")) };
}

/** The API when it answers its health check on the loopback, else the store's file when there is one. */
export async function openBackend({ port, dbPath }: Where, fetchFn: typeof fetch = globalThis.fetch): Promise<Backend> {
  const base = `http://127.0.0.1:${port}`;
  try {
    const r = await fetchFn(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (r.ok) return apiBackend(base, fetchFn);
  } catch {
    /* not running: the store */
  }
  if (!existsSync(dbPath)) throw new Error(`Radar is not running on port ${port} and has no store at ${dbPath}: start it once (tools/launch.ps1)`);
  const sqlite = openSqlite(dbPath);
  migrate(sqlite, MIGRATIONS_DIR);
  const store = new Store(sqliteDb(sqlite));
  await store.ensureUser(LOCAL_USER, "Local user");
  return storeBackend(store);
}

export const encode = (env: Envelope): string => Buffer.from(JSON.stringify(env), "utf8").toString("base64");

/** The base64 of a JSON value; an empty value is no arguments. */
export function decodeValue(b64: string | undefined): unknown {
  if (!b64) return {};
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw new Error("the value is not base64");
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
}

/** The page's snapshot: a script that sets window.RADAR_SNAPSHOT, its JSON with every < escaped. */
export function snapshotScript(at: string, feed: Feed, digest: DigestAnswer): string {
  const json = JSON.stringify({ at, feed, digest }).replace(/</g, "\\u003c");
  return `// Radar's snapshot for the artifact face (src/node/verbs.ts snapshot), out of git.\nwindow.RADAR_SNAPSHOT = ${json};\n`;
}

/** The command line: one line to print, and the exit code. */
export async function main(argv: string[], env: Record<string, string | undefined>, open?: () => Promise<Backend>): Promise<{ line: string; code: number }> {
  const opener = open ?? (() => openBackend(whereFrom(env), globalThis.fetch));
  const [command, name, value] = argv;
  if (command === "verb") {
    let raw: unknown;
    try {
      raw = decodeValue(value);
    } catch (e) {
      return { line: encode(refuse(e instanceof Error ? e.message : String(e))), code: 0 };
    }
    return { line: encode(await runVerb(name ?? "", raw, opener)), code: 0 };
  }
  if (command === "snapshot") {
    const i = argv.indexOf("--out");
    const out = resolve(REPO, i >= 0 && argv[i + 1] ? argv[i + 1]! : join("artifact", "snapshot.js"));
    const backend = await opener();
    const text = snapshotScript(new Date().toISOString(), await backend.feed(), await backend.digest());
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text, "utf8");
    return { line: `radar: snapshot written to ${out} (via ${backend.via})`, code: 0 };
  }
  return { line: "usage: verbs.ts verb <name> <base64 JSON> | verbs.ts snapshot [--out <file>]", code: 2 };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { line, code } = await main(process.argv.slice(2), process.env);
  process.stdout.write(line + "\n");
  process.exitCode = code;
}
