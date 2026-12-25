import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { httpSink } from "@hub/web-kit/ingest";
import { runIngest, type DueSource, type Report, type Sink } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { priorityOf } from "../src/core/priority.ts";
import type { Adapter } from "../src/core/sources.ts";
import { parseArgs, summary } from "../src/ingest/cli.ts";
import { MAX_BYTES, parseFeed, rss } from "../src/sources/rss.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { SourceStore, backoffMs } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { d1Db } from "@hub/web-kit/store";
import { ALICE, BOB, fakeD1, memoryDb } from "./helpers.ts";

const FEEDS = join(import.meta.dirname, "..", "fixtures", "feeds");
const feed = (name: string) => readFileSync(join(FEEDS, name), "utf8");

describe("the RSS and Atom adapter", () => {
  it("reads an RSS feed: guid or link as id, entities decoded, dates in ISO", () => {
    const e = parseFeed(feed("news.rss.xml"), "article");
    expect(e.map((x) => x.externalId)).toEqual(["news-2", "https://news.example.org/a/1"]);
    expect(e[0]).toMatchObject({ title: "Un modèle de langue & ses limites", url: "https://news.example.org/a/2", publishedAt: "2026-12-07T08:00:00.000Z", kind: "article" });
  });

  it("reads an Atom feed, a video channel's id first", () => {
    const e = parseFeed(feed("channel.atom.xml"), "video");
    expect(e.map((x) => x.externalId)).toEqual(["abc123", "tag:example.org,2026:entry-2"]);
    expect(e[0]!.url).toBe("https://www.youtube.com/watch?v=abc123");
    expect(e[1]).toMatchObject({ title: "Une autre vidéo", url: "https://video.example.org/2", publishedAt: "2026-12-01T10:00:00.000Z" });
  });

  it("refuses what is not a feed", () => {
    expect(() => parseFeed("<html><body>nope</body></html>", "article")).toThrow(/not an RSS or Atom feed/);
  });

  it("normalises the address and the kind, and refuses YouTube's feeds (its robots.txt disallows them)", async () => {
    expect(rss.normalise(" https://news.example.org/feed ", {})).toEqual({ ref: "https://news.example.org/feed", settings: { kind: "article" } });
    expect(rss.normalise("https://video.example.org/feed", { kind: "video" }).settings.kind).toBe("video");
    expect(() => rss.normalise("https://www.youtube.com/feeds/videos.xml?channel_id=UC1", {})).toThrow(/Chaîne YouTube/);
    const asked: string[] = [];
    const fetch = (async (url: string) => (asked.push(url), new Response(""))) as typeof globalThis.fetch;
    await expect(rss.fetch({ ref: "https://www.youtube.com/feeds/videos.xml?channel_id=UC1", settings: { kind: "video" }, cursor: null, fetch, now: new Date() })).rejects.toThrow(/not read/);
    expect(asked).toEqual([]); // an older YouTube feed source is not fetched either
    expect(() => rss.normalise("ftp://x.example/f", {})).toThrow(InputError);
    const withUser = new URL("https://x.example/f");
    withUser.username = "someone";
    expect(() => rss.normalise(withUser.toString(), {})).toThrow(InputError); // an address carrying a user is refused
    expect(() => rss.normalise("https://x.example/f", { kind: "gossip" })).toThrow(InputError);
  });

  it("asks politely: its user agent, a conditional GET from the cursor, nothing new on a 304", async () => {
    const seen: Headers[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers));
      return seen.length === 1
        ? new Response(feed("news.rss.xml"), { headers: { etag: '"v1"', "last-modified": "Mon, 07 Dec 2026 08:00:00 GMT" } })
        : new Response(null, { status: 304 });
    }) as typeof globalThis.fetch;
    const ctx = { ref: "https://news.example.org/feed", settings: { kind: "article" }, fetch, now: new Date() };
    const first = await rss.fetch({ ...ctx, cursor: null });
    expect(first.entries).toHaveLength(2);
    expect(seen[0]!.get("user-agent")).toMatch(/^Radar\//);
    const second = await rss.fetch({ ...ctx, cursor: first.cursor ?? null });
    expect(seen[1]!.get("if-none-match")).toBe('"v1"');
    expect(seen[1]!.get("if-modified-since")).toBe("Mon, 07 Dec 2026 08:00:00 GMT");
    expect(second).toEqual({ entries: [], cursor: first.cursor });
  });

  it("fails on an HTTP error and on a feed over 8 MB", async () => {
    const ctx = { ref: "https://x.example/f", settings: { kind: "article" }, cursor: null, now: new Date() };
    await expect(rss.fetch({ ...ctx, fetch: (async () => new Response("", { status: 503 })) as typeof fetch })).rejects.toThrow(/HTTP 503/);
    const big = "x".repeat(MAX_BYTES + 1);
    await expect(rss.fetch({ ...ctx, fetch: (async () => new Response(big)) as typeof fetch })).rejects.toThrow(/8 MB/);
  });
});

