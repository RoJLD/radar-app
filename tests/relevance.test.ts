// The sort by relevance (core/relevance.ts), the podcasts and aggregators it reads, and the ready-made themes: from
// the feeds to the store and the API. No network.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { parseReport } from "../src/api/ingest-api.ts";
import { runIngest, type Report } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { parsePacks } from "../src/core/packs.ts";
import { packsIn } from "../src/node/server.ts";
import samplePacks from "../fixtures/packs.json" with { type: "json" };
import { parseRelevance, relevancePriority, scoreOf, type Relevance } from "../src/core/relevance.ts";
import { exportFiles, collectExport } from "../src/export/github.ts";
import { applyRestore, parseExport, planRestore } from "../src/export/restore.ts";
import { ADAPTERS } from "../src/sources/index.ts";
import { durationText, parseFeed, rss } from "../src/sources/rss.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { itemLine, keywordsOf, packsToAdd, relevanceBody, relevanceForm } from "../web/logic.js";

const feed = (name: string) => readFileSync(join(import.meta.dirname, "..", "fixtures", "feeds", name), "utf8");
const R: Relevance = { topics: ["écoute", "confiance", "ego"], context: ["manag", "équipe"], excluded: ["élu", "webinaire"], minimum: 4 };

describe("an entry's score", () => {
  it("counts the topics, 3 in the title and 1 in the summary, and the context in the title, whatever the accents", () => {
    expect(scoreOf(R, "L’ECOUTE du manager")).toBe(5);
    expect(scoreOf(R, "Un podcast", "La confiance en équipe, l'écoute")).toBe(2);
    expect(scoreOf(R, "La confiance", "La confiance du manager")).toBe(3); // a topic counts once
  });

  it("is 0 without the context, with an excluded word in the title, or for paid content", () => {
    expect(scoreOf(R, "La confiance en soi")).toBe(0);
    expect(scoreOf({ ...R, context: [] }, "La confiance en soi")).toBe(3);
    expect(scoreOf(R, "Webinaires : la confiance en équipe")).toBe(0);
    expect(scoreOf(R, "La confiance en équipe", "Article sponsorisé par une marque")).toBe(0);
  });

  it("matches the starts of words, and a short excluded word whole only", () => {
    expect(scoreOf(R, "Manager un lego")).toBe(2);
    expect(scoreOf(R, "L'élu et son équipe : la confiance")).toBe(0);
    expect(scoreOf(R, "Élucider la confiance en équipe")).toBe(5);
    expect(scoreOf({ ...R, topics: ["n+1"] }, "Parler à son N+1 en équipe")).toBe(5);
  });

  it("gives the priority: this week from twice the minimum, a repeat always later", () => {
    expect(relevancePriority(R, 8, "x")).toBe("week");
    expect(relevancePriority(R, 7, "x")).toBe("later");
    expect(relevancePriority(R, 8, "[Rediffusion] x")).toBe("later");
  });

  it("is set by checked keywords", () => {
    expect(parseRelevance(null)).toBeNull();
    expect(parseRelevance({ topics: [" écoute ", "écoute"] })).toEqual({ topics: ["écoute"], context: [], excluded: [], minimum: 4 });
    for (const bad of ["x", [], {}, { topics: [] }, { topics: [""] }, { topics: "a" }, { topics: ["a"], minimum: 0 }, { topics: ["a"], context: [1] }]) expect(() => parseRelevance(bad)).toThrow(InputError);
  });
});

describe("the podcasts and the aggregators", () => {
  it("reads an episode: its show and length, its audio, which is its address when it has no page", () => {
    const [a, b] = parseFeed(feed("podcast.rss.xml"), "article");
    expect(a).toEqual({
      externalId: "ep-2",
      kind: "podcast",
      title: "Installer la confiance dans son équipe",
      detail: "Équipes au vert · 1 h 22",
      url: "https://podcast.example.org/confiance",
      audioUrl: "https://audio.example.org/2.mp3",
      summary: "Un manager parle d'écoute .",
      publishedAt: "2026-11-30T08:00:00.000Z",
    });
    expect(b).toMatchObject({ detail: "Équipes au vert · 19 min", url: "https://audio.example.org/1.mp3", audioUrl: "https://audio.example.org/1.mp3" });
  });

  it("says a length in minutes or hours, nothing when it is not one", () => {
    expect(["18:28", "2700", "1:00:00", "10", "", "abc"].map(durationText)).toEqual(["18 min", "45 min", "1 h 00", "", "", ""]);
  });

  it("takes the publisher out of an aggregator's title, and gives the newest first", async () => {
    const e = parseFeed(feed("aggregator.rss.xml"), "article");
    expect(e[0]).toMatchObject({ title: "Manager par l'écoute - Le Journal", detail: "Le Journal", kind: "article" });
    expect(e[0]).not.toHaveProperty("summary");
    const r = await rss.fetch({ ref: "https://aggregator.example.org/f", settings: { kind: "article" }, cursor: null, now: new Date(), fetch: (async () => new Response(feed("aggregator.rss.xml"))) as typeof fetch });
    expect(r.entries.map((x) => x.externalId)).toEqual(["agg-2", "agg-1"]);
  });
});

