// Fills a local store with the prototype's invented sample (fixtures/sample.json) for the local user, so the page
// shows a feed before the sources are wired. Refuses a user who already follows something.
//
//   pnpm seed                      # data/radar.db
//   RADAR_DB=data/other.db pnpm seed
//
// The server seeds the same way at start when RADAR_SEED names such a file (local mode only): the artifact face's
// sandbox record (kit.json artifact, hub-apps ADR-059) starts it on a throwaway store with fixtures/face-seed.json.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Category, FollowStatus, Priority, Progress } from "../core/model.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { Store } from "../store/store.ts";

export interface Sample {
  follows: { key: string; name: string; category: Category; kind?: string; progress?: Progress; status?: FollowStatus; link?: string }[];
  items: { follow: string; title: string; detail: string; priority: Priority; seen?: boolean }[];
}

export const SAMPLE_PATH = join(import.meta.dirname, "..", "..", "fixtures", "sample.json");

/** Returns the number of follows and items added; 0 and 0 when the user already follows something. */
export async function seed(store: Store, userId: string, sample: Sample): Promise<{ follows: number; items: number }> {
  if ((await store.listFollows(userId)).length) return { follows: 0, items: 0 };
  const ids = new Map<string, string>();
  for (const f of [...sample.follows].reverse()) {
    const made = await store.createFollow(userId, { name: f.name, category: f.category, kind: f.kind ?? null, progress: f.progress ?? null, ...(f.status && { status: f.status }), ...(f.link && { link: f.link }) });
    ids.set(f.key, made.id);
  }
  let items = 0;
  for (const [n, i] of [...sample.items].reverse().entries()) {
    const followId = ids.get(i.follow);
    if (!followId) throw new Error(`sample item ${i.title}: no follow ${i.follow}`);
    const made = await store.addItem(userId, { followId, source: "sample", externalId: `sample-${n}`, title: i.title, detail: i.detail, priority: i.priority });
    if (made && i.seen) await store.setSeen(userId, made.id, true);
    if (made) items++;
  }
  return { follows: ids.size, items };
}

/** A sample file (the shape of fixtures/sample.json) read and seeded for the user. */
export async function seedFile(store: Store, userId: string, file: string): Promise<{ follows: number; items: number }> {
  return seed(store, userId, JSON.parse(readFileSync(resolve(file), "utf8").trimStart()) as Sample); // trimStart: a BOM too
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  // imported here only: the server imports this file, and awaits its main at its top level
  const { LOCAL_USER } = await import("./server.ts");
  const dbPath = resolve(process.env.RADAR_DB ?? "data/radar.db");
  mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = openSqlite(dbPath);
  migrate(sqlite, MIGRATIONS_DIR);
  const store = new Store(sqliteDb(sqlite));
  await store.ensureUser(LOCAL_USER, "Local user");
  const done = await seed(store, LOCAL_USER, JSON.parse(readFileSync(SAMPLE_PATH, "utf8")) as Sample);
  console.log(
    done.follows
      ? `radar seed: ${done.follows} follows and ${done.items} items added to ${dbPath} (invented sample)`
      : `radar seed: the local user of ${dbPath} already follows something; nothing added`,
  );
}
