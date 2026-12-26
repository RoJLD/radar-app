import { describe, expect, it } from "vitest";
import { createApp } from "../src/api/app.ts";
import { buildDigest, lastPeriod, zonedMidnight } from "../src/core/digest.ts";
import type { Item } from "../src/core/model.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";

const at = (iso: string) => new Date(iso);

describe("the digest's periods (Paris calendar)", () => {
  it("finds local midnight in winter and in summer", () => {
    expect(zonedMidnight({ y: 2026, m: 12, d: 7 }).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(zonedMidnight({ y: 2026, m: 7, d: 6 }).toISOString()).toBe("2026-07-05T22:00:00.000Z");
  });

  it("weekly: the last week from Monday to Monday, and when the next one ends", () => {
    expect(lastPeriod(at("2026-12-07T10:00:00Z"), "weekly")).toEqual({
      start: "2026-11-29T23:00:00.000Z",
      end: "2026-12-06T23:00:00.000Z",
      next: "2026-12-13T23:00:00.000Z",
    });
    // Sunday 23:30 in Paris: the week is not over yet.
    expect(lastPeriod(at("2026-12-06T22:30:00Z"), "weekly")!.end).toBe("2026-11-29T23:00:00.000Z");
    // Monday 00:30 in Paris (still Sunday in UTC): it is.
    expect(lastPeriod(at("2026-12-06T23:30:00Z"), "weekly")!.end).toBe("2026-12-06T23:00:00.000Z");
  });

  it("weekly across the end of summer time: the week's start in CEST, its end in CET", () => {
    expect(lastPeriod(at("2026-10-27T12:00:00Z"), "weekly")).toMatchObject({
      start: "2026-10-18T22:00:00.000Z",
      end: "2026-10-25T23:00:00.000Z",
    });
  });

  it("daily: yesterday; off: none", () => {
    expect(lastPeriod(at("2026-12-07T10:00:00Z"), "daily")).toEqual({
      start: "2026-12-05T23:00:00.000Z",
      end: "2026-12-06T23:00:00.000Z",
      next: "2026-12-07T23:00:00.000Z",
    });
    expect(lastPeriod(at("2026-12-07T10:00:00Z"), "off")).toBeNull();
  });
});

describe("the digest of a period", () => {
  const item = (id: string, priority: Item["priority"], createdAt: string, seen = false): Item => ({
    id,
    followId: "f",
    source: "rss",
    externalId: id,
    title: id,
    detail: "",
    audioUrl: null,
    minutes: null,
    score: null,
    feedback: null,
    savedAt: null,
    url: null,
    publishedAt: null,
    priority,
    seen,
    seenAt: null,
    createdAt,
  });
  const period = { start: "2026-11-29T23:00:00.000Z", end: "2026-12-06T23:00:00.000Z" };

  it("keeps the period's unseen items, by priority then newest first, and counts them", () => {
    const d = buildDigest(
      [
        item("before", "now", "2026-11-29T22:59:59.000Z"),
        item("first", "now", "2026-11-29T23:00:00.000Z"),
        item("later", "later", "2026-12-03T10:00:00.000Z"),
        item("newer-now", "now", "2026-12-05T10:00:00.000Z"),
        item("seen", "week", "2026-12-04T10:00:00.000Z", true),
        item("week", "week", "2026-12-02T10:00:00.000Z"),
        item("at-end", "now", "2026-12-06T23:00:00.000Z"),
      ],
      period,
    );
    expect(d.itemIds).toEqual(["newer-now", "first", "week", "later"]);
    expect(d.counts).toEqual({ now: 2, week: 1, later: 1 });
    expect(d).toMatchObject({ periodStart: period.start, periodEnd: period.end });
  });
});

describe("the stored digest and its route", () => {
  async function setup() {
    let now = at("2026-12-02T09:00:00Z"); // a Wednesday of the week before 2026-12-07
    let n = 0;
    const store = new Store(sqliteDb(memoryDb()), () => now, () => `id-${++n}`);
    await store.ensureUser(ALICE, "Alice");
    await store.ensureUser(BOB, "Bob");
    const follow = await store.createFollow(ALICE, { name: "An anime", category: "oeuvre", kind: null, progress: null });
    const ep = await store.addItem(ALICE, { followId: follow.id, source: "anilist", externalId: "ep1", title: "Episode 1", priority: "now" });
    await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: "a1", title: "An article", priority: "later" });
    now = at("2026-12-07T10:00:00Z"); // Monday: last week is over
    await store.addItem(ALICE, { followId: follow.id, source: "anilist", externalId: "ep2", title: "Episode 2", priority: "now" });
    const app = createApp({ store, auth: async (c) => c.req.header("x-test-user") ?? null });
    const call = (method: string, path: string, user: string | null = ALICE, body?: unknown) =>
      app.request(path, {
        method,
        headers: { ...(user ? { "x-test-user": user } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    return { store, call, ep: ep!, setNow: (iso: string) => (now = at(iso)) };
  }

  it("builds last week's digest on its first read, then serves it as stored", async () => {
    const { store, ep } = await setup();
    const first = await store.digestFor(ALICE);
    expect(first.frequency).toBe("weekly");
    expect(first.nextAt).toBe("2026-12-13T23:00:00.000Z");
    expect(first.digest).toMatchObject({ periodStart: "2026-11-29T23:00:00.000Z", counts: { now: 1, week: 0, later: 1 } });
    expect(first.digest!.itemIds[0]).toBe(ep.id);
    await store.setSeen(ALICE, ep.id, true);
    const again = await store.digestFor(ALICE);
    expect(again.digest).toEqual(first.digest);
    expect(await store.listDigests(ALICE)).toHaveLength(1);
  });

  it("follows the user's frequency: daily is yesterday's, off is none", async () => {
    const { store } = await setup();
    await store.updateSettings(ALICE, { digestFrequency: "daily" });
    const daily = await store.digestFor(ALICE);
    expect(daily.digest).toMatchObject({ periodStart: "2026-12-05T23:00:00.000Z", itemIds: [] });
    await store.updateSettings(ALICE, { digestFrequency: "off" });
    expect(await store.digestFor(ALICE)).toEqual({ frequency: "off", digest: null, nextAt: null });
  });

  it("rebuilds a digest of another frequency that started the same day", async () => {
    const { store, setNow } = await setup();
    setNow("2026-12-01T10:00:00Z"); // Tuesday: daily covers Monday 2026-11-30, the same start as the weekly week
    await store.updateSettings(ALICE, { digestFrequency: "daily" });
    const daily = (await store.digestFor(ALICE)).digest!;
    expect(daily.periodStart).toBe("2026-11-29T23:00:00.000Z");
    setNow("2026-12-07T10:00:00Z");
    await store.updateSettings(ALICE, { digestFrequency: "weekly" });
    const weekly = (await store.digestFor(ALICE)).digest!;
    expect(weekly).toMatchObject({ periodStart: daily.periodStart, periodEnd: "2026-12-06T23:00:00.000Z" });
    expect(weekly.itemIds).toHaveLength(2);
    expect(await store.listDigests(ALICE)).toHaveLength(1);
  });

  it("answers GET /api/digest for the signed-in user only, and takes the frequency as a setting", async () => {
    const { call } = await setup();
    expect((await call("GET", "/api/digest", null)).status).toBe(401);
    const mine = (await (await call("GET", "/api/digest")).json()) as { digest: { itemIds: string[] } };
    expect(mine.digest.itemIds).toHaveLength(2);
    const bobs = (await (await call("GET", "/api/digest", BOB)).json()) as { digest: { itemIds: string[] } };
    expect(bobs.digest.itemIds).toEqual([]);
    const set = await call("PATCH", "/api/settings", ALICE, { digestFrequency: "daily" });
    expect(((await set.json()) as { digestFrequency: string }).digestFrequency).toBe("daily");
    const refused = await call("PATCH", "/api/settings", ALICE, { digestFrequency: "monthly" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { field: string }).field).toBe("digestFrequency");
  });

  it("reads a frequency it does not know as weekly", async () => {
    const db = memoryDb();
    const store = new Store(sqliteDb(db), () => at("2026-12-07T10:00:00Z"));
    await store.ensureUser(ALICE, "Alice");
    db.prepare("INSERT INTO settings (user_id, digest_frequency) VALUES (?, ?)").run(ALICE, "fortnightly");
    expect((await store.getSettings(ALICE)).digestFrequency).toBe("weekly");
  });
});
