import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import type { Item } from "../src/core/model.ts";
import { sharedReport } from "../src/core/publication.ts";
import { InputError } from "../src/core/model.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { scoreOf } from "../src/core/relevance.ts";
import { reportHtml, reportText } from "../src/core/report-html.ts";
import { summaryPrompt } from "../src/core/report-summary.ts";
import { buildReport, type Report } from "../src/core/report.ts";
import { storiesOf, wordsOf } from "../src/core/stories.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { foldStories, storyLine } from "../web/stories.js";

let n = 0;
const item = (title: string, detail: string, day = 10, extra: Partial<Item> = {}): Item & { summary: string } => ({
  id: `i${++n}`, followId: "f", source: "rss", externalId: `x${n}`, title, detail, url: `https://a.example/${n}`, audioUrl: null, minutes: null,
  publishedAt: `2026-12-${day}T08:00:00.000Z`, priority: "week", score: 5, feedback: null, savedAt: null, seen: false, seenAt: null, createdAt: `2026-12-${day}T09:00:00.000Z`, summary: "", ...extra,
});
/** Other titles, so that the rare words are rare. */
const noise = () => ["Le potager en hiver", "Tailler ses rosiers", "Un balcon fleuri", "Compost : les erreurs", "Jardiner avec les enfants", "La serre idéale"].map((t, i) => item(t, `Blog ${i}`));
const A = "Lumen ferme son usine de Verdal et supprime 300 postes";
const B = "Usine de Verdal : Lumen annonce la fermeture et 300 postes supprimés";

describe("one fact, several publishers", () => {
  it("is put together from its rare words, the first published first", () => {
    const [b, a] = [item(B, "La Gazette", 11), item(A, "Le Courrier")];
    const s = storiesOf([b, a, ...noise()]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ publishers: ["Le Courrier", "La Gazette"], disputed: false });
    expect(s[0]!.items.map((i) => i.id)).toEqual([a.id, b.id]);
  });

  it("is not made by one publisher, by two far dates, by one common name, nor outside the feeds", () => {
    const none = (...items: Item[]) => expect(storiesOf([...items, ...noise()])).toEqual([]);
    none(item(A, "Le Courrier"), item(B, "Le Courrier.fr"));
    none(item(A, "Le Courrier", 10), item(B, "La Gazette", 20));
    none(item(A, "Le Courrier"), item("Lumen lance une lampe solaire", "La Gazette"));
    none(item("The Comet Garden · épisode 3", "Épisode 3 sur 12", 10, { source: "anilist" }), item("The Comet Garden · épisode 4", "Épisode 4 sur 12", 10, { source: "anilist" }));
  });

  it("tells when a title speaks of a denial", () => {
    expect(storiesOf([item(A, "Le Courrier"), item(`${B} : la direction dément`, "La Gazette"), ...noise()])[0]!.disputed).toBe(true);
  });

  it("keeps the numbers whole", () => {
    expect([...wordsOf("Les 163 000 clients de l’enseigne")]).toEqual(["163000", "client", "enseig"]);
  });

  it("is one card of the feed, whatever the entries", () => {
    const [a, b, c] = [item(A, "Le Courrier"), item(B, "<b>"), item("Autre", "X")];
    const stories = [{ ids: [a.id, b.id], publishers: ["Le Courrier", "<b>"], disputed: true }];
    const cards = foldStories([{ item: b }, { item: c }, { item: a }], stories, [a, b, c], (r: { item: Item }) => r.item);
    expect(cards.map((x: { entry: { item: Item }; story: { others: Item[] } | null }) => [x.entry.item.id, x.story?.others.map((i) => i.id)])).toEqual([[b.id, [a.id]], [c.id, undefined]]);
    const html = storyLine({ others: [b], publishers: ["Le Courrier", "<b>"], disputed: true });
    expect(html).toContain("2 médias en parlent · un titre évoque");
    expect(html).toContain("<small>&lt;b&gt;</small>");
    expect(storyLine(null)).toBe("");
  });

  it("is given by the API to its user only", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
    const f = await store.createFollow(ALICE, { name: "Lumen", category: "theme", kind: null, progress: null });
    for (const [i, x] of [item(A, "Le Courrier"), item(B, "La Gazette"), ...noise()].entries()) {
      await store.addItem(ALICE, { followId: f.id, source: "rss", externalId: `${i}`, title: x.title, detail: x.detail, priority: "week", publishedAt: new Date().toISOString() });
    }
    const get = async (userId: string) => (await createRadar({ db, auth: { mode: "local", userId } }).request("/api/stories")).json() as Promise<{ ids: string[]; publishers: string[] }[]>;
    expect((await get(ALICE)).map((s) => [s.ids.length, s.publishers.length])).toEqual([[2, 2]]);
    expect(await get(BOB)).toEqual([]);
  });

  it("is told once in a report, with its publishers", () => {
    const items = [item(A, "Le <Courrier>", 10, { score: 8 }), item(B, "La Gazette", 10, { score: 7 }), ...noise()];
    const c = buildReport({ name: "Lumen", items, before: [], topics: [], silent: [], stories: storiesOf(items) });
    expect(c.favourite!.title).toBe(A);
    expect(c.articles.map((e) => e.title)).not.toContain(B);
    expect(c.told).toEqual([{ title: A, url: expect.any(String), publishers: ["Le <Courrier>", "La Gazette"], disputed: false }]);
    const r = { every: "monthly", final: true, start: "2026-11-30T23:00:00.000Z", content: c, createdAt: "2027-01-01T06:00:00.000Z" } as Report;
    expect(reportHtml(r)).toContain("2 médias : Le &lt;Courrier&gt;, La Gazette");
    expect(reportText(r)).toContain(`- ${A} (2 médias)`);
    items[1]!.feedback = "not";
    expect(buildReport({ name: "Lumen", items, before: [], topics: [], silent: [], stories: storiesOf(items) }).told).toBeUndefined();
  });
});

