// The artifact face's seed (kit.json artifact, hub-apps ADR-059): the invented follows and items the server seeds at
// start when `hub.ps1 artifact radar` starts it on a throwaway store (RADAR_SEED), before recording the face's fixture.
// The seed must still apply whole, and every read the face records must answer, or the face would show less than the
// seed says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { CATEGORIES } from "../src/core/model.ts";
import { seedFile } from "../src/node/seed.ts";
import { buildServer } from "../src/node/server.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const kit = JSON.parse(readFileSync(join(ROOT, "kit.json"), "utf8"));
const SEED = "fixtures/face-seed.json";
const PORT = 8790;

type Path = string | { each: string; key: string; path: string };

describe("the artifact face's seed", () => {
  it("is the sandbox record's, read by the server at start from RADAR_SEED on a throwaway store", () => {
    const rec = kit.artifact.record;
    expect(rec.source).toBe("sandbox");
    expect(rec.env.RADAR_SEED).toBe(SEED);
    expect(rec.env.RADAR_DB).toContain("{tmp}");
    expect(rec.env.RADAR_AUTH).toBe("local");
    // the host's own configuration stays out of the face: the owner's repo, keys and tokens blanked
    for (const k of ["RADAR_YOUTUBE_KEY", "RADAR_INGEST_TOKEN", "RADAR_GITHUB_REPO", "RADAR_GITHUB_TOKEN", "RADAR_GITHUB_ACCOUNT"]) expect(rec.env[k], k).toBe("");
    expect(readFileSync(join(ROOT, SEED), "utf8")).toContain("invented titles and names, never real data");
  });

  it("is seeded whole, every category, a watchlist follow, seen and unseen items; every recorded read answers", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    const done = await seedFile(store, ALICE, join(ROOT, SEED));
    const seed = JSON.parse(readFileSync(join(ROOT, SEED), "utf8"));
    expect(done).toEqual({ follows: seed.follows.length, items: seed.items.length });
    const follows = await store.listFollows(ALICE);
    expect(new Set(follows.map((f) => f.category))).toEqual(new Set(CATEGORIES));
    expect(follows.some((f) => f.status === "watchlist")).toBe(true);
    const items = await store.listItems(ALICE);
    expect(items.some((i) => i.seen) && items.some((i) => !i.seen)).toBe(true);

    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: PORT });
    const get = (path: string) => app.request(path, { headers: { host: `127.0.0.1:${PORT}` } });
    for (const p of kit.artifact.record.paths as Path[]) {
      if (typeof p === "string") {
        expect((await get(p)).status, p).toBe(200);
        continue;
      }
      const list = (await (await get(p.each)).json()) as Record<string, string>[];
      expect(list.length, p.each).toBeGreaterThan(0);
      for (const row of list) {
        const path = p.path.replace(`{${p.key}}`, encodeURIComponent(row[p.key]!));
        expect((await get(path)).status, path).toBe(200);
      }
    }
  });

  it("is refused a second time: the server seeds a local user who follows nothing yet", async () => {
    const store = new Store(sqliteDb(memoryDb()));
    await store.ensureUser(ALICE, "Alice");
    await seedFile(store, ALICE, join(ROOT, SEED));
    expect(await seedFile(store, ALICE, join(ROOT, SEED))).toEqual({ follows: 0, items: 0 });
  });
});
