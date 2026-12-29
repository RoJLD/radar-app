// The user's own algorithm: the page's ranking (web/algo.js), its check on the server, what the user says of an item,
// the library and its Excel workbook, and the reports' optional summary by an AI.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it, vi } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { CRITERIA as RANGES, parseAlgorithm } from "../src/core/algorithm.ts";
import { InputError } from "../src/core/model.ts";
import { cleanSummary, summaryPrompt } from "../src/core/report-summary.ts";
import { reportHtml } from "../src/core/report-html.ts";
import { xlsx } from "../src/core/xlsx.ts";
import { NO_MAILER } from "../src/core/delivery.ts";
import { exportFiles, collectExport } from "../src/export/github.ts";
import { applyRestore, parseExport, planRestore } from "../src/export/restore.ts";
import { aiRunnerFrom, summariser } from "../src/node/ai.ts";
import { buildAndDeliver } from "../src/node/deliver.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { algorithmKeeper, CRITERIA, DEFAULT_ALGORITHM, minutesOf, rank, rankSuggestions, tastesOf, whyLines, withProfile, withTaste, withWeight, withoutProfile } from "../web/algo.js";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { libraryView } from "../web/logic.js";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const follows = [
  { id: "t", name: "Teams", category: "theme", relevance: { topics: ["confiance", "écoute"] } },
  { id: "a", name: "An anime", category: "oeuvre", relevance: null },
];
interface Page { id: string; followId: string; title: string; detail: string; priority: string; score: number | null; seen: boolean; feedback: string | null; audioUrl: string | null; publishedAt: string; savedAt?: string }
const item = (id: string, more: Partial<Page> = {}): Page => ({ id, followId: "t", title: id, detail: "Journal", priority: "later", score: null, seen: false, feedback: null, audioUrl: null, publishedAt: "2026-12-10T08:00:00Z", ...more });
interface Ranked { item: Page; points: number; why: { key: string; points: number; detail: string }[]; surprise: boolean }
const only = (weights: object) => ({ ...DEFAULT_ALGORITHM, active: "x", profiles: [{ name: "x", weights: { urgency: 0, relevance: 0, taste: 0, fresh: 0, length: 0, diversity: 0, surprise: 0, ...weights } }] });
const order = (items: Page[], weights: object, tastes = {}) => (rank(items, follows, { ...only(weights), tastes }, NOW) as Ranked[]).map((r) => r.item.id);

