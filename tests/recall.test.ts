// Asking one's own watch: the question read by rules, the sources found, the AI's answer held to them, and the page's
// view. No network, no AI; invented articles.
import { AiError } from "@hub/web-kit/ai";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { answerPrompt, parseQuestion, periodIn, readAnswer, recall, type Answer, type Recall, type RecallItem } from "../src/core/recall.ts";
import { answerer } from "../src/node/ai.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { answerHtml, recallView, understood } from "../web/recall.js";

const NOW = new Date("2026-12-26T10:00:00Z"); // a Saturday
const ask = (q: string, scope?: string) => parseQuestion(q, scope, NOW);

let n = 0;
const item = (more: Partial<RecallItem>): RecallItem => ({
  id: `i${++n}`, followId: "f", source: "rss", externalId: `e${n}`, title: "Un titre", detail: "Le Journal", url: `https://x.example/${n}`, audioUrl: null,
  publishedAt: "2026-06-01T08:00:00.000Z", priority: "later", score: null, feedback: null, savedAt: null, minutes: null, seen: true, seenAt: "2026-06-02T08:00:00.000Z",
  createdAt: "2026-06-01T09:00:00.000Z", summary: "", follow: "Travail", ...more,
});

describe("a question", () => {
  it("gives its words, its period and where to look", () => {
    expect(ask("Qu’ai-je lu sur le feedback cette année ?")).toEqual({
      words: ["feedback"], scope: "mine",
      period: { start: "2025-12-31T23:00:00.000Z", end: "2026-12-31T23:00:00.000Z", label: "cette annee" },
    });
    expect(ask("Que disent mes articles de l'IA et du rôle des managers ?").words).toEqual(["ia", "role", "managers"]);
    expect(ask("Qu'est-ce que j'ai gardé sur la délégation ?")).toMatchObject({ words: ["delegation"], scope: "saved", period: null });
    expect(ask("La garde d'enfants").scope).toBe("mine");
    expect(ask("ce que j'ai gardé", "all").scope).toBe("all");
    expect(ask("Qu'ai-je lu cette semaine ?").words).toEqual([]);
  });

  it("reads the periods in the calendar of Paris", () => {
    const days = (q: string) => {
      const p = periodIn(q, NOW).period;
      return p && [p.start, p.end].map((d) => new Date(Date.parse(d) + 7_200_000).toISOString().slice(0, 10)).join(" ");
    };
    expect(days("cette semaine")).toBe("2026-12-21 2026-12-28");
    expect(days("la semaine derniere")).toBe("2026-12-14 2026-12-21");
    expect(days("le mois dernier")).toBe("2026-11-01 2026-12-01");
    expect(days("l'an dernier")).toBe("2025-01-01 2026-01-01");
    expect(days("en mars")).toBe("2026-03-01 2026-04-01");
    expect(days("en mars 2025")).toBe("2025-03-01 2025-04-01");
    expect(days("depuis septembre")).toBe("2026-09-01 2026-12-27");
    expect(days("ces trois derniers mois")).toBe("2026-09-26 2026-12-27");
    expect(days("les 10 derniers jours")).toBe("2026-12-16 2026-12-27");
    expect(days("en 2024")).toBe("2024-01-01 2025-01-01");
    expect(days("la loi de 2024")).toBeNull();
    expect(periodIn("en mars", new Date("2026-02-01T10:00:00Z")).period?.start).toBe("2025-02-28T23:00:00.000Z");
  });

  it("is refused empty, too long or with an unknown scope", () => {
    expect(() => ask("  ")).toThrow("q must be");
    expect(() => ask("a".repeat(301))).toThrow("q must be");
    expect(() => ask("feedback", "other")).toThrow("scope must be");
  });
});

describe("the sources found", () => {
  const items = [
    item({ id: "title", title: "Le feedback, mode d’emploi" }),
    item({ id: "summary", title: "Conduire une réunion", summary: `${"Des mots avant. ".repeat(30)}Le feedback vient à la fin. ${"Des mots après. ".repeat(30)}` }),
    item({ id: "kept", title: "Feedbacks entre pairs", seen: false, seenAt: null, savedAt: "2026-07-01T00:00:00.000Z" }),
    item({ id: "baseline", title: "Le feedback d’avant", seenAt: null }),
    item({ id: "not", title: "Le feedback, encore", feedback: "not" }),
    item({ id: "useful", title: "Un feedback utile", feedback: "useful", seenAt: null }),
    item({ id: "old", title: "Le feedback en 2025", seenAt: "2025-05-01T00:00:00.000Z" }),
    item({ id: "other", title: "Le budget" }),
  ];
  const ids = (r: Recall) => r.sources.map((s) => s.id);

  it("are what was read or kept, the title first; what Radar only recorded as seen is not read", () => {
    const r = recall(items, ask("feedback cette année"));
    expect(ids(r)).toEqual(["kept", "title", "summary"]);
    expect(r).toMatchObject({ total: 3, undated: 1, missing: [] });
    expect(ids(recall(items, ask("feedback", "saved")))).toEqual(["kept"]);
    expect(ids(recall(items, ask("feedback", "all")))).toHaveLength(7);
    expect(recall(items, ask("feedback")).elsewhere).toBe(2);
    expect(r.sources[2]!.excerpt).toMatch(/^….*Le feedback vient à la fin.*…$/);
    expect(r.sources[2]!.excerpt.length).toBeLessThan(300);
  });

  it("hold at least half of what the question asks, a word nobody wrote aside", () => {
    const r = recall(items, ask("le feedback et la zoologie"));
    expect(r.missing).toEqual(["zoologie"]);
    expect(r.total).toBe(5);
    expect(recall(items, ask("zoologie"))).toMatchObject({ total: 0, elsewhere: 0 });
  });

  it("match a short word whole and a long one by its start", () => {
    const list = [item({ id: "ia", title: "Les IA au travail" }), item({ id: "no", title: "Le diagnostic social" }), item({ id: "m", title: "Le management" })];
    expect(ids(recall(list, ask("IA")))).toEqual(["ia"]);
    expect(ids(recall(list, ask("managers")))).toEqual(["m"]);
  });
});

