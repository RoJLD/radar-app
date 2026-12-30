// What leaves Radar for its readers elsewhere: the publication's form, the feeds of a recipe and of a channel, the
// addresses that open them, and the door of their own. No network; invented follows.
import { openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { shareDoor } from "../src/api/flux.ts";
import { createRadar } from "../src/api/radar.ts";
import { jsonFeed, publicationOfItem, rssFeed, type Publication } from "../src/core/publication.ts";
import type { Item } from "../src/core/model.ts";
import { shareFrom } from "../src/node/server.ts";
import { ActionStore } from "../src/store/actions.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SharingStore } from "../src/store/sharing.ts";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { accessLine, accessUrls } from "../web/logic.js";

async function world() {
  let t = Date.parse("2026-12-10T10:00:00Z");
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const [store, sources, reports] = [new Store(db, now), new SourceStore(db, now), new ReportStore(db, now)];
  const sharing = new SharingStore(db, reports, now);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const follow = await store.createFollow(ALICE, { name: "Teams & co", category: "theme", kind: null, progress: null, report: { every: "monthly", email: false, notify: false, summary: false } });
  const add = async (id: string, more: object = {}) => (await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: id, title: `Title ${id}`, detail: "Journal", url: `https://x.example/${id}`, priority: "later", publishedAt: "2026-12-09T00:00:00.000Z", ...more }))!;
  const appOf = (userId: string) => createRadar({ db, auth: { mode: "local", userId }, store, sources, reports, sharing });
  const [app, bob] = [appOf(ALICE), appOf(BOB)];
  const as = (a: typeof app) => async (method: string, path: string, body?: unknown) => a.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const open = async (target: object) => ((await (await as(app)("POST", "/api/accesses", { name: "My reader", ...target })).json()) as { token: string; access: { id: string } });
  /** The December report, finished in January. */
  const finish = async () => {
    t = Date.parse("2027-01-01T08:00:00Z");
    await reports.buildDue();
    return ((await (await as(app)("POST", "/api/channels")).json()) as { id: string; name: string; publications: { id: string; visibility: string; reportId: string }[] }[])[0]!;
  };
  const door = shareDoor({ store, sharing, actions: new ActionStore(db, now), origin: "https://share.example", now });
  return { db, store, sharing, reports, follow, add, call: as(app), bob: as(bob), open, finish, door, at: (iso: string) => (t = Date.parse(iso)) };
}
const read = async (r: Response | Promise<Response>) => (await (await r).json()) as { title: string; feed_url: string; total: number; publications: Publication[]; items: Record<string, unknown>[] };

describe("a publication", () => {
  const item = { id: "i", followId: "secret-follow", source: "rss", externalId: "e", title: "T".repeat(300), detail: "Show · 12 min", url: "https://x.example/a", audioUrl: "https://x.example/a.m4a?t=1", publishedAt: "2026-12-09T00:00:00.000Z", priority: "now", score: 9, feedback: "useful", savedAt: "2026-12-10", seen: false, createdAt: "2026-12-10T00:00:00.000Z", summary: "s".repeat(600) } as Item & { summary: string };
  const follow = { id: "secret-follow", name: "Teams", category: "theme" } as Parameters<typeof publicationOfItem>[1];

  it("says what an item is and nothing of its reader", () => {
    const p = publicationOfItem(item, follow)!;
    expect(p).toMatchObject({ v: 1, id: "i", type: "podcast", author: { kind: "external", name: "Show" }, visibility: "private", origin: { kind: "external", ref: "rss:e" }, url: item.url, media: [{ kind: "audio", url: item.audioUrl }] });
    expect([p.title.length, p.summary!.length]).toEqual([200, 500]);
    expect(Object.keys(p).sort()).toEqual(["author", "id", "media", "origin", "published_at", "summary", "title", "type", "url", "v", "visibility"]);
    expect(JSON.stringify(p)).not.toContain("secret-follow");
    expect(publicationOfItem({ ...item, audioUrl: null, source: "youtube", summary: "" }, follow)).toMatchObject({ type: "video", summary: "Show · 12 min" });
    expect(publicationOfItem({ ...item, audioUrl: null, url: "http://x.example/" }, follow)).toBeNull();
    expect(publicationOfItem({ ...item, audioUrl: null, url: "javascript:alert(1)" }, follow)).toBeNull();
  });

  it("goes in both standard feeds, whatever its text", () => {
    const p = { ...publicationOfItem(item, follow)!, title: "a <b> & \"c\" \u0001\ud800", summary: "]]> é 🎧" };
    const feed = { title: "Mine & co", description: "d", self: "https://r.example/feed", publications: [p] };
    expect(jsonFeed(feed)).toMatchObject({ version: "https://jsonfeed.org/version/1.1", feed_url: feed.self, items: [{ id: "i", content_text: p.summary, date_published: item.publishedAt, authors: [{ name: "Show" }], attachments: [{ url: item.audioUrl, mime_type: "audio/mp4" }], _sigma: { v: 1, type: "podcast", visibility: "private" } }] });
    const rss = rssFeed(feed);
    expect(rss).toContain("<title>a &lt;b&gt; &amp; &quot;c&quot; \ufffd</title>");
    expect(rss).toContain("<description>]]&gt; é 🎧</description>");
    expect(rss).toContain('<enclosure url="https://x.example/a.m4a?t=1" length="0" type="audio/mp4"/>');
    expect(rss).toContain("<pubDate>Wed, 09 Dec 2026 00:00:00 GMT</pubDate>");
    expect(rss).not.toContain("_sigma");
  });
});