describe("the ranking", () => {
  it("follows each criterion alone", () => {
    expect(order([item("later"), item("now", { priority: "now" }), item("week", { priority: "week" })], { urgency: 1 })).toEqual(["now", "week", "later"]);
    expect(order([item("low", { score: 4 }), item("high", { score: 9 })], { relevance: 1 })).toEqual(["high", "low"]);
    expect(order([item("old", { publishedAt: "2026-11-25T00:00:00Z" }), item("new")], { fresh: 3 })).toEqual(["new", "old"]);
    const episode = (id: string, detail: string) => item(id, { audioUrl: "https://x.example/a.mp3", detail });
    const episodes = [episode("short", "Show · 12 min"), episode("long", "Show · 1 h 05")];
    expect(episodes.map(minutesOf)).toEqual([12, 65]);
    expect(order(episodes, { length: 2 })).toEqual(["long", "short"]);
    expect(order(episodes, { length: -2 })).toEqual(["short", "long"]);
  });

  it("learns from what the user said only, by follow, publisher and keyword, and the user may correct it", () => {
    const said = [item("La confiance", { seen: true, feedback: "useful" }), item("L'écoute", { seen: true, feedback: "not", detail: "Revue" }), item("x", { seen: true })];
    const tastes = tastesOf(said, follows, {}, NOW) as { key: string; value: number; learned: number; fixed: boolean }[];
    expect(Object.fromEntries(tastes.map((t) => [t.key, t.value]))).toEqual({ "follow:t": 0, "by:Journal": 1, "word:confiance": 1, "by:Revue": -1, "word:ecoute": -1 });
    const fresh = [item("Une écoute", { detail: "Autre" }), item("En confiance", { detail: "Autre" })];
    expect(order([...said, ...fresh], { taste: 5 })).toEqual(["En confiance", "Une écoute"]);
    expect(order([...said, ...fresh], { taste: 5 }, { "word:ecoute": 5 })).toEqual(["Une écoute", "En confiance"]);
    expect((tastesOf(said, follows, { "word:ecoute": 5 }, NOW) as typeof tastes)[0]).toMatchObject({ key: "word:ecoute", value: 5, learned: -1, fixed: true });
  });

  it("learns a word of the titles from two answers that agree, and lets an old answer fade", () => {
    const values = (items: Page[], fixed = {}) => Object.fromEntries((tastesOf(items, follows, fixed, NOW) as { key: string; value: number }[]).filter((t) => t.key.startsWith("stem:")).map((t) => [t.key, t.value]));
    const rated = (title: string, feedback = "useful", publishedAt = "2026-12-10T08:00:00Z") => item(title, { feedback, publishedAt });
    expect(values([rated("Le mentorat paye")])).toEqual({});
    expect(values([rated("Le mentorat paye"), rated("Un mentorat, 12 idées"), rated("La confiance en mentorat", "not")])).toEqual({});
    expect(values([rated("Le mentorat paye"), rated("Un mentorat, 12 idées")])).toEqual({ "stem:mentor": 2 });
    expect(values([rated("Le mentorat paye"), rated("Un mentorat, 12 idées")], { "stem:mentor": 0 })).toEqual({ "stem:mentor": 0 });
    const old = "2025-12-10T08:00:00Z"; // two half-lives and a day ago
    expect(values([1, 2, 3, 4].map((n) => rated(`Mentorat ${n}`, "useful", old)))).toEqual({ "stem:mentor": 1 });
    expect(values([1, 2, 3, 4].map((n) => ({ ...rated(`Mentorat ${n}`, "useful", old), seenAt: "2026-12-10T08:00:00Z" })))).toEqual({ "stem:mentor": 4 });
    expect(order([rated("Le mentorat paye"), rated("Un mentorat, 12 idées"), item("Autre chose"), item("Le mentorat encore")].map((i, n) => ({ ...i, seen: n < 2 })), { taste: 5 })).toEqual(["Le mentorat encore", "Autre chose"]);
  });

  it("keeps in sight what was set by hand on a word no title holds any more", () => {
    expect(tastesOf([], follows, { "stem:mentor invers": -5, "follow:gone": 2 }, NOW)).toMatchObject([{ key: "stem:mentor invers", label: "mentor invers", value: -5, fixed: true }]);
  });

  it("lowers a publisher already above, and keeps a share for the surprise", () => {
    const items = [item("j1", { score: 9 }), item("j2", { score: 8 }), item("r1", { score: 6, detail: "Revue" })];
    expect(order(items, { relevance: 2 })).toEqual(["j1", "j2", "r1"]);
    expect(order(items, { relevance: 2, diversity: 3 })).toEqual(["j1", "r1", "j2"]);
    const many = Array.from({ length: 10 }, (_, n) => item(`i${n}`, { score: 10 - n }));
    const ranked = rank(many, follows, only({ relevance: 5, surprise: 5 }), NOW) as Ranked[];
    expect(ranked.slice(0, 4).map((r) => [r.item.id, r.surprise])).toEqual([["i0", false], ["i9", true], ["i1", false], ["i8", true]]);
    expect(new Set(ranked.map((r) => r.item.id)).size).toBe(10);
  });

  it("says why, in lines whose points add up", () => {
    const items = [item("La confiance", { score: 8, priority: "week" }), item("Encore la confiance", { score: 8, priority: "week" })];
    const ranked = rank(items, follows, { ...DEFAULT_ALGORITHM, tastes: { "word:confiance": 2 } }, NOW) as Ranked[];
    for (const r of ranked) expect(r.points).toBeCloseTo(r.why.reduce((n, w) => n + w.points, 0), 5);
    expect(whyLines(ranked[1], follows[0])).toEqual([
      "Tu suis « Teams » (thèmes)",
      "Urgence +1.5 : de cette semaine",
      "Pertinence +2.4 : note 8 dans « Teams »",
      "Mes goûts +1.2 : confiance +2",
      "Fraîcheur +2 : d’aujourd’hui",
      "Diversité -0.8 : Journal déjà 1 fois plus haut",
    ]);
  });

  it("changes in copies: a weight, a taste, a profile", () => {
    const a = withWeight(DEFAULT_ALGORITHM, "fresh", 5);
    expect(a.profiles[0].weights.fresh).toBe(5);
    expect(DEFAULT_ALGORITHM.profiles[0].weights.fresh).toBe(2);
    expect(withTaste(withTaste(a, "k", 9), "j", 1).tastes).toEqual({ k: 5, j: 1 });
    expect(withTaste(withTaste(a, "k", 9), "k", null).tastes).toEqual({});
    const mine = withProfile(a, " À moi ");
    expect(mine).toMatchObject({ active: "À moi", profiles: expect.arrayContaining([expect.objectContaining({ name: "À moi" })]) });
    expect(withProfile(a, "Travail")).toBe(a);
    expect(withoutProfile(mine).active).toBe("Équilibré");
    expect(withoutProfile(only({})).profiles).toHaveLength(1);
  });

  describe("one change kept alone", () => {
    type Algo = Record<string, unknown>;
    const set = (more: Algo) => (algo: Algo) => ({ ...algo, ...more });
    const settle = () => new Promise((r) => setTimeout(r));
    const page = (draft: Algo | null = null) => {
      const it = { saved: { on: true, a: 1 } as Algo, draft, sent: [] as Algo[], refused: 0, answers: [] as ((ok: boolean) => void)[] };
      const keeper = algorithmKeeper({
        saved: () => it.saved, draft: () => it.draft, show: (d: Algo | null) => { it.draft = d; }, failed: () => { it.refused += 1; },
        save: (algo: Algo) => { it.sent.push(algo); return new Promise<void>((yes, no) => it.answers.push((ok) => { if (ok) it.saved = algo; (ok ? yes : no)(undefined as never); })); },
      }) as { alone(change: (algo: Algo) => Algo): Promise<void>; all(): Promise<void>; tried(): Algo | null; cancel(): void };
      return Object.assign(it, { keep: keeper.alone, all: keeper.all, tried: keeper.tried, cancel: keeper.cancel, answer: async (n: number, ok = true) => { await settle(); it.answers[n]!(ok); await settle(); } });
    };

    it("leaves the settings being tried out of what is saved, and goes on trying them", async () => {
      const p = page({ on: true, a: 5 });
      const done = p.keep(set({ on: false }));
      expect(p.draft).toEqual({ on: false, a: 5 });
      await settle();
      p.answers[0]!(true);
      await done;
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 1 }, { on: false, a: 5 }]);
    });

    it("keeps two quick changes, one after the other, and tries nothing afterwards", async () => {
      const p = page();
      void p.keep(set({ alpha: -5 }));
      const done = p.keep(set({ beta: -5 }));
      await settle();
      expect(p.sent).toEqual([{ on: true, a: 1, alpha: -5 }]);
      p.answers[0]!(true);
      await settle();
      p.answers[1]!(true);
      await done;
      expect([p.saved, p.draft]).toEqual([{ on: true, a: 1, alpha: -5, beta: -5 }, null]);
    });

    it("changes the page first, and leaves the change there when it is refused", async () => {
      const p = page();
      const done = p.keep(set({ on: false }));
      expect(p.draft).toEqual({ on: false, a: 1 });
      await settle();
      p.answers[0]!(false);
      await done;
      expect([p.saved.on, p.draft, p.refused]).toEqual([true, { on: false, a: 1 }, 1]);
    });

    it("does not lose « Enregistrer » to the change pressed right after, nor the reverse", async () => {
      const p = page({ on: true, a: 5 });
      void p.all();
      void p.keep(set({ on: false }));
      await p.answer(0);
      await p.answer(1);
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 5 }, null]);
      p.draft = { on: false, a: 7 };
      void p.keep(set({ on: true }));
      void p.all();
      await p.answer(2);
      expect(p.draft).toEqual({ on: true, a: 7 });
      await p.answer(3);
      expect([p.saved, p.draft]).toEqual([{ on: true, a: 7 }, null]);
    });

    it("sends a refused change with the next one, and tries nothing afterwards", async () => {
      const p = page();
      void p.keep(set({ on: false }));
      await p.answer(0, false);
      void p.keep(set({ alpha: -5 }));
      await p.answer(1);
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 1, alpha: -5 }, null]);
    });

    it("forgets a refused change the person cancelled, or took back", async () => {
      const p = page();
      void p.keep(set({ on: false }));
      await p.answer(0, false);
      p.cancel();
      void p.keep(set({ alpha: -5 }));
      await p.answer(1);
      expect([p.saved, p.draft]).toEqual([{ on: true, a: 1, alpha: -5 }, null]);
      void p.keep(set({ on: false }));
      await p.answer(2, false);
      void p.keep(set({ on: true }));
      await p.answer(3);
      expect([p.saved.on, p.draft]).toEqual([true, null]);
    });

    it("does not send a cancelled change with settings tried afterwards, refused before or after « Annuler »", async () => {
      for (const late of [false, true]) {
        const p = page();
        void p.keep(set({ recipe: "b" }));
        if (!late) await p.answer(0, false);
        p.cancel();
        if (late) await p.answer(0, false);
        p.draft = { on: true, a: 9 };
        void p.keep(set({ on: false }));
        await p.answer(1);
        expect([p.saved, p.draft]).toEqual([{ on: false, a: 1 }, { on: false, a: 9 }]);
      }
    });

    it("keeps the newer of two changes when the older is refused while the newer waits", async () => {
      const p = page();
      void p.keep(set({ recipe: "b" }));
      void p.keep(set({ recipe: "c" }));
      await p.answer(0, false);
      void p.keep(set({ on: false }));
      await p.answer(1);
      await p.answer(2);
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 1, recipe: "c" }, null]);
    });

    it("does not bring back a refused change taken back by hand", async () => {
      const p = page();
      void p.keep(set({ recipe: "b" }));
      await p.answer(0, false);
      expect(p.tried()).toBeNull(); // a recipe picked now is kept at once too
      p.draft = { on: true, a: 9 }; // the refused recipe undone in the panel, a slider moved
      void p.keep(set({ on: false }));
      await p.answer(1);
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 1 }, { on: false, a: 9 }]);
    });

    it("does not bring back what « Annuler » dropped while it was being saved", async () => {
      for (const ok of [true, false]) {
        const p = page({ on: true, a: 5 });
        void p.all();
        p.cancel();
        void p.keep(set({ on: false }));
        expect(p.draft).toEqual({ on: false, a: 1 });
        await p.answer(0, ok);
        await p.answer(1);
        expect([p.saved, p.draft]).toEqual([{ on: false, a: 1 }, null]);
      }
    });

    it("keeps the page still when a change is made, undone and made again quickly", async () => {
      const p = page();
      for (const on of [false, true, false]) void p.keep(set({ on }));
      for (const n of [0, 1, 2]) {
        expect(p.draft?.on).toBe(false);
        await p.answer(n);
      }
      expect([p.saved.on, p.draft]).toEqual([false, null]);
    });

    it("does not undo « Enregistrer » pressed twice, the first refused, with the change made meanwhile", async () => {
      const p = page({ on: true, a: 5 });
      void p.all();
      void p.all();
      await p.answer(0, false);
      void p.keep(set({ on: false }));
      await p.answer(1);
      await p.answer(2);
      expect([p.saved, p.draft]).toEqual([{ on: false, a: 5 }, null]);
    });

    it("tells what is being tried from what waits for an answer", async () => {
      const p = page();
      void p.keep(set({ on: false }));
      expect([p.draft !== null, p.tried()]).toEqual([true, null]);
      await p.answer(0);
      p.draft = { a: 1, on: false }; // the same, in another order
      expect(p.tried()).toBeNull();
      p.draft = { on: false, a: 9 };
      expect(p.tried()).toBe(p.draft);
    });
  });

  it("orders the proposals by their strength and the taste for the follow they come from", () => {
    const s = (id: string, followId: string, strength: number) => ({ id, reasons: [{ followId, why: [`why ${id}`], strength }] });
    const list = [s("strong", "a", 10), s("liked", "t", 8)];
    const ids = (tastes: object) => (rankSuggestions(list, [item("x", { seen: true }), item("y", { followId: "a", seen: true })], follows, { ...DEFAULT_ALGORITHM, tastes }) as { suggestion: { id: string }; lines: string[] }[]).map((x) => [x.suggestion.id, x.lines]);
    expect(ids({}).map((x) => x[0])).toEqual(["strong", "liked"]);
    expect(ids({ "follow:t": 4 })).toEqual([["liked", ["why liked", "Ton goût pour « Teams » : +4"]], ["strong", ["why strong"]]]);
  });
});

