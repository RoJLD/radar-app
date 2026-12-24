// Where the user stands in a follow (wi-radar-progress-tracking): « Vu » moves the progress, the releases raise its total.
import { describe, expect, it } from "vitest";
import { priorityOf } from "../src/core/priority.ts";
import { afterReleased, afterSeen, entryNumber, highest, stepOf } from "../src/core/progress.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";

describe("the progress rules", () => {
  it("reads an entry's number and step from its id, and a progress's step from its unit", () => {
    expect(entryNumber("anilist:424242:ep12")).toEqual({ step: "ep", n: 12 });
    expect(entryNumber("mangaupdates:123456789:ch105.5")).toEqual({ step: "ch", n: 105 });
    expect(entryNumber("mangaupdates:123456789:v4")).toBeNull();
    expect(entryNumber("yt:abc")).toBeNull();
    expect([stepOf("épisodes"), stepOf("episodes"), stepOf("Chapitres"), stepOf("chapters"), stepOf("tomes")]).toEqual(["ep", "ep", "ch", "ch", null]);
    expect(highest(["a:ep3", "a:ep12", "b:ch40", "c:ep7"], "ep")).toBe(12);
  });

  it("moves done up to the entry seen, never down, and keeps the total at least what was released", () => {
    expect(afterSeen(null, "ep", 9, 12)).toEqual({ done: 9, total: 12, unit: "épisodes" });
    expect(afterSeen({ done: 9, total: 12, unit: "épisodes" }, "ep", 3, 12)).toEqual({ done: 9, total: 12, unit: "épisodes" });
    expect(afterSeen({ done: 9, total: 12, unit: "épisodes" }, "ep", 14, 13)).toEqual({ done: 14, total: 14, unit: "épisodes" });
    const tomes = { done: 2, total: 5, unit: "tomes" };
    expect(afterSeen(tomes, "ch", 40, 40)).toBe(tomes); // another unit: left as it is
  });

  it("raises the total on a release, only in the progress's own step", () => {
    const p = { done: 9, total: 12, unit: "épisodes" };
    expect(afterReleased(p, "ep", 13)).toEqual({ done: 9, total: 13, unit: "épisodes" });
    expect(afterReleased(p, "ep", 11)).toBe(p);
    expect(afterReleased(null, "ep", 13)).toBeNull();
  });
});

describe("the store keeps the progress", () => {
  async function world() {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    await store.ensureUser(BOB, "Bob");
    const sources = new SourceStore(db);
    const follow = await store.createFollow(ALICE, { name: "An anime", category: "oeuvre", kind: "Anime", progress: null });
    const src = (await sources.add(ALICE, follow.id, { source: "anilist", ref: "https://anilist.co/anime/424242", settings: {} }))!;
    const ep = (n: number) => ({ externalId: `anilist:424242:ep${n}`, kind: "episode" as const, title: `ep ${n}`, priority: priorityOf("episode") });
    return { store, sources, follow, src, ep };
  }

  it("« Vu » on an episode starts and moves the follow's progress; « Revoir » and an older one leave it", async () => {
    const { store, sources, follow, src, ep } = await world();
    await sources.report({ sourceId: src.id, entries: [ep(1), ep(2), ep(3), ep(4)], cursor: null, error: null });
    const items = await store.listItems(ALICE);
    const byN = (n: number) => items.find((i) => i.externalId.endsWith(`:ep${n}`))!;

    await store.setSeen(ALICE, byN(2).id, true);
    expect((await store.getFollow(ALICE, follow.id))!.progress).toEqual({ done: 2, total: 4, unit: "épisodes" });
    await store.setSeen(ALICE, byN(1).id, true);
    await store.setSeen(ALICE, byN(2).id, false);
    expect((await store.getFollow(ALICE, follow.id))!.progress).toEqual({ done: 2, total: 4, unit: "épisodes" });
    await store.setSeen(ALICE, byN(4).id, true);
    expect((await store.getFollow(ALICE, follow.id))!.progress).toEqual({ done: 4, total: 4, unit: "épisodes" });
    expect(await store.setSeen(BOB, byN(3).id, true)).toBeNull(); // not Bob's
  });

  it("a check's releases raise the total of a follow that counts in their step", async () => {
    const { store, sources, follow, src, ep } = await world();
    await store.updateFollow(ALICE, follow.id, { progress: { done: 3, total: 4, unit: "épisodes" } });
    await sources.report({ sourceId: src.id, entries: [ep(4), ep(5), ep(6)], cursor: null, error: null });
    expect((await store.getFollow(ALICE, follow.id))!.progress).toEqual({ done: 3, total: 6, unit: "épisodes" });
    await sources.report({ sourceId: src.id, entries: [], cursor: null, error: "HTTP 503" });
    expect((await store.getFollow(ALICE, follow.id))!.progress?.total).toBe(6);
  });
});