describe("a recipe read elsewhere", () => {
  it("is the feed in that recipe's order, unseen only, since a date and up to a length", async () => {
    const w = await world();
    await w.add("later");
    await w.add("urgent", { priority: "now" });
    const seen = await w.add("seen");
    await w.store.updateItem(ALICE, seen.id, { seen: true });
    w.at("2026-12-11T10:00:00Z");
    await w.add("new");
    const { token } = await w.open({ recipe: "Détente" });
    const feed = await read(w.call("GET", `/api/flux/${token}/feed.json`));
    expect(feed.title).toBe("Radar : Détente");
    expect(feed.items.map((i) => i.title)).toEqual(["Title urgent", "Title new", "Title later"]);
    expect(await (await w.call("GET", `/api/flux/${token}/feed.xml`)).text()).toContain("<title>Title urgent</title>");
    const api = (query: string) => w.door.request(`/api/flux/publications${query}`, { headers: { authorization: `Bearer ${token}` } });
    expect((await read(api("?since=2026-12-10T12:00:00Z"))).publications.map((p) => p.title)).toEqual(["Title new"]);
    expect(await read(api("?limit=1"))).toMatchObject({ v: 1, total: 3, publications: [{ title: "Title urgent" }] });
    for (const bad of ["?since=soon", "?limit=0", "?limit=x", "?limit=201"]) expect((await api(bad)).status).toBe(400);
    expect((await w.call("GET", `/api/flux/${token}`)).status).toBe(404); // no page: it is not a channel
  });

  it("ends with its recipe, and needs a saved one", async () => {
    const w = await world();
    const { token } = await w.open({ recipe: "Travail" });
    const algorithm = { on: true, active: "Mine", tastes: {}, profiles: [{ name: "Mine", weights: { urgency: 0, relevance: 0, taste: 0, fresh: 0, length: 0, diversity: 0, surprise: 0 } }] };
    await w.store.updateSettings(ALICE, { algorithm });
    expect((await w.call("GET", `/api/flux/${token}/feed.json`)).status).toBe(404);
    expect((await w.call("POST", "/api/accesses", { name: "x", recipe: "Travail" })).status).toBe(400);
    expect((await w.call("POST", "/api/accesses", { name: " ", recipe: "Mine" })).status).toBe(400);
    expect((await w.call("POST", "/api/accesses", { name: "x" })).status).toBe(400);
  });
});

