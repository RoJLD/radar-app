import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { parseReport } from "../src/api/ingest-api.ts";
import { createRadar } from "../src/api/radar.ts";
import { checkSource, runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { peertube } from "../src/sources/peertube.ts";
import { minutesOf, videoIdOf, youtube } from "../src/sources/youtube.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { isVideo, videosView } from "../web/videos.js";
// @ts-expect-error the page's modules are plain JavaScript
import { itemLine, lasts } from "../web/logic.js";

const NOW = new Date("2026-12-26T10:00:00Z");
const CHANNEL = "https://tube.example/c/jardins";
const UUID = "0b1e7a52-0000-4000-8000-000000000001";
const VIDEOS = { total: 2, data: [{ uuid: UUID, shortUUID: "2aBcDeFgHiJkLmNoPqRsTu", url: `https://tube.example/videos/watch/${UUID}`, name: "Tailler un rosier", duration: 754, publishedAt: "2026-12-20T08:00:00.000Z", channel: { displayName: "Jardins" } }, { uuid: "x", name: "" }] };

const answering = (body: unknown, status = 200) => {
  const calls: string[] = [];
  const fetch = (async (u: string) => (calls.push(String(u)), new Response(typeof body === "string" ? body : JSON.stringify(body), { status }))) as typeof globalThis.fetch;
  return { fetch, calls };
};

describe("a PeerTube channel", () => {
  const ctx = (fetch: typeof globalThis.fetch, ref = CHANNEL) => ({ ref, settings: {}, cursor: null, fetch, now: NOW });

  it("is followed by its page's address, on any instance", () => {
    expect(peertube.normalise(`${CHANNEL}/videos?s=1`, {}).ref).toBe(CHANNEL);
    expect(peertube.normalise("https://tube.example/video-channels/jardins@autre.example/videos", {}).ref).toBe("https://tube.example/c/jardins@autre.example");
    expect(peertube.normalise("https://tube.example/a/alice", {}).ref).toBe("https://tube.example/a/alice");
    for (const bad of ["https://tube.example/", "https://tube.example/w/abc", "jardins"]) expect(() => peertube.normalise(bad, {})).toThrow(InputError);
  });

  it("gives its videos by the instance's API, with their length", async () => {
    const { fetch, calls } = answering(VIDEOS);
    expect(await peertube.fetch(ctx(fetch))).toEqual({
      name: "Jardins",
      entries: [{ externalId: `peertube:${UUID}`, kind: "video", title: "Tailler un rosier", detail: "Jardins", url: `https://tube.example/videos/watch/${UUID}`, publishedAt: "2026-12-20T08:00:00.000Z", minutes: 13 }],
    });
    expect(calls).toEqual(["https://tube.example/api/v1/video-channels/jardins/videos?sort=-publishedAt&count=25"]);
    await peertube.fetch(ctx(fetch, "https://tube.example/a/alice"));
    expect(calls[1]).toContain("/api/v1/accounts/alice/videos");
  });

  it("says clearly what failed", async () => {
    await expect(peertube.fetch(ctx(answering("", 404).fetch))).rejects.toThrow(/no such channel/);
    await expect(peertube.fetch(ctx(answering("<html>").fetch))).rejects.toThrow(/did not answer as a PeerTube instance/);
    await expect(peertube.fetch(ctx(answering({}).fetch))).rejects.toThrow(/did not answer as a PeerTube instance/);
  });

  it("keeps the length through a report and in the feed", async () => {
    const { fetch } = answering(VIDEOS);
    const r = await checkSource({ id: "s", source: "peertube", ref: CHANNEL, settings: {}, cursor: null }, { adapters: { peertube }, fetch, now: () => NOW });
    expect(parseReport(JSON.parse(JSON.stringify(r))).entries[0]!.minutes).toBe(13);
    expect(() => parseReport({ ...r, entries: [{ ...r.entries[0], minutes: 0 }] })).toThrow(InputError);
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    const sources = new SourceStore(db);
    const f = await store.createFollow(ALICE, { name: "Jardins", category: "personne", kind: null, progress: null });
    await sources.add(ALICE, f.id, { source: "peertube", ref: CHANNEL, settings: {} });
    await runIngest({ sink: sources.sink(), adapters: { peertube }, fetch });
    expect((await store.listItems(ALICE))[0]).toMatchObject({ title: "Tailler un rosier", minutes: 13, seen: true });
  });
});

describe("a YouTube video", () => {
  it("has its length read, and its id found in its address", () => {
    expect(["PT45S", "PT12M31S", "PT2H", "P1DT1M", "P0D", "x", undefined].map(minutesOf)).toEqual([1, 13, 120, 1441, null, null, null]);
    expect(["https://youtu.be/vid00000002?t=3", "https://m.youtube.com/watch?v=vid00000002", "https://www.youtube.com/shorts/vid00000002"].map(videoIdOf)).toEqual(Array(3).fill("vid00000002"));
    expect(["https://www.youtube.com/@a", "https://notyoutube.com/watch?v=vid00000002"].map(videoIdOf)).toEqual([null, null]);
  });

  it("loses nothing when its length is refused", async () => {
    const answers = [JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures/youtube/playlistItems.json"), "utf8")), null];
    const fetch = (async () => {
      const a = answers.shift();
      return a ? Response.json(a) : Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 });
    }) as typeof globalThis.fetch;
    const r = await youtube("k").fetch({ ref: "https://www.youtube.com/@x", settings: {}, cursor: JSON.stringify({ uploads: "UU1" }), fetch, now: NOW });
    expect(r.entries.map((e) => e.minutes)).toEqual([null, null]);
  });
});

