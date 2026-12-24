// The private export to the user's GitHub repo from the command line (SPEC §8.1): reads the local store, pushes one
// commit, or writes the files to a folder instead.
//
//   pnpm export                     # the local user's data to RADAR_GITHUB_REPO (RADAR_GITHUB_BRANCH, default main)
//   pnpm export -- --out <folder>   # the same files written to a folder, GitHub left alone (no token needed)
//   pnpm export -- --user <id>      # another account of the store (default RADAR_GITHUB_ACCOUNT, else local)
//
// The store: RADAR_DB (default data/radar.db). The token: RADAR_GITHUB_TOKEN, set by the user in their environment
// (a fine-grained token, Contents: read and write on that one repo); never typed here, never printed.
//
// Exit code: 0 exported (or nothing new), 1 GitHub refused or failed, 2 a usage error or a missing setting.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { SourceStore } from "../store/sources.ts";
import { Store } from "../store/store.ts";
import { GithubError, collectExport, exportFiles, githubConfigFrom, runExport, type GithubEnv } from "./github.ts";

export interface ExportOptions {
  out: string | null;
  user: string | null;
}

export function parseArgs(argv: string[]): ExportOptions {
  const o: ExportOptions = { out: null, user: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--" && i === 0) continue; // pnpm export -- --out x: pnpm passes the separator on
    if (a === "--out" && v) o.out = v;
    else if (a === "--user" && v) o.user = v;
    else throw new Error(`radar export: unknown or incomplete argument ${a}; see the header of src/export/cli.ts`);
    i++;
  }
  return o;
}

export interface CliEnv extends GithubEnv {
  RADAR_DB?: string;
}

/** One run: the lines to print and the exit code. `fetch` is GitHub's (the tests' fake). */
export async function main(argv: string[], env: CliEnv, fetchFn?: typeof fetch): Promise<{ lines: string[]; code: number }> {
  let o: ExportOptions;
  try {
    o = parseArgs(argv);
  } catch (e) {
    return { lines: [(e as Error).message], code: 2 };
  }
  const dbPath = resolve(env.RADAR_DB ?? join("data", "radar.db"));
  if (!existsSync(dbPath)) return { lines: [`radar export: no store at ${dbPath} (RADAR_DB)`], code: 2 };
  const sqlite = openSqlite(dbPath);
  try {
    migrate(sqlite, MIGRATIONS_DIR);
    const db = sqliteDb(sqlite);
    const store = new Store(db);
    const sources = new SourceStore(db);
    const config = githubConfigFrom(env);
    const userId = o.user ?? config.account ?? "local";

    if (o.out) {
      const { files, counts } = exportFiles(await collectExport(store, sources, userId));
      for (const [path, text] of Object.entries(files)) {
        const target = resolve(o.out, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text, "utf8");
      }
      return { lines: [`radar export: ${counts.follows} follow(s), ${counts.seen} seen, written to ${resolve(o.out)}`], code: 0 };
    }
    if (config.missing.length) {
      return { lines: [`radar export: not configured, nothing exported: missing ${config.missing.join(", ")} (README, « The GitHub export »)`], code: 2 };
    }
    try {
      const r = await runExport({ config, store, sources, userId, ...(fetchFn && { fetch: fetchFn }) });
      return {
        lines: [
          r.changed
            ? `radar export: ${r.counts.follows} follow(s), ${r.counts.seen} seen, committed to ${r.repo} (${r.branch}): ${r.url}`
            : `radar export: nothing new since the last export (${r.repo}, ${r.branch} at ${r.commit.slice(0, 7)})`,
        ],
        code: 0,
      };
    } catch (e) {
      if (e instanceof GithubError) return { lines: [`radar export: ${e.message}`], code: 1 };
      throw e;
    }
  } finally {
    sqlite.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const { lines, code } = await main(process.argv.slice(2), process.env);
  (code ? console.error : console.log)(lines.join("\n"));
  process.exitCode = code;
}