async function world(relevance: Relevance | null = R) {
  let t = new Date("2026-12-07T10:00:00Z").getTime();
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const store = new Store(db, now);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const sources = new SourceStore(db, now);
  const follow = await store.createFollow(ALICE, { name: "Teams", category: "theme", kind: null, progress: null, relevance });
  const source = async (ref: string) => (await sources.add(ALICE, follow.id, { source: "rss", ref, settings: {} }))!.id;
  const items = async () => Object.fromEntries((await store.listItems(ALICE)).map((i) => [i.externalId, i]));
  return { db, store, sources, follow, source, items, now, advance: (ms: number) => (t += ms) };
}

const entry = (externalId: string, title: string, publishedAt = "2026-12-01T00:00:00.000Z", more = {}) => ({ externalId, title, publishedAt, kind: "article" as const, priority: "later" as const, ...more });
const report = (sourceId: string, entries: Report["entries"]): Report => ({ sourceId, entries, cursor: "c", error: null });

describe("a follow sorted by relevance", () => {
  it("keeps on its first check what is relevant, the two best recent ones unseen", async () => {
    const w = await world();
    const s = await w.source("https://a.example/f");
    const done = await w.sources.report(
      report(s, [
        entry("off", "La météo"),
        entry("good", "Confiance et écoute en équipe"),
        entry("repeat", "Rediffusion : confiance, écoute, ego en équipe"),
        entry("ok", "La confiance en équipe"),
        entry("ok2", "L'écoute en équipe", "2026-11-30T00:00:00.000Z"),
        entry("old", "Confiance, écoute et ego en équipe", "2026-01-01T00:00:00.000Z"),
      ]),
    );
    expect(done).toEqual({ added: 2 });
    const items = await w.items();
    expect(items.off).toBeUndefined();
    expect(Object.values(items).filter((i) => !i.seen).map((i) => i.externalId).sort()).toEqual(["good", "ok"]);
    expect(items.good).toMatchObject({ score: 8, priority: "week" });
    expect(items.ok).toMatchObject({ score: 5, priority: "later" });
  });

  it("then adds every new relevant entry, the same title once across its sources", async () => {
    const w = await world();
    const [a, b] = [await w.source("https://a.example/f"), await w.source("https://b.example/f")];
    await w.sources.report(report(a, []));
    await w.sources.report(report(b, []));
    const audio = { audioUrl: "https://a.example/1.mp3" };
    expect(await w.sources.report(report(a, [entry("1", "La confiance en équipe", undefined, audio), entry("2", "La météo")]))).toEqual({ added: 1 });
    expect(await w.sources.report(report(b, [entry("3", "La confiance en Équipe"), entry("4", "Titre", undefined, { summary: "confiance en équipe" })]))).toEqual({ added: 0 });
    const items = await w.items();
    expect(Object.keys(items)).toEqual(["1"]);
    expect(items["1"]).toMatchObject({ audioUrl: "https://a.example/1.mp3", seen: false });
  });

  it("reads its sources again when its keywords change, and applies them to what they still give", async () => {
    const w = await world();
    const s = await w.source("https://a.example/f");
    const entries = [entry("trust", "La confiance en équipe"), entry("listen", "L'écoute en équipe"), entry("cook", "La cuisine en équipe")];
    await w.sources.report(report(s, entries));
    expect(await w.sources.due(10)).toEqual([]);
    await w.store.updateFollow(ALICE, w.follow.id, { name: "Teams 2" });
    expect(await w.sources.due(10)).toEqual([]);
    await w.store.updateFollow(ALICE, w.follow.id, { relevance: { ...R, topics: ["écoute", "cuisine"], minimum: 2 } });
    expect(await w.sources.due(10)).toEqual([expect.objectContaining({ id: s, cursor: null })]);
    await w.sources.report(report(s, entries));
    const items = await w.items();
    expect(items.trust!.seen).toBe(false); // the context alone makes 2 points
    expect(items.listen).toMatchObject({ seen: false, priority: "week" });
    expect(items.cook!.score).toBe(5);
    await w.store.updateFollow(ALICE, w.follow.id, { relevance: { ...R, topics: ["écoute"] } });
    await w.sources.report(report(s, entries));
    expect((await w.items()).trust!.seen).toBe(true);
    expect((await w.items()).listen).toMatchObject({ seen: false, priority: "later" });
  });

  it("changes nothing for a follow without it", async () => {
    const w = await world(null);
    const s = await w.source("https://a.example/f");
    expect(await w.sources.report(report(s, [entry("1", "La météo")]))).toEqual({ added: 0 });
    expect(await w.sources.report(report(s, [entry("2", "La météo")]))).toEqual({ added: 1 });
    expect((await w.items())["2"]).toMatchObject({ score: null, priority: "later", seen: false });
  });

  it("takes the audio and the summary from a remote ingestor, http(s) only", () => {
    const body = (more: object) => ({ sourceId: "s", entries: [{ externalId: "e", kind: "podcast", title: "x", ...more }] });
    expect(parseReport(body({ audioUrl: "https://a.example/1.mp3", summary: "y" })).entries[0]).toMatchObject({ audioUrl: "https://a.example/1.mp3", summary: "y", priority: "week" });
    expect(() => parseReport(body({ audioUrl: "javascript:alert(1)" }))).toThrow(InputError);
  });

  it("goes with the export and comes back with the restore", async () => {
    const w = await world();
    const { files } = exportFiles(await collectExport(w.store, w.sources, ALICE));
    const data = parseExport(files["radar/follows.json"]!, files["radar/history.json"]!);
    await applyRestore(w.db, await planRestore(w.db, BOB, data));
    expect((await w.store.listFollows(BOB))[0]!.relevance).toEqual(R);
    await w.store.updateFollow(ALICE, w.follow.id, { relevance: null });
    const plan = await planRestore(w.db, ALICE, data);
    expect(plan.follows.updated).toEqual([{ name: "Teams", changes: ["relevance"] }]);
    await applyRestore(w.db, plan);
    expect((await planRestore(w.db, ALICE, data)).statements).toEqual([]);
  });
});