describe("a video kept by its link", () => {
  const keep = async (url: string, body: unknown, status = 200) => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const { fetch, calls } = answering(body, status);
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, fetch, adapters: adaptersFor({ RADAR_YOUTUBE_KEY: "k" }) });
    const r = await app.request("/api/links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    return { item: ((await r.json()) as { item: unknown }).item, calls };
  };

  it("takes its title and its length from its site's API", async () => {
    const yt = await keep("https://youtu.be/vid00000002", { items: [{ id: "vid00000002", snippet: { title: "La fusée", channelTitle: "Petites" }, contentDetails: { duration: "PT8M" } }] });
    expect(yt.item).toMatchObject({ title: "La fusée", detail: "Petites", minutes: 8, seen: false });
    expect(yt.calls).toHaveLength(1);
    const pt = await keep(`https://tube.example/w/2aBcDeFgHiJkLmNoPqRsTu`, VIDEOS.data[0]);
    expect(pt.item).toMatchObject({ title: "Tailler un rosier", minutes: 13 });
  });

  it("is still kept when the API refuses", async () => {
    expect((await keep("https://youtu.be/vid00000002", { error: {} }, 500)).item).toMatchObject({ title: "youtu.be/vid00000002", minutes: null });
  });
});

describe("« Vidéos à voir »", () => {
  const item = (id: string, more: object) => ({ id, followId: "f", source: "youtube", url: null, seen: false, savedAt: null, minutes: null, publishedAt: `2026-12-0${id}T00:00:00Z`, ...more });
  const items = [item("1", { minutes: 8 }), item("2", { minutes: 40 }), item("3", {}), item("4", { minutes: 5, seen: true }), item("5", { source: "rss" }), item("6", { source: "link", url: "https://vimeo.com/1", savedAt: "2026-12-01" }), item("7", { minutes: 3, followId: "gone" })];
  const ids = (max?: number) => videosView(items, [{ id: "f" }], max).list.map((i: { id: string }) => i.id);

  it("shows the unseen ones, those kept first, then those that fit the time", () => {
    expect(ids()).toEqual(["6", "3", "2", "1"]);
    expect(ids(10)).toEqual(["1"]);
    expect(videosView(items, [{ id: "f" }], 10)).toMatchObject({ total: 4, unknown: 2 });
    expect(isVideo({ source: "link", url: "https://journal.example/a" })).toBe(false);
  });

  it("says how long one lasts", () => {
    expect([lasts(8), lasts(65)]).toEqual(["8 min", "1 h 05"]);
    expect(itemLine({ detail: "Jardins", minutes: 13 }, {})).toBe("Jardins · 13 min");
  });
});
