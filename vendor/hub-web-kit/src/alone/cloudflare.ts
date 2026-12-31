// An app on Cloudflare: its Worker (the app's src/worker.ts), its page's files, its D1 database, all through wrangler, with
// the account its owner signed in to (`wrangler login`). A rehearsal does the same on this computer, with no account.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Exec } from "../ai/node.ts";
import { randomToken, sha256 } from "../accounts/random.ts";
import { LEVELS, OWNER_KEY_MINUTES, type Level } from "../opening/state.ts";
import { Refused, type AloneConfig } from "./config.ts";
import { copyFile } from "./copies.ts";
import { contentOfFile, differences, dumpStore, storeFromSql } from "./dump.ts";

export const WRANGLER = "wrangler@4.177.0";
/** What the Worker runs as; raised with WRANGLER, after a rehearsal. */
const COMPATIBILITY = "2026-12-01";

export interface Database {
  name: string;
  id: string;
}

/** The page's files, laid as the Node server mounts them (the web template's server.ts). */
const PAGES: readonly (readonly [string, string])[] = [
  ["web", ""],
  ["ui", "ui"],
  ["devkit", "devkit"],
  [join("vendor", "hub-web-kit", "src", "client"), "kit"],
];

const quoted = (s: string) => `'${s.replaceAll("'", "''")}'`;

export class Cloudflare {
  readonly #cfg: AloneConfig;
  readonly #exec: Exec;
  readonly #platform: string;
  readonly #origin: string;
  readonly #rehearse: boolean;
  /** The database the commands speak to: the one in service, a new one while it is filled. */
  #database: Database | null;
  /** Where wrangler works: its configuration, the page's files, and a rehearsal's database. */
  readonly folder: string;

  constructor(cfg: AloneConfig, options: { exec: Exec; platform: string; origin: string; rehearse: boolean; database?: Database | undefined }) {
    this.#cfg = cfg;
    this.#exec = options.exec;
    this.#platform = options.platform;
    this.#origin = options.origin;
    this.#rehearse = options.rehearse;
    this.#database = options.database ?? null;
    this.folder = join(cfg.root, "data", "place", options.rehearse ? "rehearsal" : "cloudflare");
  }

  /** The variable the app's Worker reads its address from: GARDE_MANGER_ORIGIN. */
  get originVar(): string {
    return `${this.#cfg.app.toUpperCase().replaceAll("-", "_")}_ORIGIN`;
  }

