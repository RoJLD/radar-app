// The source adapters beyond RSS (wi-radar-sources), on fixtures: no live network in the tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { InputError } from "../src/core/model.ts";
import { ANILIST_API, UPCOMING_PER_CHECK, anilist, anilistId, upcomingOf } from "../src/sources/anilist.ts";
import { MANGAUPDATES_API, RELEASES_PER_CHECK, mangaupdates, mangaupdatesId } from "../src/sources/mangaupdates.ts";
import { ROBOTS_TOKEN, mayFetch, robotsAllows } from "../src/sources/robots.ts";
import { MAX_PAGE_BYTES, ROBOTS_EVERY_MS, checkMatch, mentioning, showsOf, venue } from "../src/sources/venue.ts";
import { YOUTUBE_API, youtube, youtubeRef } from "../src/sources/youtube.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
const fixture = (path: string) => readFileSync(join(FIXTURES, path), "utf8");

interface Call {
  url: string;
  init: RequestInit;
}

/** A fetch that answers from a list and records what it was asked. */
function fakeFetch(...answers: (() => Response)[]) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected fetch of ${url}`);
    return next();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const json = (body: string, status = 200) => () => new Response(body, { status, headers: { "content-type": "application/json" } });

describe("the AniList adapter", () => {
  const NOW = new Date("2026-12-07T12:00:00Z");

  it("takes an id or an anilist.co address, and refuses the rest", () => {
    expect(anilistId(" 424242 ")).toBe(424242);
    expect(anilistId("https://anilist.co/anime/424242/Suisei-no-Niwa/")).toBe(424242);
    expect(anilist.normalise("https://anilist.co/anime/424242", {})).toEqual({ ref: "https://anilist.co/anime/424242", settings: {} });
    for (const bad of ["https://anilist.co/manga/1", "https://evil.example/anime/1", "Suisei no Niwa", ""]) {
      expect(() => anilist.normalise(bad, {})).toThrow(InputError);
    }
  });

  it("gives each aired episode, its id stable, and remembers when the next one airs", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("anilist/media.json")));
    const r = await anilist.fetch({ ref: "https://anilist.co/anime/424242", settings: {}, cursor: null, fetch, now: NOW });
    expect(r.entries.map((e) => e.externalId)).toEqual(["anilist:424242:ep3", "anilist:424242:ep2", "anilist:424242:ep1"]);
    expect(r.entries[0]).toMatchObject({
      kind: "episode",
      title: "The Comet Garden · épisode 3",
      detail: "Épisode 3 sur 12",
      url: "https://anilist.co/anime/424242",
      publishedAt: "2026-12-06T11:00:00.000Z",
    });
    expect(JSON.parse(r.cursor!)).toEqual({ v: 2, nextAiringAt: "2026-12-13T11:00:00.000Z" });
    expect(calls[0]!.url).toBe(ANILIST_API);
    expect(calls[0]!.init.method).toBe("POST");
    expect(new Headers(calls[0]!.init.headers).get("user-agent")).toMatch(/^Radar\//);
    expect(JSON.parse(String(calls[0]!.init.body)).variables).toEqual({ id: 424242, n: 25, m: UPCOMING_PER_CHECK });
  });

  it("gives the episodes to come with their air time, soonest first (SPEC §5.6)", async () => {
    const { fetch } = fakeFetch(json(fixture("anilist/media.json")));
    const r = await anilist.fetch({ ref: "424242", settings: {}, cursor: null, fetch, now: NOW });
    expect(UPCOMING_PER_CHECK).toBe(4);
    expect(r.upcoming).toEqual([4, 5, 6, 7].map((n, i) => ({
      externalId: `anilist:424242:ep${n}`,
      kind: "episode",
      title: `The Comet Garden · épisode ${n}`,
      detail: `Épisode ${n} sur 12`,
      url: "https://anilist.co/anime/424242",
      at: new Date(Date.parse("2026-12-13T11:00:00Z") + i * 7 * 86_400_000).toISOString(),
    })));
  });

  it("keeps only what is still to come, once each, and falls back on the next episode without a schedule", () => {
    const data = JSON.parse(fixture("anilist/media.json"));
    data.data.Media.airingSchedule.nodes = [{ episode: 6, airingAt: 1798369200 }, null, { episode: 4, airingAt: 1797159600 }, { episode: 4, airingAt: 1797159600 }, { episode: 3, airingAt: 1796554800 }];
    expect(upcomingOf(data.data, NOW).map((u) => u.externalId)).toEqual(["anilist:424242:ep4", "anilist:424242:ep6"]);
    expect(upcomingOf(data.data, new Date("2026-12-20T12:00:00Z")).map((u) => u.externalId)).toEqual(["anilist:424242:ep6"]);
    delete data.data.Media.airingSchedule;
    expect(upcomingOf(data.data, NOW).map((u) => u.at)).toEqual(["2026-12-13T11:00:00.000Z"]);
    data.data.Media.nextAiringEpisode = null;
    expect(upcomingOf(data.data, NOW)).toEqual([]);
  });

  it("asks once on a cursor written before the episodes to come were read", async () => {
    const old = JSON.stringify({ nextAiringAt: "2026-12-13T11:00:00.000Z" });
    const { fetch, calls } = fakeFetch(json(fixture("anilist/media.json")));
    const r = await anilist.fetch({ ref: "424242", settings: {}, cursor: old, fetch, now: NOW });
    expect(calls).toHaveLength(1);
    expect(r.upcoming).toHaveLength(4);
    expect(JSON.parse(r.cursor!)).toMatchObject({ v: 2 });
  });

  it("asks nothing before the next episode airs, then asks again", async () => {
    const cursor = JSON.stringify({ v: 2, nextAiringAt: "2026-12-13T11:00:00.000Z" });
    const quiet = fakeFetch();
    expect(await anilist.fetch({ ref: "424242", settings: {}, cursor, fetch: quiet.fetch, now: NOW })).toEqual({ entries: [], cursor });
    expect(quiet.calls).toHaveLength(0);
    const after = fakeFetch(json(fixture("anilist/media.json")));
    const r = await anilist.fetch({ ref: "424242", settings: {}, cursor, fetch: after.fetch, now: new Date("2026-12-13T11:05:00Z") });
    expect(after.calls).toHaveLength(1);
    expect(r.entries).toHaveLength(3);
  });

  it("keeps no cursor once nothing more is scheduled", async () => {
    const done = JSON.parse(fixture("anilist/media.json"));
    done.data.Media.nextAiringEpisode = null;
    done.data.Media.airingSchedule.nodes = [];
    const { fetch } = fakeFetch(json(JSON.stringify(done)));
    const r = await anilist.fetch({ ref: "424242", settings: {}, cursor: null, fetch, now: NOW });
    expect(r.cursor).toBeNull();
    expect(r.upcoming).toEqual([]);
  });

  it("fails clearly on an unknown anime, the rate limit, a server error", async () => {
    const ctx = { ref: "424242", settings: {}, cursor: null, now: NOW };
    const notFound = json('{"errors":[{"message":"Not Found.","status":404}],"data":{"Media":null}}', 404);
    await expect(anilist.fetch({ ...ctx, fetch: fakeFetch(notFound).fetch })).rejects.toThrow(/no such anime/);
    await expect(anilist.fetch({ ...ctx, fetch: fakeFetch(json("{}", 429)).fetch })).rejects.toThrow(/rate limit/);
    await expect(anilist.fetch({ ...ctx, fetch: fakeFetch(() => new Response("oops", { status: 500 })).fetch })).rejects.toThrow(/HTTP 500/);
  });

  it("searches by name: each hit's reference is the anime's address", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("anilist/search.json")));
    const hits = await anilist.search!("comet garden", { fetch });
    expect(hits).toEqual([
      { ref: "https://anilist.co/anime/424242", title: "The Comet Garden", detail: "TV · 2026 · 12 épisodes", url: "https://anilist.co/anime/424242" },
      { ref: "https://anilist.co/anime/424243", title: "Suisei no Niwa Gekijouban", detail: "MOVIE · 2027", url: "https://anilist.co/anime/424243" },
    ]);
    expect(JSON.parse(String(calls[0]!.init.body)).variables).toEqual({ q: "comet garden" });
  });

  it("offers the anime's streaming pages: French first, each once, none disabled, only http(s)", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("anilist/links.json")));
    expect(await anilist.links!("https://anilist.co/anime/424242", { fetch })).toEqual([
      { url: "https://animationdigitalnetwork.com/video/1234-the-comet-garden", site: "ADN", language: "French" },
      { url: "https://www.crunchyroll.com/series/GEXAMPLE/the-comet-garden", site: "Crunchyroll", language: null },
      { url: "https://www.netflix.com/title/80000000", site: "Netflix", language: "Japanese" },
    ]);
    expect(JSON.parse(String(calls[0]!.init.body)).variables).toEqual({ id: 424242 });
    expect(calls[0]!.url).toBe(ANILIST_API);
    const none = fakeFetch(json(JSON.stringify({ data: { Media: { id: 1, externalLinks: null } } })));
    expect(await anilist.links!("1", { fetch: none.fetch })).toEqual([]);
    await expect(anilist.links!("1", { fetch: fakeFetch(json(JSON.stringify({ data: { Media: null } }))).fetch })).rejects.toThrow(/no such anime/);
  });
});

describe("the links route", () => {
  async function radar(fetch: typeof globalThis.fetch) {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, sources: new SourceStore(db), fetch });
    const follow = await store.createFollow(ALICE, { name: "The Comet Garden", category: "oeuvre", kind: "Anime", progress: null });
    const add = (body: unknown) => app.request(`/api/follows/${follow.id}/sources`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { app, follow, add };
  }

  it("says which kinds offer links", async () => {
    const { app } = await radar(fakeFetch().fetch);
    const kinds = (await (await app.request("/api/source-kinds")).json()) as { id: string; links: boolean }[];
    expect(kinds.find((k) => k.id === "anilist")!.links).toBe(true);
    expect(kinds.find((k) => k.id === "rss")!.links).toBe(false);
  });

  it("answers the follow's sources' offers, none for a source without links, 404 for another follow", async () => {
    const { app, follow, add } = await radar(fakeFetch(json(fixture("anilist/links.json"))).fetch);
    expect(await (await app.request(`/api/follows/${follow.id}/links`)).json()).toEqual([]); // no source yet: nothing asked
    await add({ source: "rss", ref: "https://news.example/feed.xml" });
    await add({ source: "anilist", ref: "424242" });
    const offers = (await (await app.request(`/api/follows/${follow.id}/links`)).json()) as { site: string; source: string }[];
    expect(offers.map((o) => o.site)).toEqual(["ADN", "Crunchyroll", "Netflix"]);
    expect(offers[0]!.source).toBe("anilist");
    expect((await app.request("/api/follows/nope/links")).status).toBe(404);
  });

  it("says when the source fails", async () => {
    const { app, follow, add } = await radar(fakeFetch(json("{}", 429), () => { throw new TypeError("network down"); }).fetch);
    await add({ source: "anilist", ref: "424242" });
    const limited = await app.request(`/api/follows/${follow.id}/links`);
    expect(limited.status).toBe(502);
    expect(await limited.json()).toEqual({ error: expect.stringMatching(/rate limit/) });
    expect(await (await app.request(`/api/follows/${follow.id}/links`)).json()).toEqual({ error: "the source did not answer" });
  });
});

describe("the MangaUpdates adapter", () => {
  const NOW = new Date("2026-12-07T12:00:00Z");
  const REF = "https://www.mangaupdates.com/series/21i3v9";

  it("takes a series address or id, and refuses the rest", () => {
    expect(mangaupdatesId("https://www.mangaupdates.com/series/21i3v9/the-lantern-keepers")).toBe(123456789);
    expect(mangaupdatesId(" 123456789 ")).toBe(123456789);
    expect(mangaupdates.normalise("https://mangaupdates.com/series/21I3V9", {})).toEqual({ ref: REF, settings: {} });
    for (const bad of ["https://www.mangaupdates.com/group/abc", "https://evil.example/series/21i3v9", "The Lantern Keepers", ""]) {
      expect(() => mangaupdates.normalise(bad, {})).toThrow(InputError);
    }
  });

  it("reads the series once, then each chapter released, one entry per chapter whatever the groups", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("mangaupdates/series.json")), json(fixture("mangaupdates/releases.json")));
    const r = await mangaupdates.fetch({ ref: REF, settings: {}, cursor: null, fetch, now: NOW });
    expect(r.entries).toEqual([
      {
        externalId: "mangaupdates:123456789:ch42",
        kind: "chapter",
        title: "The Lantern Keepers · chapitre 42",
        detail: "Invented Official, Invented Fan Group",
        url: "https://www.mangaupdates.com/series/21i3v9/the-lantern-keepers",
        publishedAt: "2026-12-06T12:00:00.000Z",
      },
      expect.objectContaining({ externalId: "mangaupdates:123456789:ch41", detail: "Volume 5 · Invented Official", publishedAt: "2026-11-29T00:00:00.000Z" }),
      expect.objectContaining({ externalId: "mangaupdates:123456789:v4", title: "The Lantern Keepers · volume 4", detail: "" }),
    ]); // another series' release, answered by the search, is left out
    expect(calls.map((c) => c.url)).toEqual([`${MANGAUPDATES_API}/series/123456789`, `${MANGAUPDATES_API}/releases/search`]);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ search: "123456789", search_type: "series", orderby: "date", asc: "desc", perpage: RELEASES_PER_CHECK });
    expect(new Headers(calls[1]!.init.headers).get("user-agent")).toMatch(/^Radar\//);

    const next = fakeFetch(json(fixture("mangaupdates/releases.json")));
    const again = await mangaupdates.fetch({ ref: REF, settings: {}, cursor: r.cursor ?? null, fetch: next.fetch, now: NOW });
    expect(next.calls).toHaveLength(1); // the series is in the cursor
    expect(again.entries).toHaveLength(3);
  });

  it("says when MangaUpdates fails", async () => {
    const ctx = { ref: REF, settings: {}, cursor: null, now: NOW };
    await expect(mangaupdates.fetch({ ...ctx, fetch: fakeFetch(json("{}", 404)).fetch })).rejects.toThrow(/no such series/);
    await expect(mangaupdates.fetch({ ...ctx, fetch: fakeFetch(json("{}", 429)).fetch })).rejects.toThrow(/rate limit/);
    await expect(mangaupdates.fetch({ ...ctx, fetch: fakeFetch(() => new Response("oops", { status: 500 })).fetch })).rejects.toThrow(/HTTP 500/);
    await expect(mangaupdates.fetch({ ...ctx, fetch: fakeFetch(() => new Response("<html>", { status: 200 })).fetch })).rejects.toThrow(/not JSON/);
  });

  it("searches a manga by name", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("mangaupdates/search.json")));
    expect(await mangaupdates.search!("lantern keepers", { fetch })).toEqual([
      { ref: REF, title: "The Lantern Keepers", detail: "Manga · 2025", url: "https://www.mangaupdates.com/series/21i3v9/the-lantern-keepers" },
      { ref: "https://www.mangaupdates.com/series/21i3va", title: "The Lantern Keepers: Side Stories", detail: "Doujinshi", url: "https://www.mangaupdates.com/series/21i3va" },
    ]);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ search: "lantern keepers", perpage: 10 });
  });
});

describe("the search route", () => {
  async function radar(fetch: typeof globalThis.fetch) {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    return createRadar({ db, auth: { mode: "local", userId: ALICE }, sources: new SourceStore(db), fetch });
  }

  it("lists AniList among the kinds, with its search", async () => {
    const app = await radar(fakeFetch().fetch);
    const kinds = (await (await app.request("/api/source-kinds")).json()) as { id: string; search: boolean; families: string[] }[];
    expect(kinds.find((k) => k.id === "anilist")).toMatchObject({ search: true, families: ["oeuvre"] });
    expect(kinds.at(-1)!.id).toBe("rss"); // the generic feed is offered last
  });

  it("answers the hits, refuses a short query or a source without search, and says when AniList fails", async () => {
    const app = await radar(fakeFetch(json(fixture("anilist/search.json")), json("{}", 429), () => { throw new TypeError("network down"); }).fetch);
    const ok = await app.request("/api/sources/anilist/search?q=comet");
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as unknown[]).length).toBe(2);
    expect((await app.request("/api/sources/anilist/search?q=c")).status).toBe(400);
    expect((await app.request("/api/sources/rss/search?q=comet")).status).toBe(404);
    const limited = await app.request("/api/sources/anilist/search?q=comet");
    expect(limited.status).toBe(502);
    expect(await limited.json()).toEqual({ error: expect.stringMatching(/rate limit/) });
    expect(await (await app.request("/api/sources/anilist/search?q=comet")).json()).toEqual({ error: "the source did not answer" });
  });
});

describe("robots.txt", () => {
  const txt = [
    "User-agent: *",
    "Disallow: /private/",
    "Allow: /private/programme$",
    "Disallow: /*.pdf$",
    "",
    "User-agent: OtherBot",
    "Disallow: /",
  ].join("\n");

  it("applies the « * » group, the longest rule winning, with « * » and « $ »", () => {
    expect(ROBOTS_TOKEN).toBe("radar");
    expect(robotsAllows(txt, "radar", "/programme")).toBe(true);
    expect(robotsAllows(txt, "radar", "/private/x")).toBe(false);
    expect(robotsAllows(txt, "radar", "/private/programme")).toBe(true);
    expect(robotsAllows(txt, "radar", "/private/programme?page=2")).toBe(false);
    expect(robotsAllows(txt, "radar", "/files/a.pdf")).toBe(false);
    expect(robotsAllows("", "radar", "/anything")).toBe(true);
  });

  it("prefers the group naming Radar, its user-agent lines grouped, an Allow winning a tie", () => {
    const named = "User-agent: *\nDisallow: /\n\nUser-agent: googlebot\nUser-agent: Radar\nAllow: /programme\nDisallow: /programme\nDisallow: /admin";
    expect(robotsAllows(named, "radar", "/programme")).toBe(true);
    expect(robotsAllows(named, "radar", "/admin")).toBe(false);
    expect(robotsAllows(named, "radar", "/elsewhere")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /\n", "radar", "/programme")).toBe(false);
  });

  it("reads the site's file: absent is allowed, unreachable refuses to go on", async () => {
    const page = "https://venue.example.org/private/x";
    expect(await mayFetch(page, fakeFetch(() => new Response(txt)).fetch)).toBe(false);
    expect(await mayFetch("https://venue.example.org/programme", fakeFetch(() => new Response(txt)).fetch)).toBe(true);
    expect(await mayFetch(page, fakeFetch(() => new Response("", { status: 404 })).fetch)).toBe(true);
    await expect(mayFetch(page, fakeFetch(() => new Response("", { status: 503 })).fetch)).rejects.toThrow(/HTTP 503: the page is not fetched/);
    await expect(mayFetch(page, fakeFetch(() => { throw new TypeError("network down"); }).fetch)).rejects.toThrow(/did not answer/);
    const asked = fakeFetch(() => new Response(""));
    await mayFetch(page, asked.fetch);
    expect(asked.calls[0]!.url).toBe("https://venue.example.org/robots.txt");
  });
});

describe("the venue adapter", () => {
  const PAGE = "https://venue.example.org/programme";
  const NOW = new Date("2026-12-07T12:00:00Z");
  const html = () => new Response(fixture("venue/programme.html"), { headers: { etag: '"p1"' } });
  const robots = () => new Response("User-agent: *\nDisallow: /admin\n");

  it("needs an address and a valid selector", () => {
    expect(venue.normalise(" https://venue.example.org/programme ", { selector: " article.show " })).toEqual({ ref: PAGE, settings: { selector: "article.show" } });
    expect(() => venue.normalise(PAGE, {})).toThrow(InputError);
    expect(() => venue.normalise(PAGE, { selector: "article[" })).toThrow(/not a valid CSS selector/);
    expect(() => venue.normalise("venue.example.org", { selector: "a" })).toThrow(InputError);
  });

  it("makes one entry per show: its text, its link made absolute, the same show once, the empty ones left out", async () => {
    const e = await showsOf(fixture("venue/programme.html"), "article.show", PAGE);
    expect(e.map((x) => x.title)).toEqual([
      "La Lune en poche · Du 9 au 21 janvier 2027 · Seule en scène & chansons",
      "Le Grand Bazar · 3 février 2027",
      "Soirée surprise · 14 février 2027",
      "Nuit blanche · 9 – 19 mars 2027 · Une troupe inventée",
    ]);
    expect(e.map((x) => x.url)).toEqual([
      "https://venue.example.org/spectacles/la-lune-en-poche",
      "https://billets.example.org/le-grand-bazar",
      null,
      "https://venue.example.org/spectacles/nuit-blanche",
    ]);
    for (const x of e) {
      expect(x.kind).toBe("programme");
      expect(x.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(x.externalId).toBe(`venue:${x.contentHash!.slice(0, 32)}`);
    }
  });

  it("gives the same ids when the page is rendered again, another id when a show changes", async () => {
    const page = fixture("venue/programme.html");
    const again = page.replace(/\n {2}/g, "\n      ").replace("<main>", '<main data-build="2">');
    const a = await showsOf(page, "article.show", PAGE);
    expect((await showsOf(again, "article.show", PAGE)).map((x) => x.externalId)).toEqual(a.map((x) => x.externalId));
    const moved = await showsOf(page.replace("3 février 2027", "4 février 2027"), "article.show", PAGE);
    expect(moved[1]!.externalId).not.toBe(a[1]!.externalId);
    expect(moved[0]!.externalId).toBe(a[0]!.externalId);
  });

  it("fails when the selector matches nothing, so a changed page is seen", async () => {
    await expect(showsOf(fixture("venue/programme.html"), ".event", PAGE)).rejects.toThrow(/matches nothing/);
  });

  it("keeps only the shows that cite a followed company or play, whatever the case, the accents, the punctuation", async () => {
    const all = await showsOf(fixture("venue/programme.html"), "article.show", PAGE);
    expect(mentioning(all, "")).toEqual(all);
    expect(mentioning(all, "une troupe inventee").map((x) => x.title)).toEqual(["Nuit blanche · 9 – 19 mars 2027 · Une troupe inventée"]);
    expect(mentioning(all, "LA LUNE-EN-POCHE, Le grand bazar").map((x) => x.title)).toEqual([
      "La Lune en poche · Du 9 au 21 janvier 2027 · Seule en scène & chansons",
      "Le Grand Bazar · 3 février 2027",
    ]);
    // Whole words: « baz » is not « Bazar ».
    expect(mentioning(all, "baz")).toEqual([]);
    expect(mentioning(all, "Compagnie absente")).toEqual([]);
    // The ids do not depend on the names: a show kept is the same entry with or without them.
    expect(mentioning(all, "nuit blanche")[0]!.externalId).toBe(all[3]!.externalId);
  });

  it("checks the names: optional, trimmed, each at least 3 letters, a bounded length", () => {
    expect(venue.normalise(PAGE, { selector: "article.show", match: "  La  Lune en poche ,Nuit blanche,, " })).toEqual({
      ref: PAGE,
      settings: { selector: "article.show", match: "La Lune en poche, Nuit blanche" },
    });
    expect(venue.normalise(PAGE, { selector: "article.show", match: "" }).settings).toEqual({ selector: "article.show" });
    expect(checkMatch(undefined)).toBe("");
    expect(() => checkMatch("ab")).toThrow(InputError);
    expect(() => checkMatch("Nuit blanche, à")).toThrow(/at least 3 letters/);
    expect(() => checkMatch(7)).toThrow(InputError);
    expect(() => checkMatch("x".repeat(201))).toThrow(InputError);
    expect(venue.families).toContain("oeuvre");
  });

  it("gives no entry, and no failure, when the page lists shows but none of the followed names", async () => {
    const ask = (settings: Record<string, unknown>) => venue.fetch({ ref: PAGE, settings, cursor: null, fetch: fakeFetch(robots, html).fetch, now: NOW });
    expect((await ask({ selector: "article.show", match: "Compagnie absente" })).entries).toEqual([]);
    expect((await ask({ selector: "article.show", match: "Une troupe inventée" })).entries.map((x) => x.url)).toEqual(["https://venue.example.org/spectacles/nuit-blanche"]);
    await expect(ask({ selector: ".event", match: "Une troupe inventée" })).rejects.toThrow(/matches nothing/);
  });

  it("reads robots.txt first, then the page once, and keeps both in the cursor", async () => {
    const { fetch, calls } = fakeFetch(robots, html);
    const r = await venue.fetch({ ref: PAGE, settings: { selector: "article.show" }, cursor: null, fetch, now: NOW });
    expect(calls.map((c) => c.url)).toEqual(["https://venue.example.org/robots.txt", PAGE]);
    expect(new Headers(calls[1]!.init.headers).get("user-agent")).toMatch(/^Radar\//);
    expect(r.entries).toHaveLength(4);
    expect(JSON.parse(r.cursor!)).toEqual({ robotsAt: NOW.toISOString(), etag: '"p1"' });
  });

  it("asks robots.txt once a day, the page conditionally, nothing new on a 304", async () => {
    const cursor = JSON.stringify({ robotsAt: NOW.toISOString(), etag: '"p1"' });
    const later = fakeFetch(() => new Response(null, { status: 304 }));
    const r = await venue.fetch({ ref: PAGE, settings: { selector: "article.show" }, cursor, fetch: later.fetch, now: new Date(NOW.getTime() + 3 * 3_600_000) });
    expect(later.calls.map((c) => c.url)).toEqual([PAGE]);
    expect(new Headers(later.calls[0]!.init.headers).get("if-none-match")).toBe('"p1"');
    expect(r.entries).toEqual([]);
    const nextDay = fakeFetch(robots, html);
    await venue.fetch({ ref: PAGE, settings: { selector: "article.show" }, cursor, fetch: nextDay.fetch, now: new Date(NOW.getTime() + ROBOTS_EVERY_MS) });
    expect(nextDay.calls.map((c) => c.url)).toEqual(["https://venue.example.org/robots.txt", PAGE]);
  });

  it("does not read a page robots.txt disallows, and works no block around", async () => {
    const ctx = { ref: PAGE, settings: { selector: "article.show" }, cursor: null, now: NOW };
    const refused = fakeFetch(() => new Response("User-agent: *\nDisallow: /programme\n"));
    await expect(venue.fetch({ ...ctx, fetch: refused.fetch })).rejects.toThrow(/robots.txt disallows/);
    expect(refused.calls).toHaveLength(1);
    const blocked = fakeFetch(robots, () => new Response("<html>challenge</html>", { status: 403 }));
    await expect(venue.fetch({ ...ctx, fetch: blocked.fetch })).rejects.toThrow(/HTTP 403/);
    expect(blocked.calls).toHaveLength(2); // a single request to the page, under Radar's own user agent
    const big = fakeFetch(robots, () => new Response("x".repeat(MAX_PAGE_BYTES + 1)));
    await expect(venue.fetch({ ...ctx, fetch: big.fetch })).rejects.toThrow(/larger than 2 MB/);
  });

  it("is offered with its selector field", async () => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, sources: new SourceStore(db) });
    const kinds = (await (await app.request("/api/source-kinds")).json()) as { id: string; fields: { key: string; required?: boolean }[] }[];
    expect(kinds.find((k) => k.id === "venue")!.fields).toEqual([expect.objectContaining({ key: "selector", required: true }), expect.objectContaining({ key: "match" })]);
    expect(kinds.find((k) => k.id === "venue")!.fields[1]!.required).toBeUndefined();
  });
});

describe("the YouTube adapter (Data API)", () => {
  const KEY = "invented-test-key";
  const yt = youtube(KEY);
  const NOW = new Date("2026-12-07T12:00:00Z");
  const CH = "UCInventedChannel0000001";

  it("takes a channel's address, @name or id, and refuses the rest", () => {
    expect(youtubeRef(CH)).toBe(`https://www.youtube.com/channel/${CH}`);
    expect(youtubeRef(`https://m.youtube.com/channel/${CH}/videos`)).toBe(`https://www.youtube.com/channel/${CH}`);
    expect(youtubeRef("https://www.youtube.com/@petitesexperiences/videos")).toBe("https://www.youtube.com/@petitesexperiences");
    expect(youtubeRef("@petitesexperiences")).toBe("https://www.youtube.com/@petitesexperiences");
    expect(youtubeRef(`https://www.youtube.com/feeds/videos.xml?channel_id=${CH}`)).toBe(`https://www.youtube.com/channel/${CH}`);
    for (const bad of ["https://www.youtube.com/watch?v=vid00000001", "https://www.youtube.com/c/oldname", "https://evil.example/@x", "petites experiences", "UC123"]) {
      expect(() => yt.normalise(bad, {})).toThrow(InputError);
    }
  });

  it("finds the channel's uploads once, then reads them; the key in a header, never in the address", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("youtube/channels.json")), json(fixture("youtube/playlistItems.json")), json(fixture("youtube/videos.json")));
    const r = await yt.fetch({ ref: "https://www.youtube.com/@petitesexperiences", settings: {}, cursor: null, fetch, now: NOW });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/youtube/v3/channels", "/youtube/v3/playlistItems", "/youtube/v3/videos"]);
    expect(new URL(calls[0]!.url).searchParams.get("forHandle")).toBe("@petitesexperiences");
    expect(new URL(calls[1]!.url).searchParams.get("playlistId")).toBe("UUInventedChannel0000001");
    for (const c of calls) {
      expect(c.url.startsWith(YOUTUBE_API)).toBe(true);
      expect(c.url).not.toContain(KEY);
      expect(new Headers(c.init.headers).get("x-goog-api-key")).toBe(KEY);
    }
    expect(r.entries).toEqual([
      { externalId: "yt:vid00000002", kind: "video", title: "La fusée en carton", detail: "Les Petites Expériences", url: "https://www.youtube.com/watch?v=vid00000002", publishedAt: "2026-12-06T17:00:00Z", minutes: 63 },
      { externalId: "yt:vid00000001", kind: "video", title: "Le volcan au bicarbonate", detail: "Les Petites Expériences", url: "https://www.youtube.com/watch?v=vid00000001", publishedAt: "2026-11-29T17:00:00Z", minutes: null },
    ]);
    expect(JSON.parse(r.cursor!)).toEqual({ channelId: CH, uploads: "UUInventedChannel0000001", title: "Les Petites Expériences", etag: "uploads-etag-1" });
  });

  it("costs one request a check after the first, conditional on the uploads' ETag", async () => {
    const cursor = JSON.stringify({ channelId: CH, uploads: "UUInventedChannel0000001", title: "Les Petites Expériences", etag: "uploads-etag-1" });
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 304 }));
    const r = await yt.fetch({ ref: `https://www.youtube.com/channel/${CH}`, settings: {}, cursor, fetch, now: NOW });
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0]!.init.headers).get("if-none-match")).toBe("uploads-etag-1");
    expect(r).toEqual({ entries: [], cursor });
  });

  it("asks a channel by its id when the address names it", async () => {
    const { fetch, calls } = fakeFetch(json(fixture("youtube/channels.json")), json(fixture("youtube/playlistItems.json")), json(fixture("youtube/videos.json")));
    await yt.fetch({ ref: `https://www.youtube.com/channel/${CH}`, settings: {}, cursor: null, fetch, now: NOW });
    expect(new URL(calls[0]!.url).searchParams.get("id")).toBe(CH);
  });

  it("says clearly what failed: an unknown channel, the quota, the key", async () => {
    const ctx = { ref: "https://www.youtube.com/@nobody", settings: {}, cursor: null, now: NOW };
    await expect(yt.fetch({ ...ctx, fetch: fakeFetch(json('{"items":[]}')).fetch })).rejects.toThrow(/no such channel/);
    const quota = json('{"error":{"errors":[{"reason":"quotaExceeded"}]}}', 403);
    await expect(yt.fetch({ ...ctx, fetch: fakeFetch(quota).fetch })).rejects.toThrow(/quota/);
    const badKey = json('{"error":{"errors":[{"reason":"keyInvalid"}]}}', 400);
    const err = await yt.fetch({ ...ctx, fetch: fakeFetch(badKey).fetch }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/RADAR_YOUTUBE_KEY/);
    expect((err as Error).message).not.toContain(KEY);
  });

  it("searches by name (100 units) or by @name (1 unit)", async () => {
    const byName = fakeFetch(json(fixture("youtube/search.json")));
    expect(await yt.search!("petites expériences", { fetch: byName.fetch })).toEqual([
      { ref: `https://www.youtube.com/channel/${CH}`, title: "Les Petites Expériences", detail: "Une chaîne inventée pour les tests.", url: `https://www.youtube.com/channel/${CH}` },
      { ref: "https://www.youtube.com/channel/UCInventedChannel0000002", title: "Petites Expériences Junior", detail: "https://www.youtube.com/channel/UCInventedChannel0000002", url: "https://www.youtube.com/channel/UCInventedChannel0000002" },
    ]);
    expect(new URL(byName.calls[0]!.url).searchParams.get("type")).toBe("channel");
    const byHandle = fakeFetch(json(fixture("youtube/channels.json")));
    expect(await yt.search!("@petitesexperiences", { fetch: byHandle.fetch })).toEqual([
      expect.objectContaining({ ref: `https://www.youtube.com/channel/${CH}`, title: "Les Petites Expériences", detail: "@petitesexperiences" }),
    ]);
    expect(new URL(byHandle.calls[0]!.url).pathname).toBe("/youtube/v3/channels");
    expect(await yt.search!("@nobody", { fetch: fakeFetch(json('{"items":[]}')).fetch })).toEqual([]);
  });

  it("is offered only where the owner's key is set", () => {
    expect(Object.keys(adaptersFor({}))).toEqual(["anilist", "mangaupdates", "peertube", "venue", "events", "hal", "arxiv", "bnf", "package", "price", "renewal", "page", "rss"]);
    expect(Object.keys(adaptersFor({ RADAR_YOUTUBE_KEY: " " }))).not.toContain("youtube");
    expect(Object.keys(adaptersFor({ RADAR_YOUTUBE_KEY: KEY }))).toEqual(["anilist", "mangaupdates", "youtube", "peertube", "venue", "events", "hal", "arxiv", "bnf", "package", "price", "renewal", "page", "rss"]);
  });
});
