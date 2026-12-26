import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { signalRoutes } from "../src/api/signals.ts";
import { debatesOf, figuresLine, figuresOf, sideOf } from "../src/core/debates.ts";
import type { Item } from "../src/core/model.ts";
import { reportHtml, reportText } from "../src/core/report-html.ts";
import { summaryPrompt } from "../src/core/report-summary.ts";
import { DEFAULT_SIGNALS } from "../src/core/signals.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { debatesView } from "../web/signals.js";
// @ts-expect-error the page's modules are plain JavaScript
import { storyLine } from "../web/stories.js";

const NOW = new Date("2026-12-20T12:00:00.000Z");
let n = 0;
const item = (title: string, detail: string, extra: Partial<Item> = {}): Item => ({
  id: `i${++n}`, followId: "f", source: "rss", externalId: `x${n}`, title, detail, url: `https://a.example/${n}`, audioUrl: null, minutes: null,
  publishedAt: "2026-12-18T08:00:00.000Z", priority: "week", score: 5, feedback: null, savedAt: null, seen: false, seenAt: null, createdAt: "2026-12-18T09:00:00.000Z", ...extra,
});
const lines = (...titles: string[]) => figuresOf(titles.map((t, i) => item(t, `M${i}`))).map(figuresLine);
const [A, B] = ["Lumen ferme son usine de Verdal et supprime 1 300 postes", "Usine de Verdal : Lumen annonce la fermeture et 1450 postes supprimés"];
const [PRO, CON] = ["Le compost améliore la terre, selon une étude", "Le compost, un danger pour les semis"];

describe("the figures of one fact", () => {
  it("are told when two publishers give different ones for one thing", () => {
    expect(lines(A, B)).toEqual(["1\u202f300\u00a0postes (M0), 1\u202f450\u00a0postes (M1)"]);
    expect(lines("Hausse de 4.5 %", "Hausse de 5 % du prix")).toEqual(["4,5\u00a0% (M0), 5\u00a0% (M1)"]);
  });

  it("are left alone when they agree, are dates, or one title gives several", () => {
    for (const same of [["300 postes", "300 postes supprimés"], ["Le 12 décembre", "Le 13 décembre"], ["En 3 ans", "En 5 ans"], ["300 postes, dont 120 postes à Verdal", "450 postes"], ["300 postes", "2 usines"]]) expect(lines(...same)).toEqual([]);
    expect(figuresOf([item("300 postes", "M"), item("450 postes", "M")])).toEqual([]);
  });
});

describe("the opposite views", () => {
  it("are read from a title's words, but in a question, a negation or both at once", () => {
    expect([PRO, CON, "Le paillage nuit aux limaces", "Éloge du paillage"].map(sideOf)).toEqual(["for", "against", "against", "for"]);
    for (const t of ["Le compost améliore-t-il la terre ?", "Le compost n’améliore pas la terre", "Compost : atouts et limites", "Le compost au jardin"]) expect(sideOf(t), t).toBeNull();
  });

  it("need one subject and two publishers", () => {
    const [p, c] = [item(PRO, "A"), item(CON, "B")];
    expect(debatesOf([p, c], ["compost", "semis"])).toEqual([{ subject: "compost", for: [p], against: [c] }]);
    expect(debatesOf([p, c], [], [{ key: "compos", term: "Compost" }])[0]!.subject).toBe("Compost");
    expect(debatesOf([p, c], ["terre"])).toEqual([]);
    expect(debatesOf([p, item(CON, "A")], ["compost"])).toEqual([]);
    expect(debatesOf([p, item(CON, "B", { feedback: "not" })], ["compost"])).toEqual([]);
  });
});

describe("where the sources do not agree, given", () => {
  it("by the API, the page and a report", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db, () => NOW);
    await store.ensureUser(ALICE, "Alice");
    const f = await store.createFollow(ALICE, { name: "Jardins", category: "theme", kind: null, progress: null, relevance: { topics: ["compost"], context: [], excluded: [], minimum: 1 }, report: { every: "monthly", email: false, notify: false, summary: false } });
    const noise = ["Le potager en hiver", "Tailler ses rosiers", "Un balcon fleuri", "Jardiner avec les enfants", "La serre idéale"];
    for (const [i, title] of [A, B, PRO, CON, ...noise].entries()) await store.addItem(ALICE, { followId: f.id, source: "rss", externalId: `${i}`, title, detail: `<M${i}>`, url: `https://a.example/${i}`, priority: "week", publishedAt: `2026-12-18T08:0${i}:00.000Z` });
    const answer = (await (await signalRoutes({ signedIn: async () => ALICE, store, settings: () => DEFAULT_SIGNALS, now: () => NOW }).request("/api/signals")).json()) as { contested: { figures: string[] }[] };
    expect(answer).toMatchObject({ contested: [{ disputed: false, figures: [expect.stringContaining("postes")] }], debates: [{ subject: "compost", for: [expect.any(String)], against: [expect.any(String)] }] });
    const html = debatesView(answer, await store.listItems(ALICE));
    expect(html).toContain("Les chiffres diffèrent : 1\u202f300\u00a0postes (&lt;M0&gt;)");
    expect(html.indexOf(PRO)).toBeLessThan(html.indexOf(CON));
    expect(debatesView({ contested: [], debates: [] }, [])).toBe("");
    expect(storyLine({ others: [], publishers: ["a", "b"], disputed: false, figures: ["<x>"] })).toContain('les chiffres diffèrent</summary><p class="tag">&lt;x&gt;</p>');

    const r = (await new ReportStore(db, () => NOW).buildNow(ALICE, f.id))!;
    expect(r.content.debates).toEqual([{ subject: "compost", for: { title: PRO, url: "https://a.example/2", detail: "<M2>" }, against: { title: CON, url: "https://a.example/3", detail: "<M3>" } }]);
    expect(r.content.told![0]!.figures).toHaveLength(1);
    expect(reportHtml(r)).toContain("Plutôt contre : <a href");
    expect(reportHtml(r)).not.toContain("<M");
    expect(reportText(r)).toContain("Avis opposés\n- compost : «");
    expect(reportText(r)).toContain("(2 médias, à vérifier)");
    expect(summaryPrompt(r.content)).toContain("sans prendre parti");
  });
});