  /** Refuses an app that cannot run there. */
  ready(): void {
    if (!existsSync(join(this.#cfg.root, "src", "worker.ts"))) throw new Refused("this app has no src/worker.ts: it does not run on Cloudflare yet (kit/web/README.md, « Where an app lives »)");
  }

  async #wrangler(what: string, args: readonly string[]): Promise<string> {
    // Every argument is a constant or a name made here: cmd.exe has nothing to misread.
    const all = ["dlx", WRANGLER, ...args];
    const r = await (this.#platform === "win32" ? this.#exec("cmd.exe", ["/d", "/c", "pnpm", ...all], { cwd: this.folder, timeoutMs: 900_000 }) : this.#exec("pnpm", all, { cwd: this.folder, timeoutMs: 900_000 }));
    if (r.code !== 0) throw new Error(`Cloudflare: ${what} failed: ${`${r.err}\n${r.out}`.trim().split(/\r?\n/).filter((l) => l.trim()).slice(-8).join(" ")}`);
    return r.out;
  }
  get #where(): string {
    return this.#rehearse ? "--local" : "--remote";
  }

  /** Names the database the next commands speak to, whatever a command cut short left in wrangler.json. */
  use(database: Database): void {
    this.#database = database;
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.#configure(database);
  }

  #configure(database: Database): void {
    const host = new URL(this.#origin).host;
    const config = {
      name: this.#cfg.app,
      main: "../../../src/worker.ts",
      compatibility_date: COMPATIBILITY,
      compatibility_flags: ["nodejs_compat"],
      send_metrics: false,
      // The Worker first: the page has the same guards as from the app's own server.
      assets: { directory: "assets", binding: "ASSETS", run_worker_first: true },
      d1_databases: [{ binding: "DB", database_name: database.name, database_id: database.id, migrations_dir: "../../../migrations" }],
      vars: { [this.originVar]: this.#origin },
      preview_urls: false,
      ...(host.endsWith(".workers.dev") ? { workers_dev: true } : { workers_dev: false, routes: [{ pattern: host, custom_domain: true }] }),
    };
    writeFileSync(join(this.folder, "wrangler.json"), JSON.stringify(config, null, 2) + "\n", "utf8");
  }

  #pages(): void {
    const to = join(this.folder, "assets");
    rmSync(to, { recursive: true, force: true });
    for (const [from, under] of PAGES) if (existsSync(join(this.#cfg.root, from))) cpSync(join(this.#cfg.root, from), join(to, under), { recursive: true });
  }

  /** The SQL run on the database in service; read from a file, so no shell sees it. */
  async #run(what: string, sql: string): Promise<void> {
    if (this.#database) this.use(this.#database);
    const file = join(this.folder, "run.sql");
    writeFileSync(file, sql, { encoding: "utf8", mode: 0o600 });
    try {
      await this.#wrangler(what, ["d1", "execute", "DB", this.#where, "--yes", "--file", "run.sql"]);
    } finally {
      rmSync(file, { force: true });
    }
  }

  async #export(to: string): Promise<void> {
    if (this.#database) this.use(this.#database);
    const file = join(this.folder, "export.sql");
    rmSync(file, { force: true });
    try {
      await this.#wrangler("reading the data back", ["d1", "export", "DB", this.#where, "--skip-confirmation", "--output", "export.sql"]);
      storeFromSql(file, to);
    } finally {
      rmSync(file, { force: true });
    }
  }

  /** Makes a new database, fills it with a store, reads it back and compares. The one in service is never written to. */
  async fill(store: string, now = new Date()): Promise<Database> {
    if (this.#rehearse) rmSync(this.folder, { recursive: true, force: true });
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const sql = dumpStore(store);
    const serving = this.#database;
    let made = false;
    const database = { name: `${this.#cfg.app}-${now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}`, id: "00000000-0000-0000-0000-000000000001" };
    const back = join(this.folder, "back.db");
    try {
      if (!this.#rehearse) {
        await this.#wrangler("making the database", ["d1", "create", database.name]);
        made = true;
        const listed = await this.#wrangler("reading the databases", ["d1", "list", "--json"]);
        const found = (JSON.parse(listed.slice(listed.indexOf("["))) as { name: string; uuid: string }[]).find((d) => d.name === database.name);
        if (!found) throw new Error(`Cloudflare: the database ${database.name} was made and is not listed`);
        database.id = found.uuid;
      }
      this.use(database);
      this.#pages();
      await this.#run("sending the data", sql);
      await this.#export(back);
      const lost = differences(contentOfFile(store), contentOfFile(back));
      if (lost.length) throw new Error(`Cloudflare does not give back what it was sent: ${lost.join(", ")}`);
      return database;
    } catch (e) {
      if (serving) this.use(serving);
      throw made ? new Error(`${(e as Error).message}. The database ${database.name}, which may hold some of the data, is yours to delete there`, { cause: e }) : e;
    } finally {
      rmSync(back, { force: true });
    }
  }

  /** Publishes the app over a database: the migrations it lacks, then the code. */
  async publish(database: Database): Promise<void> {
    this.ready();
    this.use(database);
    this.#pages();
    await this.#wrangler("the migrations", ["d1", "migrations", "apply", "DB", this.#where]);
    if (!this.#rehearse) await this.#wrangler("publishing", ["deploy"]);
  }

  /** The data there, as a copy like the others in data/backups. */
  async pull(): Promise<string> {
    return copyFile(this.#cfg, (part) => this.#export(part));
  }

  /** Who the address answers, as the app's setting says there; its owner may have closed it from its page. */
  async level(): Promise<Level> {
    if (this.#database) this.use(this.#database);
    const said = await this.#wrangler("reading who gets in", ["d1", "execute", "DB", this.#where, "--yes", "--json", "--command", "SELECT level FROM opening"]);
    const [{ results } = { results: [] }] = JSON.parse(said.slice(said.indexOf("["))) as { results: { level?: Level }[] }[];
    const level = results[0]?.level ?? "me";
    if (!LEVELS.includes(level)) throw new Error(`Cloudflare: the app's setting there is ${String(level)}, which this version does not know`);
    return level;
  }

  /** The address answers nobody any more: the app's setting, read at each request. */
  close(): Promise<void> {
    return this.#run("closing the address", "UPDATE opening SET level = 'me' WHERE id = 1;");
  }
  /** The setting as it was before `close`. */
  putBack(level: Level): Promise<void> {
    return this.#run("putting back who gets in", `UPDATE opening SET level = ${quoted(level)} WHERE id = 1;`);
  }

  /** Another way in for the owner (../opening/state.ts, ownerKey), written in the database itself. */
  async ownerKey(owner: string, now = Date.now()): Promise<string> {
    const key = randomToken();
    const until = new Date(now + OWNER_KEY_MINUTES * 60_000).toISOString();
    await this.#run("making a way in", `DELETE FROM door_keys WHERE user_id = ${quoted(owner)};\nINSERT INTO door_keys (key_hash, user_id, expires_at) VALUES (${quoted(await sha256(key))}, ${quoted(owner)}, ${quoted(until)});`);
    return key;
  }

  /** Whether the app answers at its address, within a minute. */
  async answers(waitMs = 60_000): Promise<boolean> {
    for (const end = Date.now() + waitMs; Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) {
      const said = await fetch(`${this.#origin}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json() as Promise<{ app?: unknown }>, () => null).catch(() => null);
      if (said?.app === this.#cfg.app) return true;
    }
    return false;
  }

  serveLine(): string {
    return `pnpm dlx ${WRANGLER} dev --config ${join(this.folder, "wrangler.json")} --host ${new URL(this.#origin).host} --upstream-protocol https`;
  }
}