describe("the ready-made themes", () => {
  it("are added in one go, completed when added again, and read by the ingestor", async () => {
    const w = await world();
    const app = createRadar({ db: w.db, auth: { mode: "local", userId: ALICE }, store: w.store, sources: w.sources, packs: () => [{ ...parsePacks(samplePacks)[0]!, relevance: R }] });
    const packs = async () => (await (await app.request("/api/packs")).json() as { id: string; sources: number; followId: string | null; trade: boolean }[]).filter((p) => !p.trade);
    const add = async (id = "jardin") => app.request(`/api/packs/${id}`, { method: "POST" });
    expect(await packs()).toEqual([expect.objectContaining({ id: "jardin", sources: 3, followId: null })]);
    expect((await add("nope")).status).toBe(404);
    const first = await add();
    expect(first.status).toBe(201);
    const { follow, added } = (await first.json()) as { follow: { id: string }; added: number };
    expect(added).toBe(3);
    expect((await packs())[0]!.followId).toBe(follow.id);

    const mine = { ...R, minimum: 6 };
    await w.store.updateFollow(ALICE, follow.id, { relevance: mine });
    await w.sources.remove(ALICE, (await w.sources.list(ALICE, follow.id))[0]!.id);
    const again = await add();
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ added: 1, follow: { id: follow.id, relevance: mine } });

    const fetch = (async () => new Response(feed("podcast.rss.xml"))) as typeof globalThis.fetch;
    expect(await runIngest({ sink: w.sources.sink(), adapters: ADAPTERS, fetch, now: w.now })).toMatchObject({ checked: 3, failed: [], added: 1 });
    expect(Object.keys(await w.items())).toEqual(["ep-2"]);
  });

  it("come from the host's own file, checked, and from nowhere when it has none", () => {
    expect(parsePacks(samplePacks)).toEqual(samplePacks);
    const [p] = samplePacks;
    for (const bad of [{}, [{ ...p, name: "" }], [{ ...p, feeds: [] }], [{ ...p, feeds: ["file:///x"] }], [{ ...p, relevance: null }], [p, p]]) expect(() => parsePacks(bad)).toThrow(InputError);
    const dir = mkdtempSync(join(tmpdir(), "radar-packs-"));
    expect(packsIn(dir)).toEqual([]);
    writeFileSync(join(dir, "packs.json"), JSON.stringify(samplePacks));
    expect(packsIn(dir)).toHaveLength(1);
    writeFileSync(join(dir, "packs.json"), "{");
    expect(packsIn(dir)).toEqual([]);
  });
});

describe("the page's relevance and themes", () => {
  it("says an item's relevance after its detail, or its follow's name", () => {
    const f = { name: "Teams", kind: null, category: "theme" };
    expect(itemLine({ detail: "Show · 18 min", score: 8 }, f)).toBe("Show · 18 min · pertinence 8");
    expect(itemLine({ detail: "", score: null }, f)).toBe("Teams · Thèmes");
  });

  it("reads the keywords as typed, and shows them back", () => {
    expect(keywordsOf(" écoute, confiance\nn+1,, écoute ")).toEqual(["écoute", "confiance", "n+1"]);
    expect(relevanceBody(relevanceForm(R))).toEqual(R);
    expect(relevanceForm(null)).toEqual({ topics: "", context: "", excluded: "", minimum: "4" });
  });

  it("offers the themes not followed yet", () => {
    const packs = [{ id: "jardin", name: "Veille jardin" }];
    expect(packsToAdd(packs, [])).toEqual(packs);
    expect(packsToAdd(packs, [{ category: "theme", name: "Veille jardin" }])).toEqual([]);
    expect(packsToAdd(null, [])).toEqual([]);
  });
});
