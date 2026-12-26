// The reports (core/report.ts, store/reports.ts): their periods, what they hold, when they are built, their page, and
// the server's routine that builds them.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it, vi } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { InputError, type Item } from "../src/core/model.ts";
import { reportHtml } from "../src/core/report-html.ts";
import { buildReport, itemsOf, parseReportSettings, publisherOf, reportPeriod, type Report } from "../src/core/report.ts";
import { startRoutine } from "../src/node/routine.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { reportEvery, reportLine, reported } from "../web/logic.js";

const item = (id: string, title: string, more: Partial<Item & { summary: string }> = {}) => ({
  id, followId: "f", source: "rss", externalId: id, title, detail: "Journal", url: `https://x.example/${id}`, audioUrl: null, minutes: null, publishedAt: "2026-12-10T08:00:00.000Z",
  priority: "later" as const, score: 5, feedback: null, savedAt: null, seen: false, seenAt: null, createdAt: "2026-12-10T09:00:00.000Z", summary: "", ...more,
});

describe("a report's period", () => {
  it("is the month or the week of the Paris calendar, across the years and the clock changes", () => {
    const at = new Date("2027-01-02T10:00:00Z");
    expect(reportPeriod(at, "monthly", 1)).toEqual({ start: "2026-11-30T23:00:00.000Z", end: "2026-12-31T23:00:00.000Z" });
    expect(reportPeriod(at, "monthly", 13).start).toBe("2025-11-30T23:00:00.000Z");
    expect(reportPeriod(at, "weekly")).toEqual({ start: "2026-12-27T23:00:00.000Z", end: "2027-01-03T23:00:00.000Z" });
    expect(reportPeriod(new Date("2026-10-26T10:00:00Z"), "weekly", 1)).toEqual({ start: "2026-10-18T22:00:00.000Z", end: "2026-10-25T23:00:00.000Z" });
  });

  it("takes the items dated in it, and the late ones the previous report could not have", () => {
    const period = { start: "2026-12-01T00:00:00.000Z", end: "2027-01-01T00:00:00.000Z" };
    const items = [
      item("in", "x"),
      item("undated", "x", { publishedAt: null }),
      item("next", "x", { publishedAt: "2027-01-01T00:00:00.000Z" }),
      item("late", "x", { publishedAt: "2026-11-28T00:00:00.000Z" }),
      item("known", "x", { publishedAt: "2026-11-28T00:00:00.000Z", createdAt: "2026-11-29T00:00:00.000Z" }),
    ];
    expect(itemsOf(items, period, null).map((i) => i.id)).toEqual(["in", "undated"]);
    expect(itemsOf(items, period, "2026-12-01T06:00:00.000Z").map((i) => i.id)).toEqual(["in", "undated", "late"]);
  });
});