describe("a channel", () => {
  it("gets each finished report private, and its link shows only those shared", async () => {
    const w = await world();
    await w.add("one");
    await w.reports.buildNow(ALICE, w.follow.id);
    expect(await (await w.call("POST", "/api/channels")).json()).toEqual([{ id: expect.any(String), name: "Teams & co", publications: [] }]); // the running one is not there
    const ch = await w.finish();
    expect(ch.publications).toEqual([{ id: expect.any(String), visibility: "private", reportId: expect.any(String) }]);
    expect(await w.finish()).toEqual(ch); // the ids stay
    expect(await (await w.call("GET", "/api/channels")).json()).toEqual([ch]);
    const { token } = await w.open({ channelId: ch.id });
    const [p] = ch.publications;
    const page = (path = "") => w.door.request(`/api/flux/${token}${path}`);
    expect((await read(page("/feed.json"))).items).toEqual([]);
    expect(await (await page()).text()).toContain("Rien pour l’instant");
    expect((await page(`/${p!.id}`)).status).toBe(404);

    expect((await w.bob("PATCH", `/api/publications/${p!.id}`, { visibility: "link" })).status).toBe(404);
    for (const bad of ["public", "space", 1]) expect((await w.call("PATCH", `/api/publications/${p!.id}`, { visibility: bad })).status).toBe(400);
    expect((await w.call("PATCH", `/api/publications/${p!.id}`, { visibility: "link" })).status).toBe(200);
    const feed = await read(page("/feed.json"));
    expect(feed.feed_url).toBe(`https://share.example/api/flux/${token}/feed.json`);
    expect(feed.items).toEqual([expect.objectContaining({ id: p!.id, url: `https://share.example/api/flux/${token}/${p!.id}`, title: "Teams & co : décembre 2026", summary: "1 contenu retenu. Coup de cœur : Title one", _sigma: { v: 1, type: "report", channel: ch.id, visibility: "link", origin: { kind: "app", ref: "radar" }, author: { kind: "app", name: "Radar" } } })]);
    expect(await (await page()).text()).toContain("décembre 2026");
    const report = await page(`/${p!.id}`);
    expect(await report.text()).toContain("Title one");
    expect(Object.fromEntries(["content-security-policy", "cache-control", "referrer-policy", "x-robots-tag"].map((h) => [h, report.headers.get(h)]))).toEqual({ "content-security-policy": expect.stringContaining("default-src 'none'"), "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });

    await w.call("PATCH", `/api/publications/${p!.id}`, { visibility: "private" });
    expect((await page(`/${p!.id}`)).status).toBe(404);
  });

  it("keeps to itself the user's sources gone silent and what is proposed to them", async () => {
    const w = await world();
    await w.add("one");
    const ch = await w.finish();
    const [r] = await w.reports.list(ALICE);
    const content = { ...r!.content, silent: [{ name: "Quiet source", why: "x" }], discovery: { title: "Proposed show", url: null, why: "x" } };
    await w.db.run("UPDATE reports SET content = ? WHERE id = ?", [JSON.stringify(content), r!.id]);
    await w.call("PATCH", `/api/publications/${ch.publications[0]!.id}`, { visibility: "link" });
    const { token } = await w.open({ channelId: ch.id });
    for (const path of ["", `/${ch.publications[0]!.id}`, "/feed.json", "/feed.xml"]) {
      const text = await (await w.door.request(`/api/flux/${token}${path}`)).text();
      expect(text).toContain("Title one");
      expect(text).not.toMatch(/Quiet source|Proposed show/);
    }
  });
});

describe("a project read elsewhere", () => {
  it("is what touches it, read or not, newest first, and nothing else of Radar", async () => {
    const w = await world();
    const other = await w.store.createFollow(ALICE, { name: "Camille", category: "personne", kind: null, progress: null });
    const project = (await (await w.call("POST", "/api/projects", { name: "Clipping", words: ["hook"], follows: [other.id] })).json()) as { id: string };
    await w.add("elsewhere");
    await w.add("a hook", { publishedAt: "2026-12-07T00:00:00.000Z" });
    const post = await w.add("post", { followId: other.id, summary: "What it says" });
    const no = await w.add("refused", { followId: other.id });
    await w.store.updateItem(ALICE, post.id, { seen: true });
    await w.store.updateItem(ALICE, no.id, { feedback: "not" });
    const { token, access } = await w.open({ projectId: project.id });
    expect(access).toMatchObject({ projectId: project.id, recipe: null, channelId: null });
    const news = () => w.door.request("/api/flux/publications", { headers: { authorization: `Bearer ${token}` } });
    expect(await read(news())).toMatchObject({ name: "Clipping", kind: "project", total: 2, publications: [{ title: "Title post", summary: "What it says" }, { title: "Title a hook" }] });
    expect((await read(w.door.request(`/api/flux/${token}/feed.json`))).items).toHaveLength(2);
    expect((await w.door.request(`/api/flux/${token}`)).status).toBe(404); // no page: it is not a channel
    expect((await w.bob("POST", "/api/accesses", { name: "x", projectId: project.id })).status).toBe(404);
    await w.call("DELETE", `/api/projects/${project.id}`);
    expect((await news()).status).toBe(401);
  });

  it("leaves the addresses given before as they were", () => {
    const db = openSqlite(":memory:");
    for (const f of readdirSync(MIGRATIONS_DIR).sort().filter((f) => f < "0021")) db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
    db.exec("INSERT INTO users (id, display_name, created_at) VALUES ('u', 'U', 'x'); INSERT INTO accesses (id, user_id, name, recipe, token_hash, created_at) VALUES ('a', 'u', 'Reader', 'Travail', 'h', 'x')");
    db.exec(readFileSync(join(MIGRATIONS_DIR, "0021_project_access.sql"), "utf8"));
    expect(db.prepare("SELECT * FROM accesses").all()).toEqual([{ id: "a", user_id: "u", name: "Reader", recipe: "Travail", channel_id: null, project_id: null, token_hash: "h", created_at: "x", last_used_at: null }]);
    expect(() => db.exec("UPDATE accesses SET channel_id = 'c'")).toThrow(/CHECK/);
  });
});

describe("an address", () => {
  it("is shown once, kept as a hash, used, and cut by its user only", async () => {
    const w = await world();
    const { token, access } = await w.open({ recipe: "Travail" });
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(await w.db.all("SELECT * FROM accesses"))).not.toContain(token);
    const list = async () => (await (await w.call("GET", "/api/accesses")).json()) as object;
    expect(await list()).toEqual({ origin: null, accesses: [{ id: access.id, name: "My reader", recipe: "Travail", channelId: null, projectId: null, createdAt: "2026-12-10T10:00:00.000Z", lastUsedAt: null }] });
    expect(JSON.stringify(await (await w.call("GET", "/api/account/export")).json())).not.toContain(token);
    expect((await w.door.request(`/api/flux/${token}/feed.json`)).status).toBe(200);
    expect(await list()).toMatchObject({ accesses: [{ lastUsedAt: "2026-12-10T10:00:00.000Z" }] });
    expect((await w.bob("DELETE", `/api/accesses/${access.id}`)).status).toBe(404);
    expect((await w.call("DELETE", `/api/accesses/${access.id}`)).status).toBe(204);
    expect((await w.door.request(`/api/flux/${token}/feed.json`)).status).toBe(404);
    expect((await w.door.request("/api/flux/publications", { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it("opens no other user's channel, and goes with its user", async () => {
    const w = await world();
    const ch = await w.finish();
    expect((await w.bob("POST", "/api/accesses", { name: "x", channelId: ch.id })).status).toBe(404);
    const { token } = await w.open({ channelId: ch.id });
    await w.store.deleteUser(ALICE);
    expect((await w.door.request(`/api/flux/${token}/feed.json`)).status).toBe(404);
  });

  it("is shown by the page with what it opens", () => {
    expect(accessLine({ name: "Team", lastUsedAt: null })).toBe("Team · jamais lu");
    expect(accessUrls("https://r.example", { access: { channelId: "c" }, token: "t" }).map((u: { url: string }) => u.url)).toEqual(["https://r.example/api/flux/t", "https://r.example/api/flux/t/feed.xml", "https://r.example/api/flux/t/feed.json", "t"]);
    expect(accessUrls("https://r.example", { access: { channelId: null }, token: "t" })).toHaveLength(3);
    expect(accessUrls("https://r.example", { access: { projectId: "p" }, token: "t" })[0].url).toBe("t"); // the key first: the Console asks for it
  });
});

describe("the door for the readers outside", () => {
  it("answers what is shared and nothing else, whatever host is named", async () => {
    const w = await world();
    for (const path of ["/", "/api/items", "/api/follows", "/api/accesses", "/api/channels", "/auth/me", "/sw.js", "/api/flux", "/api/flux/x/feed.json"]) {
      expect((await w.door.request(path, { headers: { host: "127.0.0.1:8790" } })).status).toBe(404);
    }
    const { token } = await w.open({ recipe: "Travail" });
    expect((await w.door.request(`/api/flux/${token}/feed.json`, { method: "POST" })).status).toBe(404);
  });

  it("needs its own port and an https origin, together", () => {
    expect(shareFrom({}, 8790)).toBeNull();
    expect(shareFrom({ RADAR_SHARE_PORT: "8791", RADAR_SHARE_ORIGIN: "https://r.example" }, 8790)).toEqual({ port: 8791, origin: "https://r.example" });
    for (const [RADAR_SHARE_PORT, RADAR_SHARE_ORIGIN] of [["8791", ""], ["", "https://r.example"], ["8790", "https://r.example"], ["x", "https://r.example"], ["8791", "http://r.example"], ["8791", "https://r.example/path"]]) {
      expect(() => shareFrom({ RADAR_SHARE_PORT, RADAR_SHARE_ORIGIN }, 8790)).toThrow(/RADAR_SHARE/);
    }
  });
});