describe("the algorithm on the server", () => {
  it("takes what the page has, and refuses the rest", () => {
    expect(parseAlgorithm(DEFAULT_ALGORITHM)).toEqual(DEFAULT_ALGORITHM);
    expect((CRITERIA as { key: string; min: number; max: number }[]).map((c) => [c.key, [c.min, c.max]])).toEqual(Object.entries(RANGES));
    expect(parseAlgorithm(null)).toBeNull();
    const a = DEFAULT_ALGORITHM;
    for (const bad of [1, { ...a, on: 1 }, { ...a, profiles: [] }, { ...a, active: "nobody" }, { ...a, tastes: { k: 6 } }, withWeight(a, "fresh", 6), withWeight(a, "fresh", "2"), { ...a, profiles: [a.profiles[0], a.profiles[0]] }]) {
      expect(() => parseAlgorithm(bad)).toThrow(InputError);
    }
  });
});

async function world() {
  let t = Date.parse("2026-12-10T10:00:00Z");
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const [store, sources, reports] = [new Store(db, now), new SourceStore(db, now), new ReportStore(db, now)];
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const follow = await store.createFollow(ALICE, { name: "Teams", category: "theme", kind: null, progress: null, report: { every: "monthly", email: false, notify: false, summary: true } });
  const add = async (id: string) => (await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: id, title: id, detail: "Journal", url: `https://x.example/${id}`, priority: "later", publishedAt: "2026-12-10T00:00:00.000Z" }))!;
  const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, store, sources, reports });
  const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { db, store, sources, reports, follow, add, call, at: (iso: string) => (t = Date.parse(iso)) };
}

