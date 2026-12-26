import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { signalRoutes } from "../src/api/signals.ts";
import { InputError, type Follow, type Item } from "../src/core/model.ts";
import { reportHtml, reportText } from "../src/core/report-html.ts";
import { DEFAULT_SIGNALS, parseSignals, signalsOf, termsOf } from "../src/core/signals.ts";
import { signalsIn } from "../src/node/signals.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { DEFAULT_ALGORITHM, tastesOf, withTaste } from "../web/algo.js";
// @ts-expect-error the page's modules are plain JavaScript
import { hiddenView, risingView } from "../web/signals.js";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
let n = 0;
const item = (title: string, detail: string, days: number, extra: Partial<Item> = {}): Item => ({
  id: `i${++n}`, followId: "f", source: "rss", externalId: `x${n}`, title, detail, url: `https://a.example/${n}`, audioUrl: null, minutes: null,
  publishedAt: ago(days), priority: "week", score: 5, feedback: null, savedAt: null, seen: false, seenAt: null, createdAt: ago(days), ...extra,
});
const follow = (extra: Partial<Follow> = {}): Follow => ({ id: "f", name: "Jardins", category: "theme", kind: null, progress: null, link: null, status: "active", relevance: null, report: null, createdAt: ago(90), ...extra });
const PLANTS = ["rosiers", "tomates", "pivoines", "lavande", "menthe", "courges", "tulipes", "fraisiers", "glycine", "orties", "basilic", "carottes", "poireaux", "navets", "jasmin", "bambous"];
/** A past in which every title speaks of something else. */
const past = (extra: Partial<Item> = {}) => PLANTS.map((p, i) => item(`Tailler ses ${p} sans se tromper`, `Blog ${i}`, 20 + i, extra));
const RISE = ["La taille douce séduit les jardiniers", "Taille douce : le retour des anciens", "Pourquoi la taille douce divise"];
const rise = (extra: Partial<Item> = {}) => RISE.map((t, i) => item(t, `Média ${i}`, 2 + i, extra));

describe("the subjects on the rise", () => {
  it("are read as words and pairs of neighbours, never across a punctuation", () => {
    expect([...termsOf("Semaine de quatre jours : l’IA s’invite").values()]).toEqual(["IA", "IA s’invite", "invite"]);
    expect([...termsOf("Le bien-être au travail, un levier").keys()]).toEqual(["travai", "levier"]);
    expect([...termsOf("Lumen supprime 1 300 postes").values()]).toEqual(["Lumen", "Lumen supprime", "supprime", "supprime 1300", "1300 postes", "postes"]);
  });

  it("are those the titles hold more than before, the phrase rather than its word", () => {
    const { enough, rising } = signalsOf([...past(), ...rise()], [follow()], NOW);
    expect(enough).toBe(true);
    expect(rising).toHaveLength(1);
    expect(rising[0]).toMatchObject({ key: "taille douce", count: 3, before: 0, publishers: ["Média 0", "Média 1", "Média 2"], yours: false });
    expect(rising[0]!.items.map((i) => i.title)).toEqual(RISE);
  });

  it("are none when they were already there, or come from too few publishers", () => {
    const none = (items: Item[], follows = [follow()]) => expect(signalsOf(items, follows, NOW).rising).toEqual([]);
    none([...past(), ...PLANTS.slice(0, 6).map((_, i) => item(`Le compost, étape ${i}`, `Blog ${i}`, 30)), ...["Compost réussi", "Compost et vers", "Compost urbain"].map((t, i) => item(t, `M${i}`, 2))]);
    none([...past(), ...rise({ detail: "Un seul" })]);
  });

  it("count a fact once, however many publishers tell it", () => {
    const told = ["A", "B", "C", "D"].map((p) => item("Verdal inaugure une serre géante chauffée", p, 3));
    expect(signalsOf([...past(), ...told], [follow()], NOW).rising).toEqual([]);
  });

  it("wait for a past: a follow added yesterday makes nothing rise", () => {
    expect(signalsOf(rise(), [follow()], NOW)).toEqual({ enough: false, rising: [] });
    expect(signalsOf([...past(), ...rise({ followId: "g" })], [follow(), follow({ id: "g" })], NOW)).toEqual({ enough: true, rising: [] });
  });

  it("say which the user's keywords name", () => {
    const relevance = { topics: ["taille"], context: [], excluded: [], minimum: 4 };
    expect(signalsOf([...past(), ...rise()], [follow({ relevance })], NOW).rising[0]!.yours).toBe(true);
  });

  it("follow the thresholds of the host's file, and the usual ones when it is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-signals-"));
    const lines: string[] = [];
    const settings = () => signalsIn(dir, (l) => lines.push(l));
    expect(settings()).toEqual(DEFAULT_SIGNALS);
    writeFileSync(join(dir, "signals.json"), '{"publishers": 4}');
    expect(settings()).toEqual({ ...DEFAULT_SIGNALS, publishers: 4 });
    expect(signalsOf([...past(), ...rise()], [follow()], NOW, settings()).rising).toEqual([]);
    writeFileSync(join(dir, "signals.json"), '{"publisher": 4}');
    expect(settings()).toEqual(DEFAULT_SIGNALS);
    expect(lines[0]).toContain("publisher is not one of");
    for (const bad of [[], null, { facts: 0 }, { facts: "3" }]) expect(() => parseSignals(bad)).toThrow(InputError);
  });
});