describe("a question followed over time", () => {
  const Q = { recipe: "question", name: "L’IA change-t-elle le rôle des managers", about: "IA, intelligence artificielle", on: "manager, encadrement" };

  it("keeps the articles that speak of both its sides", () => {
    const [p] = planRecipe(Q);
    expect(p).toMatchObject({ name: "L’IA change-t-elle le rôle des managers ?", report: { every: "monthly", summary: true } });
    expect(new URL(p!.sources[0]!.ref).searchParams.get("q")).toBe('("IA" OR "intelligence artificielle") ("manager" OR "encadrement") when:30d');
    const kept = (t: string) => scoreOf(p!.relevance!, t) >= p!.relevance!.minimum;
    expect(kept("Ce que l’IA change pour les managers")).toBe(true);
    expect(kept("L’IA dessine des jardins")).toBe(false);
    for (const bad of [{ ...Q, about: "" }, { ...Q, on: undefined }, { ...Q, about: "a,b,c,d,e,f,g,h,i" }]) expect(() => planRecipe(bad)).toThrow(InputError);
  });

  it("answers from the answer before, which stays out of what is shared", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    let at = new Date("2026-11-10T10:00:00Z");
    const reports = new ReportStore(db, () => at);
    const f = await store.createFollow(ALICE, { name: "Et demain ?", category: "theme", kind: null, progress: null, relevance: null, report: { every: "monthly", email: false, notify: false, summary: true } });
    await db.run("UPDATE follows SET created_at = ? WHERE id = ?", [at.toISOString(), f.id]);
    at = new Date("2026-12-01T10:00:00Z");
    const [first] = await reports.buildDue();
    expect(first!.report.content.question).toEqual({ before: null });
    expect(summaryPrompt(first!.report.content)).toContain("Réponds en français à la question « Et demain ? »");
    await reports.addSummary(first!.report, "Pas encore <i>.");
    at = new Date("2027-01-01T10:00:00Z");
    const [next] = await reports.buildDue();
    expect(next!.report.content.question).toEqual({ before: "Pas encore <i>." });
    expect(summaryPrompt(next!.report.content)).toContain("ce qui change depuis la réponse précédente");
    expect(reportHtml(next!.report)).toContain("Pas encore &lt;i&gt;.");
    expect(sharedReport(next!.report).content.question).toEqual({ before: null });
  });
});
