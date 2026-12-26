import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { amountOf, offerOf, price } from "../src/sources/price.ts";
import { addMonths, dayFrom, nextRenewal, renewal } from "../src/sources/renewal.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { recipeBody } from "../web/recipes.js";

const URL_ = "https://shop.example/casque";
const ld = (data: unknown) => `<title>Shop</title><script type="application/ld+json">${JSON.stringify(data)}</script>`;
const product = (p: number | string, more = {}) => ld({ "@context": "https://schema.org", "@graph": [{ "@type": "BreadcrumbList" }, { "@type": "Product", name: "Casque", offers: { "@type": "Offer", price: p, priceCurrency: "EUR" }, ...more }, { "@type": "Product", name: "Autre", offers: { price: 1 } }] });

describe("a product's price", () => {
  it("is read as shops write it", () => {
    expect(["1 299,90 €", "1,299.90", "1.299", "79,9", 12.5, "0", "gratuit", null].map(amountOf)).toEqual([1299.9, 1299.9, 1299, 79.9, 12.5, null, null, null]);
    expect(offerOf(product("99.90"))).toEqual({ name: "Casque", price: 99.9, currency: "EUR" });
    expect(offerOf(ld([{ "@type": ["Product", "Thing"], name: "A", offers: { "@type": "AggregateOffer", lowPrice: 5, highPrice: 9, priceCurrency: "CHF" } }]))).toEqual({ name: "A", price: 5, currency: "CHF" });
    expect(offerOf(ld({ "@type": "ProductGroup", name: "B", hasVariant: [{ offers: { price: 9 } }, { offers: [{ priceSpecification: { price: 7, priceCurrency: "EUR" } }] }] }))).toMatchObject({ name: "B", price: 7 });
    expect(offerOf('<meta property="og:title" content="C"><meta property="product:price:amount" content="12,00">')).toEqual({ name: "C", price: 12, currency: "EUR" });
    expect(offerOf('<script type="application/ld+json">{oops</script><p>Seulement 12 €</p>')).toBeNull();
  });

  const shop = (html: () => string, robots = "") => (async (u: string) => new Response(String(u).endsWith("/robots.txt") ? robots : html())) as typeof globalThis.fetch;
  const check = async (prices: number[], settings = {}) => {
    let cursor: string | null = null;
    const told: (string | undefined)[][] = [];
    for (const [i, p] of prices.entries()) {
      const r = await price.fetch({ ref: URL_, settings, cursor, fetch: shop(() => product(p)), now: new Date(Date.UTC(2026, 11, 1 + i)) });
      cursor = r.cursor!;
      told.push(r.entries.map((e) => `${e.kind} | ${e.title} | ${e.detail}`));
    }
    return told;
  };

  it("is told when it goes down, not up nor by a cent", async () => {
    expect(await check([100, 99.5, 120, 90, 90])).toEqual([[], [], [], ["announcement | Casque : 90,00 € | au lieu de 120,00 € (−25 %) · shop.example"], []]);
  });

  it("with a price to wait for, is told under it only, once, and from the first check", async () => {
    expect(await check([100, 90, 80, 80, 100, 79], { target: "80" })).toEqual([[], [], ["alert | Casque : 80,00 € | au lieu de 90,00 € (−11 %) · sous ton prix de 80,00 € · shop.example"], [], [], ["alert | Casque : 79,00 € | au lieu de 100,00 € (−21 %) · sous ton prix de 80,00 € · shop.example"]]);
    expect((await check([70], { target: "80" }))[0]).toEqual(["alert | Casque : 70,00 € | sous ton prix de 80,00 € · shop.example"]);
  });

  it("fails clearly", async () => {
    const at = (fetch: typeof globalThis.fetch) => price.fetch({ ref: URL_, settings: {}, cursor: null, fetch, now: new Date() });
    await expect(at(shop(() => "<p>12 €</p>"))).rejects.toThrow(/does not write its price/);
    await expect(at(shop(() => product(1), "User-agent: *\nDisallow: /"))).rejects.toThrow(/robots.txt disallows/);
    expect(() => price.normalise(URL_, { target: "cher" })).toThrow(InputError);
    expect(price.normalise(URL_, { target: "79,90 €" }).settings).toEqual({ target: "79.9" });
  });
});

