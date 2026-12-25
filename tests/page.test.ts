import { describe, expect, it } from "vitest";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { MAX_CURSOR, parseReport } from "../src/api/ingest-api.ts";
import { checkSource, runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { MAX_TEXT, changes, linesOf, page } from "../src/sources/page.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";

const URL_ = "https://town.example.org/aides";
const NOW = new Date("2026-12-25T12:00:00Z");
const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

/** A site: its robots.txt and the page as `html` gives it now; each call recorded. */
function site(html: () => string | Response, robots = "") {
  const calls: { url: string; headers: Headers }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init.headers) });
    if (String(url).endsWith("/robots.txt")) return new Response(robots);
    const r = html();
    return r instanceof Response ? r : new Response(r, { headers: { "content-type": "text/html; charset=utf-8" } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const doc = (...items: string[]) => `<html><head><title>Aides de la ville</title><style>p{}</style></head><body>
<header><p>Le site de la ville</p></header><nav><a href="/">Accueil</a></nav>
<main><h1>Les aides &agrave; la r&eacute;novation</h1><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul><script>var t = 1;</script></main>
<footer>12 visiteurs</footer></body></html>`;

const OLD = "Isolation : dépôt avant le 30 juin";
const NEW = "Isolation : dépôt avant le 15 mai";
const ctx = (fetch: typeof globalThis.fetch, cursor: string | null, now = NOW, settings: Record<string, unknown> = {}) => ({ ref: URL_, settings, cursor, fetch, now });

describe("the page adapter", () => {
  it("takes a public address, a selector and words to ignore, both optional", () => {
    expect(page.normalise(` ${URL_} `, {})).toEqual({ ref: URL_, settings: {} });
    expect(page.normalise(URL_, { selector: " main li ", ignore: "vues,  mis à jour " })).toEqual({ ref: URL_, settings: { selector: "main li", ignore: "vues, mis à jour" } });
    for (const bad of ["town.example.org", "ftp://town.example.org/", "https://www.youtube.com/@x"]) expect(() => page.normalise(bad, {})).toThrow(InputError);
    expect(() => page.normalise(URL_, { selector: "li[" })).toThrow(/not a valid CSS selector/);
    expect(() => page.normalise(URL_, { ignore: "x".repeat(201) })).toThrow(InputError);
  });

  it("reads a page's own text, without its menus, header, footer and scripts", () => {
    expect(linesOf(doc(OLD, "Vélo : 200 €"))).toEqual({ title: "Aides de la ville", lines: ["Les aides à la rénovation", OLD, "Vélo : 200 €"] });
    expect(linesOf("<body><header>H</header><p>One</p><footer>F</footer><p>Two</p></body>").lines).toEqual(["One", "Two"]);
    expect(linesOf(doc(OLD, "Vue 12 fois"), "li", "vue").lines).toEqual([OLD]);
    expect(() => linesOf(doc(OLD), ".gone")).toThrow(/matches nothing/);
  });

  it("does not take another order, or a line given twice, for a change", () => {
    expect(changes(["a", "b"], ["b", "a"])).toEqual({ added: [], removed: [] });
    expect(linesOf(doc(OLD, OLD)).lines).toHaveLength(2);
  });

  it("says nothing on the first check, then what was added and removed", async () => {
    let html = doc(OLD);
    const s = site(() => html);
    const first = await page.fetch(ctx(s.fetch, null));
    expect(first).toMatchObject({ entries: [], name: "Aides de la ville" });
    expect((await page.fetch(ctx(s.fetch, first.cursor!, later(3)))).entries).toEqual([]);
    html = doc(NEW, "Vélo : 200 €");
    const r = await page.fetch(ctx(s.fetch, first.cursor!, later(6)));
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({
      kind: "announcement",
      title: NEW,
      detail: "Aides de la ville · 2 lignes ajoutées, 1 ligne retirée",
      summary: `Ajouté : ${NEW} · Vélo : 200 €\nRetiré : ${OLD}`,
      url: URL_,
      publishedAt: later(6).toISOString(),
    });
    html = doc(NEW);
    expect((await page.fetch(ctx(s.fetch, r.cursor!, later(9)))).entries[0]).toMatchObject({ title: "Retiré : Vélo : 200 €", detail: "Aides de la ville · 1 ligne retirée" });
  });

  it("tells a page that goes back and forth each time", async () => {
    let html = doc(OLD);
    const s = site(() => html);
    let { cursor } = await page.fetch(ctx(s.fetch, null));
    const ids = new Set<string>();
    for (let i = 1; i <= 3; i++) {
      html = doc(i % 2 ? NEW : OLD);
      const r = await page.fetch(ctx(s.fetch, cursor!, later(3 * i)));
      ids.add(r.entries[0]!.externalId);
      cursor = r.cursor;
    }
    expect(ids.size).toBe(3);
  });

  it("asks only for what changed, and reads robots.txt once a day", async () => {
    let answer: () => Response = () => new Response(doc(OLD), { headers: { etag: '"p1"', "content-type": "text/html" } });
    const s = site(() => answer());
    const { cursor } = await page.fetch(ctx(s.fetch, null));
    answer = () => new Response(null, { status: 304 });
    const r = await page.fetch(ctx(s.fetch, cursor!, later(3)));
    expect(r.entries).toEqual([]);
    expect(JSON.parse(r.cursor!).lines).toContain(OLD);
    expect(s.calls.map((c) => c.url)).toEqual(["https://town.example.org/robots.txt", URL_, URL_]);
    expect(s.calls[2]!.headers.get("if-none-match")).toBe('"p1"');
    await page.fetch(ctx(s.fetch, r.cursor!, later(24)));
    expect(s.calls).toHaveLength(5);
  });

  it("starts again from the page as it is when the area to watch changes", async () => {
    const s = site(() => new Response(doc(OLD), { headers: { etag: '"p1"', "content-type": "text/html" } }));
    const { cursor } = await page.fetch(ctx(s.fetch, null));
    const r = await page.fetch(ctx(s.fetch, cursor!, later(3), { selector: "li" }));
    expect(r.entries).toEqual([]);
    expect(s.calls.at(-1)!.headers.get("if-none-match")).toBeNull();
  });

  it("fails clearly, never working around a refusal", async () => {
    const fails = (html: () => string | Response, robots?: string) => expect(page.fetch(ctx(site(html, robots).fetch, null))).rejects;
    await fails(() => doc(OLD), "User-agent: *\nDisallow: /aides").toThrow(/robots.txt disallows/);
    await fails(() => new Response("no", { status: 403 })).toThrow(/HTTP 403/);
    await fails(() => '<body><div id="app"></div></body>').toThrow(/almost no text/);
    await fails(() => new Response("%PDF", { headers: { "content-type": "application/pdf" } })).toThrow(/not a web page \(application\/pdf\)/);
    await fails(() => doc(...Array.from({ length: 200 }, (_, i) => `${i} ${"x".repeat(400)}`))).toThrow(/too long/);
  });

  it("reaches the feed as a change to see, its keywords choosing which", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    let at = NOW;
    let n = 0;
    const sources = new SourceStore(db, () => at, () => `s${++n}`);
    const f = await store.createFollow(ALICE, { name: "Aides", category: "theme", kind: null, progress: null, relevance: { topics: ["isolation"], context: [], excluded: [], minimum: 3 } });
    await sources.add(ALICE, f.id, { source: "page", ...page.normalise(URL_, {}) });
    let html = doc(OLD);
    const s = site(() => html);
    const run = () => runIngest({ sink: sources.sink(), adapters: { page }, fetch: s.fetch, now: () => at });
    await run();
    expect(await db.all("SELECT * FROM items")).toEqual([]);
    at = later(4);
    html = doc(NEW);
    await run();
    const items = () => db.all("SELECT title, seen FROM items");
    expect(await items()).toEqual([{ title: NEW, seen: 0 }]);
    at = later(8);
    html = doc(NEW, "Piscine : horaires d'été");
    await run();
    expect(await items()).toHaveLength(1);
  });

  it("fits in an ingestor's report, its longest page included", async () => {
    const s = site(() => doc(...Array.from({ length: 140 }, (_, i) => `${i} ${'"'.repeat(410)}`)));
    const r = await checkSource({ id: "s1", source: "page", ref: URL_, settings: {}, cursor: null }, { adapters: { page }, fetch: s.fetch, now: () => NOW });
    expect(MAX_TEXT).toBeLessThan(r.cursor!.length);
    expect(r.cursor!.length).toBeLessThan(MAX_CURSOR);
    expect(parseReport(JSON.parse(JSON.stringify(r))).cursor).toBe(r.cursor);
  });
});
