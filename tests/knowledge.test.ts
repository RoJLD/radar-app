import { describe, expect, it } from "vitest";
import { InputError } from "../src/core/model.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { arxiv, arxivQuery, bnf, bnfQuery, hal, halQuery, wordsOf } from "../src/sources/knowledge.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { recipeBody } from "../web/recipes.js";

const NOW = new Date("2026-12-26T10:00:00Z");
const answering = (body: string, status = 200) => {
  const calls: URL[] = [];
  return { calls, fetch: (async (u: string) => (calls.push(new URL(u)), new Response(body, { status }))) as typeof globalThis.fetch };
};
const ctx = (fetch: typeof globalThis.fetch, cursor: string | null = null, now = NOW) => ({ ref: "management, encadrement", settings: { with: "équipe" }, cursor, fetch, now });

const HAL = JSON.stringify({ response: { docs: [{ halId_s: "tel-1", title_s: ["Encadrer <i>à distance</i>", "Managing"], authFullName_s: ["A. Un", "B. Deux", "C. Trois", "D. Quatre"], uri_s: "https://theses.hal.science/tel-1v1", docType_s: "THESE", submittedDate_tdate: "2026-12-16T01:04:15Z", abstract_s: ["Une étude."] }, { halId_s: "x" }] } });
const ARXIV = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2612.00001v2</id><title>Teams\n  &amp; tools</title><published>2026-12-18T19:49:57Z</published><summary>About teams.</summary><author><name>A. Un</name></author></entry></feed>`;
const record = (ark: string, title: string, day: string) =>
  `<srw:record><srw:recordData><oai_dc:dc xmlns:dc="d"><dc:title>${title}</dc:title><dc:creator>Un, Alice (1970-....). Auteur du texte</dc:creator><dc:publisher>Éditions du Test (Paris)</dc:publisher><dc:date>2026</dc:date></oai_dc:dc></srw:recordData><srw:recordIdentifier>${ark}</srw:recordIdentifier><srw:extraRecordData><ixm:attr name="CreationDate">${day}</ixm:attr><ixm:attr name="LastModificationDate">20261201</ixm:attr></srw:extraRecordData></srw:record>`;
const BNF = `<srw:searchRetrieveResponse><srw:records>${record("ark:/12148/cb1", "L'ancien / Alice Un", "20260212")}${record("ark:/12148/cb2", "Le récent : essai / Alice Un ; préface", "20261110")}</srw:records></srw:searchRetrieveResponse>`;

describe("a search of studies and books", () => {
  it("takes words, never an operator", () => {
    expect(wordsOf(' management , "a" OR title:(x*), management', "ref")).toEqual(["management", "a OR title x"]);
    for (const bad of ["", ",", "x", Array(9).fill(0).map((_, i) => `mot${i}`).join(",")]) expect(() => hal.normalise(bad, {})).toThrow(InputError);
    expect(hal.normalise("management,équipe", { with: "" })).toEqual({ ref: "management, équipe", settings: {} });
    expect(halQuery(["a b"], ["c"])).toBe('(title_t:"a b") AND (title_t:"c" OR abstract_t:"c")');
    expect(arxivQuery(["a", "b"], [])).toBe('(ti:"a" OR ti:"b")');
    expect(bnfQuery(["a"], [], 2026)).toBe('(bib.title all "a" or bib.subject all "a") and bib.publicationdate >= "2026" and bib.recordtype any "mon"');
  });

  it("reads HAL's documents", async () => {
    const { fetch, calls } = answering(HAL);
    expect((await hal.fetch(ctx(fetch))).entries).toEqual([{ externalId: "hal:tel-1", kind: "article", title: "Encadrer à distance", detail: "Thèse · A. Un, B. Deux et 2 autres · HAL", url: "https://theses.hal.science/tel-1v1", publishedAt: "2026-12-16T01:04:15Z", summary: "Une étude." }]);
    expect(calls[0]!.searchParams.get("q")).toContain('title_t:"encadrement"');
  });

  it("reads arXiv's preprints, whatever their version", async () => {
    expect((await arxiv.fetch(ctx(answering(ARXIV).fetch))).entries).toEqual([{ externalId: "arxiv:2612.00001", kind: "article", title: "Teams & tools", detail: "Prépublication · A. Un · arXiv", url: "https://arxiv.org/abs/2612.00001", publishedAt: "2026-12-18T19:49:57Z", summary: "About teams." }]);
  });

  it("reads the BnF's books, the last catalogued first", async () => {
    const { fetch, calls } = answering(BNF);
    const { entries } = await bnf.fetch(ctx(fetch));
    expect(entries.map((e) => e.title)).toEqual(["Le récent : essai", "L'ancien"]);
    expect(entries[0]).toEqual({ externalId: "bnf:ark:/12148/cb2", kind: "release", title: "Le récent : essai", detail: "Livre · Alice Un · Éditions du Test · 2026", url: "https://catalogue.bnf.fr/ark:/12148/cb2", publishedAt: "2026-11-10T00:00:00.000Z" });
    await bnf.fetch(ctx(fetch, null, new Date("2027-02-01T00:00:00Z")));
    expect(calls[1]!.searchParams.get("query")).toContain('>= "2026"');
  });

  it("asks once a day, and says clearly what failed", async () => {
    const { fetch, calls } = answering(HAL);
    const { cursor } = await hal.fetch(ctx(fetch));
    expect(await hal.fetch(ctx(fetch, cursor!, new Date(NOW.getTime() + 3 * 3_600_000)))).toEqual({ entries: [], cursor });
    expect(calls).toHaveLength(1);
    await hal.fetch(ctx(fetch, cursor!, new Date(NOW.getTime() + 24 * 3_600_000)));
    expect(calls).toHaveLength(2);
    await expect(hal.fetch(ctx(answering("", 429).fetch))).rejects.toThrow(/HAL answered HTTP 429/);
    await expect(hal.fetch(ctx(answering("<html>").fetch))).rejects.toThrow(/did not answer with a list/);
    await expect(bnf.fetch(ctx(answering("<html/>").fetch))).rejects.toThrow(/did not answer with its records/);
  });

  it("is one follow by the recipe, arXiv with English words only", () => {
    const plan = (english: string) => planRecipe(recipeBody("savoir", { name: "Management", about: "management", on: "équipe", english }))[0]!;
    expect(plan("").sources).toEqual([{ source: "hal", ref: "management", settings: { with: "équipe" } }, { source: "bnf", ref: "management", settings: { with: "équipe" } }]);
    expect(plan("leadership").sources[2]).toEqual({ source: "arxiv", ref: "leadership" });
  });
});