describe("the priority rule (provisional, ddr-2026-12-07-radar-priority-method)", () => {
  it("puts the next part of a work now, a video or a programme this week, an article later", () => {
    expect(priorityOf("episode")).toBe("now");
    expect(priorityOf("chapter")).toBe("now");
    expect(priorityOf("video")).toBe("week");
    expect(priorityOf("programme")).toBe("week");
    expect(priorityOf("article")).toBe("later");
  });
});

async function world() {
  let t = new Date("2026-12-07T10:00:00Z").getTime();
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const store = new Store(db, now);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  let n = 0;
  const sources = new SourceStore(db, now, () => `s-${++n}`);
  const follow = await store.createFollow(ALICE, { name: "AI", category: "theme", kind: null, progress: null });
  return { db, store, sources, follow, advance: (ms: number) => (t += ms), now };
}

const entry = (id: string, kind: "article" | "episode" = "article") => ({ externalId: id, kind, title: `t ${id}`, priority: priorityOf(kind) });

describe("the follows' sources", () => {
  it("attach to the user's own follow only, once each", async () => {
    const { sources, follow } = await world();
    expect(await sources.add(BOB, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} })).toBeNull();
    const s = await sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: { kind: "article" } });
    expect(s).toMatchObject({ source: "rss", errorCount: 0, lastCheckedAt: null });
    await expect(sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} })).rejects.toThrow(InputError);
    expect(await sources.list(BOB, follow.id)).toEqual([]);
    expect(await sources.remove(BOB, s!.id)).toBe(false);
  });

  it("record the first check as already seen, then only what is new, once", async () => {
    const { sources, store, follow, advance } = await world();
    const s = (await sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} }))!;
    expect((await sources.due(10)).map((d) => d.id)).toEqual([s.id]);
    expect(await sources.report({ sourceId: s.id, entries: [entry("a"), entry("b")], cursor: "c1", error: null })).toEqual({ added: 0 });
    expect((await store.listItems(ALICE)).every((i) => i.seen)).toBe(true);
    expect(await sources.due(10)).toEqual([]);
    advance(3 * 3_600_000);
    expect((await sources.due(10))[0]).toMatchObject({ id: s.id, cursor: "c1" });
    expect(await sources.report({ sourceId: s.id, entries: [entry("c", "episode"), entry("b")], cursor: "c2", error: null })).toEqual({ added: 1 });
    const fresh = (await store.listItems(ALICE)).filter((i) => !i.seen);
    expect(fresh).toEqual([expect.objectContaining({ externalId: "c", priority: "now" })]);
  });

  it("back off after failures, keeping the cursor, and recover", async () => {
    const { sources, follow, advance } = await world();
    const s = (await sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} }))!;
    await sources.report({ sourceId: s.id, entries: [], cursor: "c1", error: null });
    advance(3 * 3_600_000);
    await sources.report({ sourceId: s.id, entries: [entry("x")], cursor: "c9", error: "HTTP 503" });
    const [after] = await sources.list(ALICE, follow.id);
    expect(after).toMatchObject({ lastError: "HTTP 503", errorCount: 1 });
    expect(Date.parse(after!.nextDueAt!) - Date.parse(after!.lastCheckedAt!)).toBe(backoffMs(1));
    expect((await sources.due(10))).toEqual([]);
    advance(backoffMs(1));
    expect((await sources.due(10))[0]!.cursor).toBe("c1");
    expect([backoffMs(1), backoffMs(2), backoffMs(3), backoffMs(10)]).toEqual([3_600_000, 7_200_000, 14_400_000, 86_400_000]);
  });

  it("write a report all or none: a write failing halfway leaves no item and the cursor where it was", async () => {
    const { db, sources, store, follow, advance } = await world();
    const s = (await sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} }))!;
    await sources.report({ sourceId: s.id, entries: [entry("a")], cursor: "c1", error: null });
    advance(3 * 3_600_000);
    // a store that refuses the second new item (a full disk, a lock): the batch rolls the first one back
    await db.run("CREATE TRIGGER refuse_boom BEFORE INSERT ON items WHEN NEW.external_id = 'boom' BEGIN SELECT RAISE(ABORT, 'refused'); END");
    await expect(sources.report({ sourceId: s.id, entries: [entry("b"), entry("boom")], cursor: "c2", error: null })).rejects.toThrow(/refused/);
    expect((await store.listItems(ALICE)).map((i) => i.externalId)).toEqual(["a"]);
    expect((await sources.due(10))[0]).toMatchObject({ id: s.id, cursor: "c1" });
    await db.run("DROP TRIGGER refuse_boom");
    expect(await sources.report({ sourceId: s.id, entries: [entry("b"), entry("boom")], cursor: "c2", error: null })).toEqual({ added: 2 });
  });

  it("write a report in one D1 batch too", async () => {
    const raw = memoryDb();
    const db = d1Db(fakeD1(raw));
    const store = new Store(db, () => new Date("2026-12-07T10:00:00Z"));
    await store.ensureUser(ALICE, "Alice");
    const follow = await store.createFollow(ALICE, { name: "AI", category: "theme", kind: null, progress: null });
    let n = 0;
    const sources = new SourceStore(db, () => new Date("2026-12-07T10:00:00Z"), () => `d1-${++n}`);
    const s = (await sources.add(ALICE, follow.id, { source: "rss", ref: "https://x.example/f", settings: {} }))!;
    expect(await sources.report({ sourceId: s.id, entries: [entry("a"), entry("b")], cursor: "c1", error: null })).toEqual({ added: 0 });
    expect((await store.listItems(ALICE)).map((i) => i.externalId).sort()).toEqual(["a", "b"]);
  });
});