describe("the answer", () => {
  it("keeps the numbers of real sources only", () => {
    expect(readAnswer("Oui [1, 3].\nNon [9] . Peut-être [2][1].", 3)).toEqual({ text: "Oui [1][3]. Non. Peut-être [2][1].", cited: [1, 2, 3] });
    expect(readAnswer("Rien ne permet de répondre.", 3).cited).toEqual([]);
  });

  it("is asked from numbered data", () => {
    const { sources } = recall([item({ title: "Le feedback" })], ask("feedback"));
    const p = answerPrompt("Que dire du \"feedback\" ?", sources);
    expect(p).toContain('"n":1,"titre":"Le feedback"');
    expect(p).toContain('"Que dire du \\"feedback\\" ?"');
  });

  it("counts the questions apart from the summaries", async () => {
    const db = sqliteDb(memoryDb());
    const runner = { name: "fake", run: async () => ({ text: "ok", truncated: false, modelTierApplied: "default" as const }) };
    const answer = answerer(db, runner);
    for (let i = 0; i < 20; i++) expect(await answer(ALICE, "?")).toBe("ok");
    await expect(answer(ALICE, "?")).rejects.toMatchObject({ reason: "daily_cap" });
  });
});

describe("the API", () => {
  async function world(answer?: Answer) {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    await store.ensureUser(BOB, "Bob");
    const f = await store.createFollow(ALICE, { name: "Management", category: "theme", kind: null, progress: null });
    const i = (await store.addItem(ALICE, { followId: f.id, source: "rss", externalId: "1", title: "Le feedback", priority: "later" }))!;
    await store.setSeen(ALICE, i.id, true);
    const as = (userId: string) => createRadar({ db, store, auth: { mode: "local", userId }, ...(answer && { answer }) });
    const post = (body: unknown, userId = ALICE) => as(userId).request("/api/recall/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const get = async (q: string, userId = ALICE) => (await (await as(userId).request(`/api/recall?q=${encodeURIComponent(q)}`)).json()) as Recall & { ai: boolean };
    return { get, post };
  }

  it("searches without an AI, each user in their own", async () => {
    const { get, post } = await world();
    expect(await get("feedback cette semaine")).toMatchObject({ total: 1, ai: false, sources: [{ title: "Le feedback", follow: "Management" }] });
    expect((await get("feedback", BOB)).total).toBe(0);
    expect((await post({ q: "feedback" })).status).toBe(409);
  });

  it("answers with its sources, and says what went wrong without an answer", async () => {
    const asked: string[] = [];
    const { post } = await world(async (_, prompt) => (asked.push(prompt), "Un article en parle [1][7]."));
    expect(await (await post({ q: "feedback" })).json()).toMatchObject({ text: "Un article en parle [1].", cited: [1], sources: [{ title: "Le feedback" }] });
    expect((await post({ q: "zoologie" })).status).toBe(409);
    expect((await post({ q: "" })).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect(asked).toHaveLength(1);
    const full = await world(async () => { throw new AiError("rate_limited", "cap", { reason: "daily_cap" }); });
    expect((await full.post({ q: "feedback" })).status).toBe(429);
    const down = await world(async () => { throw new AiError("upstream_error", "down"); });
    expect((await down.post({ q: "feedback" })).status).toBe(502);
  });
});

describe("the page", () => {
  const r = { ...recall([item({ title: "<b>Le feedback</b>", url: "javascript:alert(1)" }), item({ title: "Feedback deux" })], ask("feedback cette année")), ai: true };

  it("says what it understood, and offers the AI only where there is one", () => {
    expect(understood(r)).toBe("2 articles · mots cherchés : feedback · du 1er janvier 2026 au 31 décembre 2026");
    expect(recallView(r)).toContain('data-recall="answer"');
    expect(recallView({ ...r, ai: false })).not.toContain('data-recall="answer"');
    expect(recallView(r)).not.toContain("<b><b>");
    expect(recallView(r)).not.toContain("javascript:");
  });

  it("links an answer's numbers to the sources, and warns when it cites none", () => {
    expect(answerHtml("<i> [2]")).toBe('&lt;i&gt; <a href="#rc-2" data-source="2" aria-label="Source 2">[2]</a>');
    expect(recallView(r, { answer: { text: "Rien.", cited: [] } })).toContain("sans citer de source");
  });
});