describe("what the user says of an item", () => {
  it("is kept, makes it seen, and is taken back", async () => {
    const w = await world();
    const { id } = await w.add("one");
    const rate = async (body: unknown) => (await w.call("PATCH", `/api/items/${id}`, body)).json();
    expect(await rate({ feedback: "useful" })).toMatchObject({ feedback: "useful", seen: true, savedAt: null });
    expect(await rate({ saved: true })).toMatchObject({ feedback: "useful", savedAt: "2026-12-10T10:00:00.000Z" });
    expect(await rate({ feedback: null, saved: false, seen: false })).toMatchObject({ feedback: null, savedAt: null, seen: false });
    for (const bad of [{ feedback: "love" }, { saved: 1 }, {}, null]) expect((await w.call("PATCH", `/api/items/${id}`, bad)).status).toBe(400);
    await rate({ feedback: "not", saved: true });
    expect((await w.call("DELETE", "/api/feedback")).status).toBe(204);
    expect((await w.store.listItems(ALICE))[0]).toMatchObject({ feedback: null, savedAt: expect.any(String) });
  });

  it("weighs in the reports: « pas pour moi » out, « utile » first", async () => {
    const w = await world();
    const [a, b, c] = [await w.add("a"), await w.add("b"), await w.add("c")];
    await w.store.updateItem(ALICE, c.id, { feedback: "not" });
    await w.store.updateItem(ALICE, a.id, { feedback: "useful" });
    const { content } = (await w.reports.buildNow(ALICE, w.follow.id))!;
    expect([content.found, content.favourite!.itemId, content.articles.map((e) => e.itemId)]).toEqual([2, a.id, [b.id]]);
  });

  it("orders a report by the tastes learned, with the algorithm on only", async () => {
    const w = await world();
    const add = async (id: string, title: string, detail: string) => (await w.store.addItem(ALICE, { followId: w.follow.id, source: "rss", externalId: id, title, detail, url: null, priority: "later", publishedAt: id === "z" ? "2026-12-09T00:00:00.000Z" : "2026-12-10T00:00:00.000Z" }))!;
    for (const id of ["a", "b"]) await w.store.updateItem(ALICE, (await add(id, `Mentorat ${id}`, `P${id}`)).id, { feedback: "useful" });
    await add("y", "Autre chose", "Py");
    await add("z", "Le mentorat encore", "Pz");
    const rest = async () => (await w.reports.buildNow(ALICE, w.follow.id))!.content.articles.map((e) => e.title).filter((t) => !/ [ab]$/.test(t));
    expect(await rest()).toEqual(["Autre chose", "Le mentorat encore"]);
    await w.store.updateSettings(ALICE, { algorithm: { ...DEFAULT_ALGORITHM, on: true } });
    expect(await rest()).toEqual(["Le mentorat encore", "Autre chose"]);
  });

  it("goes with the export and fills what a store lacks", async () => {
    const w = await world();
    await w.store.updateItem(ALICE, (await w.add("one")).id, { feedback: "useful", saved: true, seen: true });
    const { files } = exportFiles(await collectExport(w.store, w.sources, ALICE));
    const data = parseExport(files["radar/follows.json"]!, files["radar/history.json"]!);
    await applyRestore(w.db, await planRestore(w.db, BOB, data));
    expect((await w.store.listItems(BOB))[0]).toMatchObject({ feedback: "useful", savedAt: "2026-12-10T10:00:00.000Z" });
    await w.store.forgetFeedback(ALICE);
    await applyRestore(w.db, await planRestore(w.db, ALICE, data));
    expect((await w.store.listItems(ALICE))[0]!.feedback).toBe("useful");
    expect((await planRestore(w.db, ALICE, data)).statements).toEqual([]);
  });
});