describe("the ingestor's run", () => {
  it("checks each source due, isolates a failure, reports an unknown adapter", async () => {
    const reports: unknown[] = [];
    const sink: Sink = {
      due: async () => [
        { id: "s1", source: "ok", ref: "r", settings: {}, cursor: null },
        { id: "s2", source: "boom", ref: "r", settings: {}, cursor: "keep" },
        { id: "s3", source: "nope", ref: "r", settings: {}, cursor: null },
      ],
      report: async (r) => (reports.push(r), { added: r.entries.length }),
    };
    const ok: Adapter = { id: "ok", label: "", hint: "", families: [], normalise: (ref) => ({ ref, settings: {} }), fetch: async () => ({ entries: [{ externalId: "e", kind: "video", title: "t" }], cursor: "n" }) };
    const boom: Adapter = { ...ok, id: "boom", fetch: async () => { throw new Error("down"); } };
    const r = await runIngest({ sink, adapters: { ok, boom } });
    expect(r).toEqual({ checked: 3, added: 1, failed: [{ sourceId: "s2", error: "down" }, { sourceId: "s3", error: "no adapter for source nope" }] });
    expect(reports[0]).toMatchObject({ sourceId: "s1", cursor: "n", entries: [{ priority: "week" }] });
    expect(reports[1]).toMatchObject({ sourceId: "s2", cursor: "keep", error: "down" });
  });
});

