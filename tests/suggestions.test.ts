// What Radar proposes to follow (core/suggest.ts, sources/looks.ts, store/suggestions.ts), through fake AniList, Apple
// and feeds. No network; invented works and shows.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { searchesOf } from "../src/core/suggest.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { SuggestionStore } from "../src/store/suggestions.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";

const R = { topics: ["confiance", "écoute"], context: ["manag"], excluded: [], minimum: 4 };
const node = (id: number, rating: number, more = {}) => ({ rating, mediaRecommendation: { id, type: "ANIME", isAdult: false, format: "TV", seasonYear: 2026, episodes: 12, title: { english: `Work ${id}` }, ...more } });
const RECOMMENDED: Record<number, unknown[]> = {
  1: [node(10, 50), node(2, 40), node(11, 5), node(12, 9, { isAdult: true }), node(13, 9, { type: "MANGA" }), node(14, 0), null],
  2: [node(11, 30), node(1, 40)],
};
const feedOf = (titles: string[]) =>
  `<rss><channel><title>A show</title>${titles.map((t, n) => `<item><title>${t}</title><guid>${n}</guid><pubDate>0${n + 1} Dec 2026 08:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`;
const good = "La confiance du manager";

function fakeWeb(feeds: Record<string, string>) {
  const asked: string[] = [];
  const web = { asked, down: false, fetch: null as unknown as typeof fetch };
  web.fetch = (async (input: string, init?: RequestInit) => {
    asked.push(input);
    if (web.down) return new Response("", { status: 503 });
    if (input.startsWith("https://graphql.anilist.co")) {
      const { id } = (JSON.parse(String(init!.body)) as { variables: { id: number } }).variables;
      return Response.json({ data: { Media: { id, recommendations: { nodes: RECOMMENDED[id] ?? [] } } } });
    }
    if (input.startsWith("https://itunes.apple.com")) {
      return Response.json({ results: [{ collectionName: "No feed" }, ...Object.keys(feeds).map((feedUrl) => ({ feedUrl, collectionName: feedUrl.slice(8, 12), artistName: "Someone", collectionViewUrl: "https://podcasts.apple.com/x" }))] });
    }
    return feeds[input] ? new Response(feeds[input]) : new Response("", { status: 404 });
  }) as typeof fetch;
  return web;
}

async function world(feeds: Record<string, string> = {}) {
  let t = Date.parse("2026-12-10T10:00:00Z");
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const [store, sources] = [new Store(db, now), new SourceStore(db, now)];
  const [suggestions, reports] = [new SuggestionStore(db, store, sources, now), new ReportStore(db, now)];
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const web = fakeWeb(feeds);
  const anime = async (n: number) => {
    const f = await store.createFollow(ALICE, { name: `Work ${n}`, category: "oeuvre", kind: "Anime", progress: null });
    await sources.add(ALICE, f.id, { source: "anilist", ref: `https://anilist.co/anime/${n}`, settings: {} });
    return f;
  };
  const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, store, sources, reports, suggestions });
  const answer = async (id: string, action: string) => (await app.request(`/api/suggestions/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) })).status;
  return { db, store, sources, suggestions, reports, web, anime, app, answer, look: () => suggestions.lookDue(web.fetch, () => {}), on: () => store.updateSettings(ALICE, { discover: true }), days: (n: number) => (t += n * 86_400_000) };
}

describe("the works proposed", () => {
  it("ask nothing until the user turns them on", async () => {
    const w = await world();
    await w.anime(1);
    expect(await w.look()).toBe(0);
    expect(w.web.asked).toEqual([]);
  });

  it("come from the anime followed, with their reasons joined, without those followed, adult or not an anime", async () => {
    const w = await world();
    const [one, two] = [await w.anime(1), await w.anime(2)];
    await w.on();
    expect(await w.look()).toBe(2);
    const list = await w.suggestions.list(ALICE);
    expect(list.map((s) => s.title)).toEqual(["Work 10", "Work 11"]);
    expect(list[0]).toMatchObject({ kind: "work", detail: "TV · 2026 · 12 épisodes", reasons: [{ followId: one.id, why: ["Proche de « Work 1 », que tu suis", "Recommandation notée +50 par les votes sur AniList"], strength: 50 }] });
    expect(list[1]!.reasons.map((r) => r.followId).sort()).toEqual([one.id, two.id].sort());
    expect(await w.look()).toBe(0);
    expect(w.web.asked).toHaveLength(2); // once a week each
    await w.store.deleteFollow(ALICE, one.id);
    expect((await w.suggestions.list(ALICE)).map((s) => s.title)).toEqual(["Work 11"]);
    expect(await w.suggestions.list(BOB)).toEqual([]);
  });

  it("become a follow, or go for good, unless taken back", async () => {
    const w = await world();
    await w.anime(1);
    await w.on();
    await w.look();
    const [a, b] = await w.suggestions.list(ALICE);
    expect(await w.answer(a!.id, "watchlist")).toBe(204);
    const follow = (await w.store.listFollows(ALICE)).find((f) => f.name === "Work 10")!;
    expect(follow).toMatchObject({ category: "oeuvre", status: "watchlist" });
    expect((await w.sources.list(ALICE, follow.id)).map((s) => s.ref)).toEqual(["https://anilist.co/anime/10"]);
    expect(await w.answer(a!.id, "follow")).toBe(404);
    expect(await w.answer(b!.id, "dismiss")).toBe(204);
    w.days(8);
    await w.look();
    expect((await w.suggestions.list(ALICE)).map((s) => s.title)).not.toContain(b!.title);
    expect(await w.answer(b!.id, "restore")).toBe(204);
    expect((await w.suggestions.list(ALICE)).map((s) => s.title)).toContain(b!.title);
    expect(await w.answer(b!.id, "love")).toBe(400);
    expect(await w.suggestions.answer(BOB, b!.id, "follow")).toBe(false);
  });

  it("are looked for again the next day when their source was down", async () => {
    const w = await world();
    await w.anime(1);
    await w.on();
    w.web.down = true;
    expect(await w.look()).toBe(0);
    w.web.down = false;
    expect(await w.look()).toBe(0);
    w.days(1);
    expect(await w.look()).toBe(3);
  });
});

describe("the podcast proposed to a theme", () => {
  it("is the one whose last episodes pass its sort best, joins the theme, and is in its report", async () => {
    const w = await world({
      "https://best.example/f": feedOf([good, good, good, good]),
      "https://some.example/f": feedOf([good, good, good, "x"]),
      "https://none.example/f": feedOf(["x", "x", "x", "x"]),
    });
    const theme = await w.store.createFollow(ALICE, { name: "Teams", category: "theme", kind: null, progress: null, relevance: R, report: { every: "monthly", email: false, notify: false, summary: false } });
    await w.on();
    expect(await w.look()).toBe(1);
    const [s] = await w.suggestions.list(ALICE);
    expect(s).toMatchObject({ kind: "feed", ref: "https://best.example/f", title: "best", reasons: [{ why: ["4 de ses 4 derniers épisodes passent le tri de « Teams »", "Trouvé en cherchant « confiance »", "Dernier épisode le 4 décembre"] }] });
    expect((await w.reports.buildNow(ALICE, theme.id))!.content.discovery).toEqual({ title: "best", url: "https://podcasts.apple.com/x", why: "4 de ses 4 derniers épisodes passent le tri de « Teams »" });
    w.days(10);
    expect(await w.look()).toBe(0); // once a month
    expect(await w.answer(s!.id, "follow")).toBe(204);
    expect((await w.sources.list(ALICE, theme.id)).map((x) => x.ref)).toEqual(["https://best.example/f"]);
  });

  it("is searched with the theme's words as its titles write them", () => {
    expect(searchesOf({ ...R, topics: ["coopérati", "écoute"] }, ["La coopération et le management", "Coopération"])).toEqual(["coopération management"]);
  });
});