async function world() {
  const db = sqliteDb(memoryDb());
  const store = new Store(db, () => NOW);
  for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
  const f = await store.createFollow(ALICE, { name: "Jardins", category: "theme", kind: null, progress: null, report: { every: "monthly", email: false, notify: false, summary: false } });
  for (const i of [...past(), ...rise()]) await store.addItem(ALICE, { followId: f.id, source: "rss", externalId: i.externalId, title: i.title, detail: i.detail, url: i.url, priority: "week", publishedAt: i.publishedAt });
  return { db, store, f };
}

describe("the subjects on the rise, given", () => {
  it("by the API to their user only, and shown escaped", async () => {
    const { store } = await world();
    const get = async (user: string) => (await signalRoutes({ signedIn: async () => user, store, settings: () => DEFAULT_SIGNALS, now: () => NOW }).request("/api/signals")).json();
    const answer = (await get(ALICE)) as { rising: { term: string; ids: string[] }[] };
    expect(answer).toMatchObject({ enough: true, recentDays: 14, beforeDays: 56, rising: [{ key: "taille douce", count: 3 }] });
    expect(await get(BOB)).toMatchObject({ enough: false, rising: [] });
    const items = (await store.listItems(ALICE)).map((i) => ({ ...i, title: `<i>${i.title}` }));
    const html = risingView({ ...answer, rising: [{ ...answer.rising[0], term: "<b>" }] }, items);
    expect(html).toContain("<b>&lt;b&gt;</b>");
    expect(html).toContain("3 faits chez 3 médias · avant : aucun");
    expect(html.match(/&lt;i&gt;/g)).toHaveLength(3);
    expect(risingView(null, [])).toContain("hors ligne");
    expect(risingView({ enough: false }, [])).toContain("Pas encore assez de recul");
  });

  it("by a report, when no keyword of its follow names them", async () => {
    const { db, store, f } = await world();
    const reports = new ReportStore(db, () => NOW);
    const r = (await reports.buildNow(ALICE, f.id))!;
    expect(r.content.emerging).toEqual([{ word: expect.stringMatching(/taille douce/i), count: 3, publishers: 3 }]);
    expect(reportHtml(r)).toContain("Des sujets nouveaux, hors de tes mots-clés");
    expect(reportText(r)).toMatch(/Sujets nouveaux : taille douce/i);
    await store.updateFollow(ALICE, f.id, { relevance: { topics: ["taille"], context: [], excluded: [], minimum: 4 } });
    expect((await reports.buildNow(ALICE, f.id))!.content.emerging).toBeUndefined();
  });

  it("but the hidden ones, which the page lists to put back", async () => {
    const { db, store, f } = await world();
    const rising = async () => ((await (await signalRoutes({ signedIn: async () => ALICE, store, settings: () => DEFAULT_SIGNALS, now: () => NOW }).request("/api/signals")).json()) as { rising: unknown[] }).rising;
    const algorithm = withTaste(DEFAULT_ALGORITHM, "stem:taille douce", -5);
    await store.updateSettings(ALICE, { algorithm });
    expect(await rising()).toEqual([]);
    expect((await new ReportStore(db, () => NOW).buildNow(ALICE, f.id))!.content.emerging).toBeUndefined();
    const html = hiddenView(tastesOf(await store.listItems(ALICE), await store.listFollows(ALICE), algorithm.tastes));
    expect(html).toContain("1 mot masqué<");
    expect(html).toMatch(/taille douce<\/span><button class="btn" data-unhide="stem:taille douce"/i);
    await store.updateSettings(ALICE, { algorithm: withTaste(algorithm, "stem:taille douce", null) });
    expect(await rising()).toHaveLength(1);
    expect(hiddenView([])).toBe("");
  });
});