describe("the ingest API", () => {
  const TOKEN = "test-ingest-token"; // an invented token for the tests gitleaks:allow
  async function api(token: string | null = TOKEN) {
    const w = await world();
    const app = createRadar({ db: w.db, auth: { mode: "passkey", origin: "http://localhost:8790" }, sources: w.sources, ingestToken: token ?? undefined });
    const s = (await w.sources.add(ALICE, w.follow.id, { source: "rss", ref: "https://x.example/f", settings: {} }))!;
    const call = (method: string, path: string, body?: unknown, auth = `Bearer ${TOKEN}`) =>
      app.request(path, { method, headers: { authorization: auth, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { ...w, app, s, call };
  }

  it("answers 404 without a token configured, 401 on a wrong one", async () => {
    expect((await (await api(null)).call("GET", "/ingest/due")).status).toBe(404);
    const { call } = await api();
    expect((await call("GET", "/ingest/due", undefined, "Bearer wrong")).status).toBe(401);
    expect((await call("GET", "/ingest/due", undefined, "")).status).toBe(401);
  });

  it("gives the sources due and takes a report with no Origin, setting the priority itself", async () => {
    const { call, s, store, advance } = await api();
    expect(((await (await call("GET", "/ingest/due")).json()) as { id: string }[]).map((d) => d.id)).toEqual([s.id]);
    await call("POST", "/ingest/report", { sourceId: s.id, entries: [], cursor: null });
    advance(3 * 3_600_000);
    const r = await call("POST", "/ingest/report", { sourceId: s.id, cursor: "c", entries: [{ externalId: "e1", kind: "article", title: "News", priority: "now", url: "https://x.example/1" }] });
    expect(await r.json()).toEqual({ added: 1 });
    expect((await store.listItems(ALICE))[0]).toMatchObject({ externalId: "e1", priority: "later" });
  });

  it("refuses a bad entry", async () => {
    const { call, s } = await api();
    const bad = await call("POST", "/ingest/report", { sourceId: s.id, entries: [{ externalId: "e", kind: "gossip", title: "x" }] });
    expect(bad.status).toBe(400);
    expect((await call("POST", "/ingest/report", { sourceId: s.id, entries: [{ externalId: "e", kind: "article", title: "x", url: "javascript:alert(1)" }] })).status).toBe(400);
  });

  it("is what the HTTP sink calls", async () => {
    const { app, s } = await api();
    const fetch = ((url: string, init: RequestInit) => app.request(url.replace("https://radar.example.org", ""), init)) as typeof globalThis.fetch;
    const sink = httpSink<DueSource, Report>("https://radar.example.org/", TOKEN, { fetch });
    expect((await sink.due(5)).map((d) => d.id)).toEqual([s.id]);
    expect(await sink.report({ sourceId: s.id, entries: [], cursor: null, error: null })).toEqual({ added: 0 });
  });
});

describe("the user's routes for sources", () => {
  it("list the kinds, attach a feed to a follow, refuse another's, remove it", async () => {
    const w = await world();
    const app = createRadar({ db: w.db, auth: { mode: "local", userId: ALICE }, sources: w.sources });
    const post = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(await (await app.request("/api/source-kinds")).json()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "rss", hint: expect.any(String), fields: [], search: false })]),
    );
    const added = await post(`/api/follows/${w.follow.id}/sources`, { source: "rss", ref: "https://news.example.org/feed" });
    expect(added.status).toBe(201);
    expect((await post(`/api/follows/${w.follow.id}/sources`, { source: "ftp", ref: "x" })).status).toBe(400);
    expect((await post(`/api/follows/${w.follow.id}/sources`, { source: "rss", ref: "not a url" })).status).toBe(400);
    const bobs = await w.store.createFollow(BOB, { name: "x", category: "theme", kind: null, progress: null });
    expect((await post(`/api/follows/${bobs.id}/sources`, { source: "rss", ref: "https://x.example/f" })).status).toBe(404);
    const list = (await (await app.request(`/api/follows/${w.follow.id}/sources`)).json()) as { id: string }[];
    expect(list).toHaveLength(1);
    expect((await app.request(`/api/sources/${list[0]!.id}`, { method: "DELETE" })).status).toBe(204);
  });
});

describe("the ingest command", () => {
  it("reads its arguments and refuses unknown ones", () => {
    expect(parseArgs([])).toEqual({ api: null, loopMinutes: null, limit: 100 });
    expect(parseArgs(["--api", "https://r.example", "--loop", "30", "--limit", "5"])).toEqual({ api: "https://r.example", loopMinutes: 30, limit: 5 });
    expect(() => parseArgs(["--loop"])).toThrow(/unknown or incomplete/);
    expect(() => parseArgs(["--fast"])).toThrow(/unknown or incomplete/);
  });

  it("skips the leading -- that pnpm passes on (pnpm ingest -- --loop 30)", () => {
    expect(parseArgs(["--", "--loop", "30"])).toEqual({ api: null, loopMinutes: 30, limit: 100 });
    expect(parseArgs(["--"])).toEqual({ api: null, loopMinutes: null, limit: 100 });
    expect(() => parseArgs(["--loop", "30", "--"])).toThrow(/unknown or incomplete/);
  });

  it("sums a run up, each failure on its line", () => {
    expect(summary({ checked: 2, added: 3, failed: [{ sourceId: "s2", error: "down" }] })).toBe("radar ingest: 2 source(s) checked, 3 new item(s), 1 failed\n  failed s2: down");
  });
});
