// The watchlist (wi-radar-watchlist, SPEC §4.2, ADR « Radar's watchlist »): a follow « À voir » not started yet, its
// items out of the feed and the digest until it is started, and the reward's suggestion after an earned session.
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { parseFollowPatch, parseNewFollow } from "../src/core/model.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { digestView, followLine, following, rewardEarned, rewardPick, watchlist } from "../web/logic.js";
import { ALICE, memoryDb, memoryStore, testApp } from "./helpers.ts";

const anime = { name: "An anime", category: "oeuvre" as const, kind: "Anime", progress: null };

describe("a follow's status", () => {
  it("is active by default, « À voir » when asked, and refused otherwise", () => {
    expect(parseNewFollow({ name: "x", category: "oeuvre" }).status).toBe("active");
    expect(parseNewFollow({ name: "x", category: "oeuvre", status: "watchlist" }).status).toBe("watchlist");
    expect(() => parseNewFollow({ name: "x", category: "oeuvre", status: "later" })).toThrow(/status must be one of active, watchlist/);
    expect(parseFollowPatch({ status: "active" })).toEqual({ status: "active" });
    expect(() => parseFollowPatch({ status: null })).toThrow(/status/);
  });

  it("is stored, and a follow from before migration 0006 is active", async () => {
    const s = await memoryStore();
    expect((await s.createFollow(ALICE, anime)).status).toBe("active");
    const later = await s.createFollow(ALICE, { ...anime, status: "watchlist" });
    expect(later.status).toBe("watchlist");
    expect((await s.updateFollow(ALICE, later.id, { status: "active" }))!.status).toBe("active");
  });
});

describe("the items of a follow « À voir »", () => {
  it("stay out of the feed and the digest until it is started", async () => {
    const s = await memoryStore();
    const later = await s.createFollow(ALICE, { ...anime, status: "watchlist" });
    const now = await s.createFollow(ALICE, { ...anime, name: "Another" });
    await s.addItem(ALICE, { followId: later.id, source: "anilist", externalId: "anilist:1:ep1", title: "Episode 1", priority: "now" });
    await s.addItem(ALICE, { followId: now.id, source: "anilist", externalId: "anilist:2:ep5", title: "Episode 5", priority: "now" });
    expect((await s.listItems(ALICE)).map((i) => i.title)).toEqual(["Episode 5"]);
    expect((await s.listItems(ALICE, "oeuvre")).map((i) => i.title)).toEqual(["Episode 5"]);
    expect(await s.listItems(ALICE, undefined, { watchlist: true })).toHaveLength(2);
    await s.updateFollow(ALICE, later.id, { status: "active" });
    expect(await s.listItems(ALICE)).toHaveLength(2);
  });

  it("go with the account's export", async () => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser("local", "Local");
    const app = createRadar({ db, auth: { mode: "local", userId: "local" } });
    const post = (body: unknown) => app.request("/api/follows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const f = (await (await post({ name: "Later", category: "oeuvre", status: "watchlist" })).json()) as { id: string; status: string };
    expect(f.status).toBe("watchlist");
    await new Store(db).addItem("local", { followId: f.id, source: "anilist", externalId: "anilist:1:ep1", title: "Episode 1", priority: "now" });
    expect(await (await app.request("/api/items")).json()).toEqual([]);
    const exp = (await (await app.request("/api/account/export")).json()) as { follows: { status: string }[]; items: unknown[] };
    expect(exp.follows[0]?.status).toBe("watchlist");
    expect(exp.items).toHaveLength(1);
  });
});

describe("the follows API", () => {
  it("adds a follow « À voir », starts it with PATCH, and refuses an unknown status", async () => {
    const { call } = await testApp();
    const r = await call("POST", "/api/follows", undefined, { name: "A game", category: "oeuvre", kind: "Jeu", status: "watchlist" });
    expect(r.status).toBe(201);
    const f = (await r.json()) as { id: string; status: string };
    expect(f.status).toBe("watchlist");
    expect(await (await call("PATCH", `/api/follows/${f.id}`, undefined, { status: "active" })).json()).toMatchObject({ status: "active" });
    const bad = await call("PATCH", `/api/follows/${f.id}`, undefined, { status: "done" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "status" });
  });
});

describe("the page's watchlist and reward", () => {
  const f = (id: string, createdAt: string, status = "watchlist", extra = {}) => ({ id, name: id, category: "oeuvre", kind: null, progress: null, link: null, status, createdAt, ...extra });
  const follows = [f("b", "2026-12-03"), f("live", "2026-12-01", "active"), f("a", "2026-12-02"), f("c", "2026-12-04")];
  const on = { available: true, connected: true, why: "" };

  it("lists « À voir » oldest first, apart from what is followed", () => {
    expect(watchlist(follows).map((x: { id: string }) => x.id)).toEqual(["a", "b", "c"]);
    expect(following(follows).map((x: { id: string }) => x.id)).toEqual(["live"]);
    expect(followLine(f("g", "t", "watchlist", { kind: "Jeu", progress: { done: 1, total: 5, unit: "épisodes" } })).text).toBe("À voir · Jeu");
    expect(digestView([], follows).sub).toMatch(/^Suivi de 1 élément ·/);
  });

  it("suggests the oldest, « Autre » the next, back to the oldest after the last", () => {
    expect(rewardPick(follows, null).id).toBe("a");
    expect(rewardPick(follows, "b").id).toBe("b");
    expect(rewardPick(follows, "b", true).id).toBe("c");
    expect(rewardPick(follows, "c", true).id).toBe("a");
    expect(rewardPick(follows, "live").id).toBe("a"); // started since: the oldest again
    expect(rewardPick([f("live", "t", "active")], null)).toBeNull();
  });

  it("is earned by a completed App Focus session or the page's Pomodoro run to its end, never by « Débloquer »", () => {
    const bridge = { reward: true, focusBridge: true };
    expect(rewardEarned(bridge, { bridge: on, unlocked: true }, false)).toBe(true);
    expect(rewardEarned(bridge, { bridge: on, unlocked: false }, true)).toBe(false); // the bridge decides, not the page
    expect(rewardEarned({ reward: true, focusBridge: false }, null, true)).toBe(true);
    expect(rewardEarned({ reward: true, focusBridge: false }, null, false)).toBe(false); // « Débloquer »
    expect(rewardEarned({ reward: false, focusBridge: true }, { bridge: on, unlocked: true }, true)).toBe(false);
  });
});
