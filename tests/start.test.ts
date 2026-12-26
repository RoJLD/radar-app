import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { parsePacks } from "../src/core/packs.ts";
import { RECIPES } from "../src/core/recipes.ts";
import { scoreOf } from "../src/core/relevance.ts";
import { TRADES } from "../src/core/trades.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { IDEAS, startShown, startView, tradesToAdd } from "../web/start.js";
// @ts-expect-error the page's modules are plain JavaScript
import { packsToAdd } from "../web/logic.js";

describe("the recipes by trade", () => {
  it("are whole themes, on public feeds and never on Google News", () => {
    expect(parsePacks(TRADES)).toHaveLength(4);
    for (const t of TRADES) for (const f of t.feeds) expect(f).toMatch(/^https:\/\/(?!news\.google\.)/);
  });

  it("keep what speaks of the trade", () => {
    const keeps = (id: string, title: string) => {
      const r = TRADES.find((t) => t.id === `metier-${id}`)!.relevance;
      return scoreOf(r, title) >= r.minimum;
    };
    expect(keeps("manager", "Télétravail : ce que dit le nouvel accord")).toBe(true);
    expect(keeps("rh", "Arrêt maladie : ce qui change au 1er janvier")).toBe(true);
    expect(keeps("enseignant", "Harcèlement à l’école : un nouveau protocole")).toBe(true);
    expect(keeps("artisan", "Facturation électronique : le calendrier")).toBe(true);
    for (const id of ["manager", "rh", "enseignant", "artisan"]) expect(keeps(id, "Permis bateau : comment l’obtenir ?")).toBe(false);
  });

  it("are offered by every host, and added in one go", async () => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const sources = new SourceStore(db);
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, sources });
    const packs = (await (await app.request("/api/packs")).json()) as { id: string; name: string; trade: boolean }[];
    expect(packs.map((p) => p.trade)).toEqual([true, true, true, true]);
    const r = await app.request("/api/packs/metier-rh", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const { follow, added } = (await r.json()) as { follow: { id: string; name: string; category: string }; added: number };
    expect([r.status, added, (await sources.list(ALICE, follow.id)).length]).toEqual([201, 4, 4]);
    expect(tradesToAdd(packs, [follow]).map((p: { id: string }) => p.id)).toEqual(["metier-manager", "metier-enseignant", "metier-artisan"]);
    expect(packsToAdd(packs, [])).toEqual([]);
  });
});

describe("the first start", () => {
  it("shows while nothing is followed, then until its end", () => {
    const at = (more: object) => startShown({ step: 1, follows: [], offline: false, done: false, ...more });
    expect([at({}), at({ follows: [{}] }), at({ step: 2, follows: [{}] }), at({ done: true }), at({ offline: true })]).toEqual([true, false, true, false, false]);
  });

  it("offers the trades, escaped, then recipes that exist", () => {
    expect(startView(1, [{ id: "a", name: "Mon métier : <b>", description: "x", trade: true }, { id: "own", name: "Own", description: "y" }])).toContain("&lt;b&gt;");
    expect(startView(1, [{ id: "own", name: "Own", description: "y" }])).not.toContain("Own");
    for (const i of IDEAS as { recipe: string }[]) expect(RECIPES).toContain(i.recipe);
    expect(startView(3, [])).toContain("Voir mon fil");
  });
});
