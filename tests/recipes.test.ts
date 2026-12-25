import { describe, expect, it } from "vitest";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { createRadar } from "../src/api/radar.ts";
import { deadlinesIn } from "../src/core/deadlines.ts";
import { runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { newsSearch, planRecipe } from "../src/core/recipes.ts";
import { scoreOf } from "../src/core/relevance.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { daysLeft, deadlinesView, recipeBody } from "../web/recipes.js";

const NOW = new Date(2026, 11, 26, 10, 0);
const dates = (...lines: string[]) => deadlinesIn(lines, NOW).map((d) => d.date);

describe("the limits written on a page", () => {
  it("reads the French ways to write a date", () => {
    expect(dates("Dépôt avant le 30 juin 2027")).toEqual(["2027-06-30"]);
    expect(dates("Clôture des candidatures : 15/05/2027")).toEqual(["2027-05-15"]);
    expect(dates("Date limite : 2027-03-01")).toEqual(["2027-03-01"]);
    expect(dates("Inscriptions jusqu’au 1er août 2027 à 18 h")).toEqual(["2027-08-01"]);
  });

  it("takes the date that ends, not the one that starts nor the results'", () => {
    expect(dates("Dépôt du 1er mars au 30 avril 2027")).toEqual(["2027-04-30"]);
    expect(dates("Candidature avant le 30 juin 2027, résultats le 15 septembre 2027")).toEqual(["2027-06-30"]);
  });

  it("takes a date without its year only for the coming months", () => {
    expect(dates("Dossier à déposer avant le 15 mars")).toEqual(["2027-03-15"]);
    expect(dates("Dossier à déposer avant le 15 septembre")).toEqual([]);
  });

  it("leaves out what is past, what sets no limit and what is no date", () => {
    expect(dates("Dépôt avant le 30 juin 2025", "Publié le 12 janvier 2027", "Inscription avant le 31 février 2027", "Dépôt des dossiers : 30 marsouins")).toEqual([]);
    expect(dates("Dépôt avant le 26 décembre 2026")).toEqual(["2026-12-26"]);
  });

  it("reads a date alone on its line with the words above, soonest first", () => {
    expect(deadlinesIn(["Clôture le 2 mai 2027", "Date limite de dépôt", "Vendredi 30 avril 2027", "12 mai 2027"], NOW)).toEqual([
      { date: "2027-04-30", line: "Date limite de dépôt Vendredi 30 avril 2027" },
      { date: "2027-05-02", line: "Clôture le 2 mai 2027" },
    ]);
  });
});

describe("the guided recipes", () => {
  it("follows a company's news that matter, its pages apart", () => {
    const plan = planRecipe({ recipe: "entreprise", name: ' Lumen "Atelier" ', precision: "éclairage", pages: ["https://lumen.example/presse", "https://lumen.example/presse"] });
    expect(plan.map((p) => [p.name, p.sources.length, Boolean(p.relevance), p.report?.every])).toEqual([
      ["Lumen Atelier", 1, true, "monthly"],
      ["Lumen Atelier · ses pages", 1, false, undefined],
    ]);
    expect(new URL(plan[0]!.sources[0]!.ref).searchParams.get("q")).toBe('"Lumen Atelier" éclairage when:30d');
    const r = plan[0]!.relevance!;
    const kept = (title: string) => scoreOf(r, title) >= r.minimum;
    expect(kept("Lumen Atelier recrute 40 personnes à Lille")).toBe(true);
    expect(kept("Une nouvelle directrice chez Lumen Atelier")).toBe(true);
    expect(kept("On a testé la lampe de Lumen Atelier")).toBe(false);
    expect(kept("Bon plan : Lumen Atelier ouvre ses soldes")).toBe(false);
    expect(kept("Un concurrent recrute 40 personnes")).toBe(false);
  });

  it("follows a subject's rights, grants and calls", () => {
    const [p] = planRecipe({ recipe: "droits", name: "jardin partagé" });
    expect(p!.sources[0]!.ref).toBe(newsSearch('"jardin partagé" (aide OR loi OR décret OR formation OR "appel à projets" OR "date limite")'));
    expect(scoreOf(p!.relevance!, "Appel à projets : un jardin partagé par quartier")).toBeGreaterThanOrEqual(5);
    const own = planRecipe({ recipe: "droits", name: "Formation professionnelle" })[0]!.relevance!;
    expect(scoreOf(own, "Formation professionnelle : 65 lauréats récompensés")).toBeLessThan(own.minimum);
    expect(scoreOf(own, "Formation professionnelle : le décret est paru")).toBeGreaterThanOrEqual(own.minimum);
  });

  it("refuses an unknown recipe, no name, too many pages", () => {
    for (const bad of [{ recipe: "x", name: "a" }, { recipe: "droits" }, { recipe: "droits", name: " " }, { recipe: "droits", name: "a", pages: Array(6).fill("https://a.example") }, { recipe: "droits", name: "a", pages: "x" }]) {
      expect(() => planRecipe(bad)).toThrow(InputError);
    }
  });

  it("is added once by the API, nothing written on a bad address, and gives the limits of its pages to its user only", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
    const sources = new SourceStore(db);
    const as = (userId: string) => createRadar({ db, auth: { mode: "local", userId }, sources });
    const add = (body: unknown) => as(ALICE).request("/api/recipes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const url = "https://town.example/appels";
    expect((await add({ recipe: "droits", name: "Jardin", pages: [url, "ftp://x"] })).status).toBe(400);
    expect(await store.listFollows(ALICE)).toEqual([]);
    const first = await add({ recipe: "droits", name: "Jardin", pages: [url] });
    expect([first.status, ((await first.json()) as { added: number }).added]).toEqual([201, 2]);
    expect(((await (await add({ recipe: "droits", name: "Jardin", pages: [url] })).json()) as { added: number }).added).toBe(0);
    expect(await store.listFollows(ALICE)).toHaveLength(2);

    const year = new Date().getFullYear() + 1;
    const feed = '<rss version="2.0"><channel><title>x</title></channel></rss>';
    const fetch = (async (u: string) =>
      String(u).endsWith("/robots.txt") ? new Response("") : String(u) === url ? new Response(`<title>Appels</title><main><p>Dossiers pour les jardins partagés de la ville</p><p>Dépôt avant le 30 juin ${year}</p></main>`) : new Response(feed)) as typeof globalThis.fetch;
    expect((await runIngest({ sink: sources.sink(), adapters: adaptersFor({}), fetch })).failed).toEqual([]);
    const due = (await (await as(ALICE).request("/api/deadlines")).json()) as unknown[];
    expect(due).toEqual([expect.objectContaining({ date: `${year}-06-30`, title: `Dépôt avant le 30 juin ${year}`, detail: "Appels", url, followName: "Jardin · ses pages" })]);
    expect(await (await as(BOB).request("/api/deadlines")).json()).toEqual([]);
  });
});

describe("the page's part", () => {
  it("sends the form's lines as addresses", () => {
    expect(recipeBody("droits", { name: " a ", precision: "", pages: " https://a.example \n\n" })).toEqual({ recipe: "droits", name: "a", precision: "", pages: ["https://a.example"] });
  });

  it("shows the soonest dates, escaped, with the days left", () => {
    expect([daysLeft("2026-12-26", NOW), daysLeft("2026-12-27", NOW), daysLeft("2027-01-05", NOW)]).toEqual(["aujourd’hui", "demain", "dans 10 jours"]);
    expect(deadlinesView([])).toBe("");
    const list = [1, 2, 3, 4].map((n) => ({ date: `2027-01-0${n}`, title: `<b>${n}`, url: "https://a.example", followName: "F" }));
    const html = deadlinesView(list, NOW);
    expect(html).toContain("&lt;b&gt;1");
    expect(html).toContain("1 janvier 2027 · F");
    expect(html).toContain("Voir la suite (1)");
    expect(deadlinesView(list, NOW, true)).toContain("&lt;b&gt;4");
  });
});
