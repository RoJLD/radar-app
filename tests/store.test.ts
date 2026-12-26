import { describe, expect, it } from "vitest";
import { d1Db } from "@hub/web-kit/store";
import { migrate, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, fakeD1, memoryDb, memoryStore } from "./helpers.ts";

const anime = { name: "An anime", category: "oeuvre" as const, kind: "Anime", progress: { done: 8, total: 12, unit: "episodes" } };

describe("migrations", () => {
  it("apply once, then nothing is left to apply", () => {
    const db = memoryDb();
    expect(migrate(db, MIGRATIONS_DIR)).toEqual([]);
  });
});

describe("follows", () => {
  it("are created, read back with their progress, updated and deleted", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    expect(f).toMatchObject({ name: "An anime", category: "oeuvre", kind: "Anime", progress: { done: 8, total: 12, unit: "episodes" } });
    expect((await s.updateFollow(ALICE, f.id, { progress: { done: 9, total: 12, unit: "episodes" } }))?.progress?.done).toBe(9);
    expect(await s.deleteFollow(ALICE, f.id)).toBe(true);
    expect(await s.listFollows(ALICE)).toEqual([]);
  });

  it("belong to their user only: another user can neither read, change nor delete them", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    expect(await s.listFollows(BOB)).toEqual([]);
    expect(await s.getFollow(BOB, f.id)).toBeNull();
    expect(await s.updateFollow(BOB, f.id, { name: "taken" })).toBeNull();
    expect(await s.deleteFollow(BOB, f.id)).toBe(false);
    expect((await s.getFollow(ALICE, f.id))?.name).toBe("An anime");
  });
});

describe("items", () => {
  const item = (followId: string, externalId = "ep-9") => ({
    followId,
    source: "anilist",
    externalId,
    title: "Episode 9",
    priority: "now" as const,
  });

  it("are deduplicated on (follow, source, external id)", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    expect(await s.addItem(ALICE, item(f.id))).not.toBeNull();
    expect(await s.addItem(ALICE, item(f.id))).toBeNull();
    expect(await s.addItem(ALICE, item(f.id, "ep-10"))).not.toBeNull();
    expect(await s.listItems(ALICE)).toHaveLength(2);
  });

  it("are dated when first seen, until they are unseen again", async () => {
    let t = "2026-12-07T10:00:00.000Z";
    const s = new Store(sqliteDb(memoryDb()), () => new Date(t));
    await s.ensureUser(ALICE, "Alice");
    const f = await s.createFollow(ALICE, anime);
    const i = (await s.addItem(ALICE, item(f.id)))!;
    expect(i.seenAt).toBeNull();
    expect((await s.updateItem(ALICE, i.id, { seen: true }))?.seenAt).toBe(t);
    const first = t;
    t = "2026-12-08T10:00:00.000Z";
    expect((await s.updateItem(ALICE, i.id, { saved: true, seen: true }))?.seenAt).toBe(first);
    expect((await s.updateItem(ALICE, i.id, { seen: false }))?.seenAt).toBeNull();
    expect((await s.updateItem(ALICE, i.id, { seen: true }))?.seenAt).toBe(t);
  });

  it("cannot be added to another user's follow", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    expect(await s.addItem(BOB, item(f.id))).toBeNull();
    expect(await s.listItems(BOB)).toEqual([]);
  });

  it("are marked seen by their user only, unseen first, filtered by category", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    const topic = await s.createFollow(ALICE, { name: "AI", category: "theme", kind: null, progress: null });
    const a = (await s.addItem(ALICE, item(f.id)))!;
    await s.addItem(ALICE, { ...item(topic.id, "article-1"), priority: "later" });
    expect(await s.setSeen(BOB, a.id, true)).toBeNull();
    expect((await s.setSeen(ALICE, a.id, true))?.seen).toBe(true);
    expect((await s.listItems(ALICE)).map((i) => i.seen)).toEqual([false, true]);
    expect((await s.listItems(ALICE, "theme")).map((i) => i.externalId)).toEqual(["article-1"]);
  });

  it("leave with their follow", async () => {
    const s = await memoryStore();
    const f = await s.createFollow(ALICE, anime);
    await s.addItem(ALICE, item(f.id));
    await s.deleteFollow(ALICE, f.id);
    expect(await s.listItems(ALICE)).toEqual([]);
  });
});

describe("settings", () => {
  it("default, then keep each user's own", async () => {
    const s = await memoryStore();
    expect(await s.getSettings(ALICE)).toEqual({ filter: "all", reward: false, digestFrequency: "weekly", focusBridge: false, algorithm: null, discover: false });
    await s.updateSettings(ALICE, { filter: "lieu", reward: true });
    expect(await s.getSettings(ALICE)).toMatchObject({ filter: "lieu", reward: true });
    expect((await s.getSettings(BOB)).filter).toBe("all");
  });
});

describe("erasure", () => {
  it("deletes the user and every row of theirs, and nobody else's", async () => {
    const s = await memoryStore();
    const fa = await s.createFollow(ALICE, anime);
    await s.addItem(ALICE, { followId: fa.id, source: "anilist", externalId: "x", title: "t", priority: "now" });
    await s.updateSettings(ALICE, { reward: true });
    await s.createFollow(BOB, anime);
    expect(await s.deleteUser(ALICE)).toBe(true);
    expect(await s.listFollows(ALICE)).toEqual([]);
    expect(await s.listItems(ALICE)).toEqual([]);
    expect((await s.getSettings(ALICE)).reward).toBe(false);
    expect(await s.listFollows(BOB)).toHaveLength(1);
  });
});

describe("the D1 adapter", () => {
  it("runs the same store over D1's prepared statements", async () => {
    const s = new Store(d1Db(fakeD1(memoryDb())));
    await s.ensureUser(ALICE, "Alice");
    const f = await s.createFollow(ALICE, anime);
    const i = await s.addItem(ALICE, { followId: f.id, source: "anilist", externalId: "ep-9", title: "Episode 9", priority: "now" });
    expect(i?.seen).toBe(false);
    expect(await s.addItem(ALICE, { followId: f.id, source: "anilist", externalId: "ep-9", title: "Episode 9", priority: "now" })).toBeNull();
    expect((await s.setSeen(ALICE, i!.id, true))?.seen).toBe(true);
    expect(await s.listFollows(ALICE)).toHaveLength(1);
  });
});
