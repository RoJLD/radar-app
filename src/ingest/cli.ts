// The ingestor on Node: checks the sources due once (or every N minutes) and records what is new.
//
//   pnpm ingest                                  # the local store (RADAR_DB, default data/radar.db), once
//   pnpm ingest -- --loop 30                     # every 30 minutes, until stopped (a container, a PC over SSH)
//   pnpm ingest -- --api https://radar.example.org   # another host's API, its token in RADAR_INGEST_TOKEN
//   pnpm ingest -- --limit 20                    # at most 20 sources per run (default 100)
//
// YouTube sources are checked only where RADAR_YOUTUBE_KEY is set (the owner's YouTube Data API key).
//
// Exit code: 0 when every source answered, 1 when one failed (each failure printed), 2 on a usage error.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { httpSink } from "@hub/web-kit/ingest";
import { runIngest, type DueSource, type Report, type RunResult, type Sink } from "../core/ingest.ts";
import { inboxFrom } from "../mail/inbox.ts";
import { hostSettingsIn } from "../node/host-settings.ts";
import { adaptersFor } from "../sources/index.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { SourceStore } from "../store/sources.ts";

export interface CliOptions {
  api: string | null;
  loopMinutes: number | null;
  limit: number;
}

export function parseArgs(argv: string[]): CliOptions {
  const o: CliOptions = { api: null, loopMinutes: null, limit: 100 };
  // pnpm 12 passes the `--` of `pnpm ingest -- --loop 30` on to the script: skip a leading one
  if (argv[0] === "--") argv = argv.slice(1);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--api" && v) o.api = v;
    else if (a === "--loop" && v && Number(v) >= 1) o.loopMinutes = Number(v);
    else if (a === "--limit" && v && Number.isInteger(Number(v)) && Number(v) >= 1) o.limit = Number(v);
    else throw new Error(`radar ingest: unknown or incomplete argument ${a}; see the header of src/ingest/cli.ts`);
    i++;
  }
  return o;
}

export function summary(r: RunResult): string {
  const lines = [`radar ingest: ${r.checked} source(s) checked, ${r.added} new item(s), ${r.failed.length} failed`];
  for (const f of r.failed) lines.push(`  failed ${f.sourceId}: ${f.error}`);
  return lines.join("\n");
}

function localSink(): Sink {
  const dbPath = resolve(process.env.RADAR_DB ?? "data/radar.db");
  mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = openSqlite(dbPath);
  migrate(sqlite, MIGRATIONS_DIR);
  return new SourceStore(sqliteDb(sqlite)).sink();
}

async function main(): Promise<number> {
  let o: CliOptions;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  let sink: Sink;
  if (o.api) {
    const token = process.env.RADAR_INGEST_TOKEN;
    if (!token) {
      console.error("radar ingest: --api needs the token in RADAR_INGEST_TOKEN");
      return 2;
    }
    sink = httpSink<DueSource, Report>(o.api, token);
  } else sink = localSink();
  const env = hostSettingsIn({ env: process.env, root: resolve(import.meta.dirname, "..", "..") }).env(); // the key and the mailbox set in the page too
  const adapters = adaptersFor(env, inboxFrom(env));
  for (;;) {
    const r = await runIngest({ sink, adapters, limit: o.limit });
    console.log(`${new Date().toISOString()} ${summary(r)}`);
    if (!o.loopMinutes) return r.failed.length ? 1 : 0;
    await new Promise((res) => setTimeout(res, o.loopMinutes! * 60_000));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = await main();
}