describe("a subscription", () => {
  it("counts its months and its notice", () => {
    expect([dayFrom("1/3/2027"), dayFrom("2027-03-01")]).toEqual(["2027-03-01", "2027-03-01"]);
    for (const bad of ["31/02/2027", "demain", null]) expect(() => dayFrom(bad)).toThrow(InputError);
    expect([addMonths("2027-01-31", 1), addMonths("2028-02-29", 12), addMonths("2026-11-15", 3)]).toEqual(["2027-02-28", "2029-02-28", "2027-02-15"]);
    expect(nextRenewal("2027-03-01", 12, 30, "2026-12-26")).toEqual({ renewal: "2027-03-01", last: "2027-01-29" });
    expect(nextRenewal("2027-03-01", 12, 30, "2027-01-30")).toEqual({ renewal: "2028-03-01", last: "2028-01-30" });
    expect(nextRenewal("2026-12-31", 1, 0, "2026-12-26").last).toBe("2026-12-30");
  });

  it("is told two weeks before its last day, never each month", async () => {
    const at = (now: Date, s: object) => renewal.fetch({ ref: "Salle", settings: renewal.normalise("Salle", { date: "01/03/2027", ...s }).settings, cursor: null, fetch, now });
    expect((await at(new Date(2027, 0, 14), { notice: "30" })).entries).toEqual([]);
    const r = await at(new Date(2027, 0, 15, 10), { notice: "30", price: "35 € par mois" });
    expect(r.entries).toEqual([expect.objectContaining({ kind: "alert", title: "Salle : se renouvelle le 1er mars 2027", detail: "35 € par mois · dernier jour pour résilier : 29 janvier 2027" })]);
    expect(r.upcoming).toEqual([expect.objectContaining({ externalId: expect.stringMatching(/^renewal:due:2027-01-29:/), title: "Dernier jour pour résilier : Salle" })]);
    expect((await at(new Date(2027, 1, 27), { every: "1" })).entries).toEqual([]);
  });
});

describe("the recipes of one's money", () => {
  it("follow a product, a property, and put the subscriptions together", () => {
    expect(planRecipe(recipeBody("prix", { name: "Casque", pages: `${URL_}\n`, target: "80" }))).toEqual([{ name: "Casque", relevance: null, report: null, sources: [{ source: "price", ref: URL_, settings: { target: "80" } }] }]);
    expect(planRecipe(recipeBody("bien", { name: "Un studio", pages: "https://agence.example/ventes" }))[0]!.sources).toEqual([{ source: "page", ref: "https://agence.example/ventes" }]);
    expect(planRecipe(recipeBody("abonnement", { name: "Salle", date: "2027-03-01" }))[0]).toMatchObject({ name: "Mes abonnements", sources: [{ source: "renewal", ref: "Salle" }] });
    expect(() => planRecipe({ recipe: "prix", name: "Casque" })).toThrow(InputError);
  });

  it("put the last day to cancel among the dates not to miss, and an early renewal in the feed at once", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    const sources = new SourceStore(db);
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, sources });
    const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const add = (name: string, date: string) => app.request("/api/recipes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(recipeBody("abonnement", { name, date })) });
    expect((await add("Salle", day)).status).toBe(201);
    expect((await add("Journal", "x")).status).toBe(400);
    expect((await runIngest({ sink: sources.sink(), adapters: adaptersFor({}) })).failed).toEqual([]);
    expect(await (await app.request("/api/deadlines")).json()).toEqual([expect.objectContaining({ title: "Dernier jour pour résilier : Salle", followName: "Mes abonnements" })]);
    expect((await store.listItems(ALICE)).map((i) => [i.priority, i.seen])).toEqual([["now", false]]);
  });
});