describe("a report's content", () => {
  it("has the best first, at most two of one publisher, a repeat last, podcasts and articles apart", () => {
    const c = buildReport({
      name: "Teams",
      items: [
        item("again", "[Rediffusion] La confiance", { score: 20, detail: "Autre" }),
        item("a1", "a1", { score: 8 }),
        item("a2", "a2", { score: 7 }),
        item("a3", "a3", { score: 6 }),
        item("a4", "a4", { score: 5 }),
        item("p", "p", { score: 6, detail: "Show · 1 h 02", audioUrl: "https://x.example/p.mp3", summary: "mot ".repeat(80) }),
      ],
      before: [],
      topics: [],
      silent: [],
    });
    expect(c.favourite!.title).toBe("a1");
    expect(c.articles.map((e) => e.title)).toEqual(["a2", "a3", "[Rediffusion] La confiance"]);
    expect(c.podcasts.map((e) => e.title)).toEqual(["p"]);
    expect(c.podcasts[0]!.summary).toMatch(/^mot .{150,220}…$/);
    expect(publisherOf({ detail: "Show · 1 h 02", audioUrl: "x" })).toBe("Show");
    expect(c.found).toBe(6);
  });

  it("names the topics on the rise as the titles write them", () => {
    const titles = (...t: string[]) => t.map((x, n) => item(`${x}-${n}`, x));
    const c = buildReport({
      name: "x",
      items: titles("La Coopération", "Coopération en équipe", "Le conflit", "La confiance", "La confiance"),
      before: titles("La confiance", "La confiance", "La confiance"),
      topics: ["coopérati", "conflit", "confiance"],
      silent: [],
    });
    expect(c.rising).toEqual([{ word: "coopération", count: 2, before: 0 }]);
  });

  it("is refused with another frequency", () => {
    expect(parseReportSettings(null)).toBeNull();
    expect(() => parseReportSettings({ every: "daily" })).toThrow(InputError);
    expect(() => parseReportSettings("weekly")).toThrow(InputError);
  });

  it("shows on a page that escapes what the sources say", () => {
    const c = buildReport({ name: "Teams", items: [item("1", "<script>x</script>", { summary: "a & b" })], before: [], topics: [], silent: [{ name: "Un <flux>", why: "ne répond plus" }] });
    const r: Report = { id: "r", followId: "f", every: "monthly", final: true, start: "2026-11-30T23:00:00.000Z", end: "2026-12-31T23:00:00.000Z", content: c, createdAt: "2027-01-01T06:00:00.000Z", mail: null };
    const html = reportHtml(r);
    expect(html).toContain("<h1>Teams : décembre 2026</h1>");
    expect(html).toContain("&lt;script&gt;x");
    expect(html).not.toContain("<script");
    expect(html).toContain("Un &lt;flux&gt; : ne répond plus");
    expect(reportHtml({ ...r, final: false, content: { ...c, favourite: null, found: 0 } })).toMatch(/0 contenu retenu · période en cours[\s\S]*Rien de nouveau/);
  });
});

async function world() {
  let t = new Date("2026-12-10T10:00:00Z").getTime();
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const [store, sources, reports] = [new Store(db, now), new SourceStore(db, now), new ReportStore(db, now)];
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const follow = await store.createFollow(ALICE, { name: "Teams", category: "theme", kind: null, progress: null, report: { every: "monthly", email: false, notify: false, summary: false } });
  const app = (userId: string) => createRadar({ db, auth: { mode: "local", userId }, store, sources, reports });
  return { db, store, sources, reports, follow, app, at: (iso: string) => (t = Date.parse(iso)) };
}

