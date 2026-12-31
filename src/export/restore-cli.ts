// The restore of a GitHub export from the command line (SPEC §8.1): reads
// radar/follows.json and radar/history.json from a folder or from the user's repo, prints what it would add, update
// and keep, and writes it with --apply. Nothing of the store is ever deleted.
//
//   pnpm restore -- --from-folder <dir>        # the folder `pnpm export -- --out <dir>` wrote (or its radar/ folder)
//   pnpm restore -- --from-file radar-export.json   # the file of the page's « Exporter mes données »
//   pnpm restore -- --from-github              # RADAR_GITHUB_REPO (RADAR_GITHUB_BRANCH, default main), read only
//   pnpm restore -- --from-github --apply      # the same, written to the store (a dry run without it)
//   pnpm restore -- ... --user <id>            # another account of the store (default RADAR_GITHUB_ACCOUNT, else local)
//
// (`pnpm import` is pnpm's own command, hence `restore`.) The store: RADAR_DB (default data/radar.db), created when it
// does not exist yet (a reinstall). The token: RADAR_GITHUB_TOKEN, the export's; never typed here, never printed.
//
// Exit code: 0 planned or restored (or nothing to restore), 1 GitHub refused or the export was refused (its format, an
// entry), 2 a usage error or a missing setting.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { Store } from "../store/store.ts";
import { parseAccount, planAccount, type AccountData } from "./account.ts";
import { EXPORT_DIR, GithubError, githubConfigFrom, type GithubEnv } from "./github.ts";
import { FOLLOWS_FILE, RestoreError, applyRestore, describePlan, parseExport, planRestore, readGithubExport, type ExportData } from "./restore.ts";

const LOCAL_USER = "local";

export interface RestoreOptions {
  folder: string | null;
  file?: string;
  github: boolean;
  apply: boolean;
  user: string | null;
}

export function parseArgs(argv: string[]): RestoreOptions {
  const o: RestoreOptions = { folder: null, github: false, apply: false, user: null };
  const usage = (why: string) => new Error(`radar restore: ${why}; see the header of src/export/restore-cli.ts`);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--" && i === 0) continue; // pnpm restore -- --apply: pnpm passes the separator on
    if (a === "--apply") o.apply = true;
    else if (a === "--from-github") o.github = true;
    else if ((a === "--from-folder" || a === "--from-file") && v) {
      o[a === "--from-file" ? "file" : "folder"] = v;
      i++;
    } else if (a === "--user" && v) {
      o.user = v;
      i++;
    } else throw usage(`unknown or incomplete argument ${a}`);
  }
  if (Number(o.github) + Number(Boolean(o.folder)) + Number(Boolean(o.file)) !== 1) throw usage("give one of --from-file <file>, --from-folder <dir> or --from-github");
  return o;
}

/** The two files from a folder: the one `pnpm export -- --out` wrote (radar/ inside it), or that radar/ folder itself. */
export function readFolderExport(dir: string): { follows: string; history: string } {
  const inside = existsSync(join(dir, FOLLOWS_FILE)) ? join(dir, EXPORT_DIR) : dir;
  const follows = join(inside, "follows.json");
  const history = join(inside, "history.json");
  if (!existsSync(follows)) throw new RestoreError(`no ${FOLLOWS_FILE} in ${resolve(dir)}: give the folder \`pnpm export -- --out\` wrote`);
  if (!existsSync(history)) throw new RestoreError(`no history.json beside ${resolve(follows)}`);
  return { follows: readFileSync(follows, "utf8"), history: readFileSync(history, "utf8") };
}

export interface CliEnv extends GithubEnv {
  RADAR_DB?: string;
}

/** One run: the lines to print and the exit code. `fetch` is GitHub's (the tests' fake). */
export async function main(argv: string[], env: CliEnv, fetchFn?: typeof fetch): Promise<{ lines: string[]; code: number }> {
  let o: RestoreOptions;
  try {
    o = parseArgs(argv);
  } catch (e) {
    return { lines: [(e as Error).message], code: 2 };
  }
  const config = githubConfigFrom(env);
  if (o.github && config.missing.length) {
    return { lines: [`radar restore: not configured, nothing read: missing ${config.missing.join(", ")} (README, « The GitHub export »)`], code: 2 };
  }
  let data: ExportData | AccountData;
  try {
    if (o.file) {
      if (!existsSync(o.file)) throw new RestoreError(`no file ${resolve(o.file)}`);
      data = parseAccount(readFileSync(o.file, "utf8"));
    } else {
      const text = o.folder ? readFolderExport(o.folder) : await readGithubExport(config, fetchFn);
      data = parseExport(text.follows, text.history);
    }
  } catch (e) {
    if (e instanceof GithubError || e instanceof RestoreError) return { lines: [`radar restore: ${e.message}`], code: 1 };
    throw e;
  }

  const userId = o.user ?? config.account ?? LOCAL_USER;
  const dbPath = resolve(env.RADAR_DB ?? join("data", "radar.db"));
  // a dry run never creates the store: with none yet, it plans against an empty one
  const fresh = !existsSync(dbPath);
  if (fresh && userId !== LOCAL_USER) {
    return { lines: [`radar restore: no store at ${dbPath} (RADAR_DB), so no account ${userId}: sign in once to create it, or restore the local user`], code: 2 };
  }
  if (fresh && o.apply) mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = openSqlite(fresh && !o.apply ? ":memory:" : dbPath);
  try {
    migrate(sqlite, MIGRATIONS_DIR);
    const db = sqliteDb(sqlite);
    const user = await db.first<{ id: string }>("SELECT id FROM users WHERE id = ?", [userId]);
    if (!user && userId !== LOCAL_USER) {
      return { lines: [`radar restore: no account ${userId} in ${dbPath}: sign in once to create it, or give another --user`], code: 2 };
    }
    const account = "reports" in data ? await planAccount(db, userId, data) : null;
    const plan = account ?? (await planRestore(db, userId, data));
    if (fresh && !o.apply) return { lines: [`radar restore: no store at ${dbPath} yet (RADAR_DB): --apply creates it`, ...describePlan(plan, false)], code: 0 };
    if (o.apply && plan.statements.length) {
      if (!user) await new Store(db).ensureUser(LOCAL_USER, "Local user");
      await applyRestore(db, plan);
    }
    return { lines: [...describePlan(plan, o.apply), ...(account ? [`  ${Object.entries(account.more).map(([k, n]) => `${k}: ${n} added`).join(", ")}`] : [])], code: 0 };
  } finally {
    sqlite.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { lines, code } = await main(process.argv.slice(2), process.env);
  (code ? console.error : console.log)(lines.join("\n"));
  process.exitCode = code;
}