describe("the library", () => {
  it("finds what was kept by every word, whatever the accents", () => {
    const items = [item("La sécurité", { savedAt: "2026-12-01" }), item("L'écoute", { savedAt: "2026-12-02" }), item("not kept")];
    const ids = (q?: string) => (libraryView(items, follows, q) as Page[]).map((i) => i.id);
    expect(ids()).toEqual(["L'écoute", "La sécurité"]);
    expect(ids("SECURITE journal")).toEqual(["La sécurité"]);
    expect(ids("securite revue")).toEqual([]);
  });

  it("is an Excel workbook, its cells never a formula", async () => {
    const w = await world();
    await w.store.updateItem(ALICE, (await w.add("=1+1 <b>")).id, { saved: true });
    await w.add("not kept");
    const res = await w.call("GET", "/api/library.xlsx");
    expect(res.headers.get("content-disposition")).toContain("radar-a-garder.xlsx");
    const text = Buffer.from(await res.arrayBuffer()).toString("utf8");
    expect(text.startsWith("PK\u0003\u0004")).toBe(true);
    expect(text).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt;</t></is></c>');
    expect(text).toContain('<c r="D2" s="2"><v>46366</v></c>'); // 2026-12-10
    expect(text).not.toContain("not kept");
    expect(text).not.toContain("<f>");
    expect(Buffer.from(xlsx("x", [{ title: "a", width: 5 }], [["\u0000\ud800é"], [3], [null]])).toString("utf8")).toMatch(/preserve">é<[\s\S]*<v>3<\/v>/);
  });
});

describe("the reports' summary by an AI", () => {
  it("is off unless the host names one", () => {
    expect(aiRunnerFrom({})).toMatchObject({ runner: null });
    expect(aiRunnerFrom({ RADAR_AI: "api" })).toEqual({ runner: null, why: "missing ANTHROPIC_API_KEY" });
    expect(aiRunnerFrom({ RADAR_AI: "api", ANTHROPIC_API_KEY: "invented" }).runner!.name).toBe("api");
    expect(aiRunnerFrom({ RADAR_AI: "claude" }).runner!.name).toBe("claude-cli");
    expect(aiRunnerFrom({ RADAR_AI: "other" }).runner).toBeNull();
  });

  it("opens the report when it answers, and the report does without when it fails", async () => {
    for (const fails of [false, true]) {
      const w = await world();
      await w.add("one");
      w.at("2027-01-01T06:00:00Z");
      const run = vi.fn(async () => {
        if (fails) throw new Error("down");
        return { text: " Deux idées\n<b>. ", truncated: false, modelTierApplied: "default" as const };
      });
      const log = vi.fn();
      const deps = { reports: w.reports, mailer: NO_MAILER, mayMail: () => true, notify: null, summarise: summariser(w.db, { name: "fake", run }), log };
      expect(await buildAndDeliver(deps)).toBe(1);
      expect(run).toHaveBeenCalledTimes(1);
      const [r] = await w.reports.list(ALICE);
      expect(r!.content.summary).toBe(fails ? undefined : "Deux idées <b>.");
      expect(log).toHaveBeenCalledTimes(fails ? 1 : 0);
      if (!fails) expect(reportHtml(r!)).toContain('<p class="ai">Deux idées &lt;b&gt;.</p>');
      expect(summaryPrompt(r!.content)).toContain('"titre":"one"');
    }
    expect(cleanSummary("  ")).toBeNull();
  });
});