describe("the reports in the store", () => {
  it("are built once, some hours after their period, and never for a period before the follow", async () => {
    const w = await world();
    await w.store.addItem(ALICE, { followId: w.follow.id, source: "rss", externalId: "1", title: "Un titre", priority: "later", publishedAt: "2026-12-12T00:00:00.000Z" });
    expect(await w.reports.buildDue()).toEqual([]); // November ended before the follow
    w.at("2026-12-31T23:30:00Z");
    expect(await w.reports.buildDue()).toEqual([]); // December ended half an hour ago
    w.at("2027-01-01T06:00:00Z");
    const [built] = await w.reports.buildDue();
    expect(built).toMatchObject({ userId: ALICE, report: { final: true, start: "2026-11-30T23:00:00.000Z", content: { name: "Teams", found: 1, favourite: { title: "Un titre" } } } });
    expect(await w.reports.buildDue()).toEqual([]);
    await w.store.updateFollow(ALICE, w.follow.id, { report: null });
    w.at("2027-02-10T06:00:00Z");
    expect(await w.reports.buildDue()).toEqual([]);
    expect(await w.reports.list(ALICE)).toHaveLength(1);
  });

  it("show the period under way on demand, replaced by the final one", async () => {
    const w = await world();
    const app = w.app(ALICE);
    const now = await app.request(`/api/follows/${w.follow.id}/report`, { method: "POST" });
    expect(now.status).toBe(201);
    const { id } = (await now.json()) as Report;
    expect((await w.app(BOB).request(`/api/follows/${w.follow.id}/report`, { method: "POST" })).status).toBe(404);
    w.at("2027-01-01T06:00:00Z");
    await w.reports.buildDue();
    expect((await (await app.request("/api/reports")).json()) as Report[]).toEqual([expect.objectContaining({ id, final: true })]);

    const page = await app.request(`/api/reports/${id}/page`);
    expect(page.headers.get("content-type")).toMatch(/text\/html/);
    expect(page.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    expect(page.headers.get("content-disposition")).toBeNull();
    expect((await app.request(`/api/reports/${id}/page?download`)).headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''Teams%20-%20d%C3%A9cembre%202026.html");
    expect((await w.app(BOB).request(`/api/reports/${id}/page`)).status).toBe(404);
  });

  it("say which sources are silent, by their own name", async () => {
    const w = await world();
    const add = async (ref: string) => (await w.sources.add(ALICE, w.follow.id, { source: "rss", ref, settings: {} }))!.id;
    const [alive, quiet, broken, empty] = [await add("https://a.example/"), await add("https://b.example/"), await add("https://c.example/"), await add("https://d.example/")];
    await add("https://never-read.example/");
    const entry = (publishedAt: string) => ({ externalId: publishedAt, kind: "article" as const, priority: "later" as const, title: publishedAt, publishedAt });
    const ok = { cursor: null, error: null };
    await w.sources.report({ sourceId: alive, name: "Alive", entries: [entry("2026-12-01T00:00:00.000Z"), entry("2026-01-01T00:00:00.000Z")], ...ok });
    await w.sources.report({ sourceId: quiet, name: "Quiet", entries: [entry("2026-09-01T00:00:00.000Z")], ...ok });
    await w.sources.report({ sourceId: quiet, entries: [], ...ok });
    await w.sources.report({ sourceId: broken, entries: [], cursor: null, error: "HTTP 500" });
    await w.sources.report({ sourceId: empty, entries: [], ...ok });
    expect((await w.reports.buildNow(ALICE, w.follow.id))!.content.silent).toEqual([
      { name: "Quiet", why: "rien depuis le 1 septembre 2026" },
      { name: "https://c.example/", why: "ne répond plus" },
      { name: "https://d.example/", why: "n’a encore rien donné" },
    ]);
  });
});

describe("the server's routine", () => {
  it("runs at start, then on each ask, one turn at a time, and outlives a failure", async () => {
    vi.useFakeTimers();
    try {
      let running = 0;
      let turns = 0;
      const log = vi.fn();
      const r = startRoutine({
        everyMs: 60_000,
        soonMs: 10,
        log,
        turn: async () => {
          expect(++running).toBe(1);
          turns++;
          await new Promise((done) => setTimeout(done, 100));
          running--;
          if (turns === 1) throw new Error("down");
        },
      });
      await vi.advanceTimersByTimeAsync(20);
      expect(turns).toBe(1);
      r.poke();
      r.poke();
      await vi.advanceTimersByTimeAsync(300);
      expect(turns).toBe(2);
      expect(log).toHaveBeenCalledWith("radar: the routine failed: down");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(turns).toBe(3);
      r.stop();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(turns).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the page's reports", () => {
  it("name their period and count what they hold", () => {
    const r = { every: "monthly", start: "2026-11-30T23:00:00.000Z", final: false, content: { name: "Teams", found: 2 } };
    expect(reportLine(r)).toEqual({ title: "Teams : décembre 2026", text: "2 contenus retenus · période en cours" });
    expect(reportLine({ ...r, every: "weekly", final: true, content: { name: "Teams", found: 1 } })).toEqual({ title: "Teams : semaine du 1 décembre 2026", text: "1 contenu retenu" });
    const follows = [{ id: "a", name: "A", status: "active", report: { every: "weekly" } }, { id: "b", name: "B", status: "active", report: null }];
    expect(reported(follows)).toEqual([{ id: "a", name: "A", when: "chaque semaine" }]);
    expect(follows.map(reportEvery)).toEqual(["weekly", "off"]);
  });
});
