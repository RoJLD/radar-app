// What the user publishes themselves: written, corrected, taken back, read by their own tools, and apart from the watch.
// No network; invented content.
import { openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { shareDoor } from "../src/api/flux.ts";
import { createRadar } from "../src/api/radar.ts";
import { type Creation, publicationOfCreation, tagOf } from "../src/core/creations.ts";
import type { Publication } from "../src/core/publication.ts";
import { ActionStore } from "../src/store/actions.ts";
import { CreationStore } from "../src/store/creations.ts";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SharingStore } from "../src/store/sharing.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { audience, creationLine, draftLine, draftName, searched, themesOf } from "../web/creations.js";
// @ts-expect-error the same
import { yearHtml, yearsOf, yearView } from "../web/year.js";
// @ts-expect-error the same
import { quickFields, sharedWords } from "../web/quick.js";
// @ts-expect-error the same
import { sharedLink } from "../web/links.js";

const APP = { type: "app", title: "Budget", body: "Un simulateur.\n\nPour **décider**.", url: "https://x.example/budget", theme: "Théâtre & co" };

async function world() {
  let t = Date.parse("2027-01-03T10:00:00Z");
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const [store, reports, creations, actions] = [new Store(db, now), new ReportStore(db, now), new CreationStore(db, now), new ActionStore(db, now)];
  const sharing = new SharingStore(db, reports, now);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const as = (userId: string) => {
    const app = createRadar({ db, auth: { mode: "local", userId }, store, reports, sharing, creations, actions });
    return async (method: string, path: string, body?: unknown) => {
      const r = await app.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      const said = await r.text();
      return { status: r.status, json: said ? JSON.parse(said) : null };
    };
  };
  const door = shareDoor({ store, sharing, actions, creations, origin: "https://share.example", now });
  return { db, store, door, alice: as(ALICE), bob: as(BOB), at: (iso: string) => (t = Date.parse(iso)) };
}

describe("a publication of one's own", () => {
  it("is written, corrected and taken back by its user alone, its content then erased", async () => {
    const w = await world();
    const made = await w.alice("POST", "/api/creations", APP);
    expect(made).toMatchObject({ status: 201, json: { ...APP, createdAt: "2027-01-03T10:00:00.000Z", updatedAt: null } });
    const path = `/api/creations/${made.json.id}`;
    w.at("2027-01-04T10:00:00Z");
    await w.alice("POST", "/api/creations", { type: "note", title: "Un avis", body: "Court." });
    expect((await w.bob("GET", "/api/creations")).json).toEqual([]);
    expect((await w.bob("PUT", path, APP)).status).toBe(404);
    expect((await w.bob("DELETE", path)).status).toBe(404);
    expect((await w.alice("PUT", path, { ...APP, title: "Budget 2" })).json).toMatchObject({ title: "Budget 2", createdAt: "2027-01-03T10:00:00.000Z", updatedAt: "2027-01-04T10:00:00.000Z" });
    expect((await w.alice("GET", "/api/creations")).json.map((c: Creation) => c.title)).toEqual(["Un avis", "Budget 2"]);
    expect((await w.alice("GET", "/api/account/export")).json.creations).toHaveLength(2);
    expect((await w.alice("DELETE", path)).status).toBe(204);
    for (const [method, body] of [["DELETE"], ["PUT", APP]] as const) expect((await w.alice(method, path, body)).status).toBe(404);
    expect(JSON.stringify(await w.db.all("SELECT * FROM creations"))).not.toMatch(/Budget|simulateur|x\.example/);
    await w.store.deleteUser(ALICE);
    expect(await w.db.all("SELECT * FROM creations")).toEqual([]);
  });

  it("needs a known type, a title, and a text or an https link", async () => {
    const w = await world();
    for (const bad of [{ type: "video" }, { title: " " }, { title: "x".repeat(201) }, { body: "", url: "" }, { body: 1 }, { url: "http://x.example" }, { url: "javascript:alert(1)" }, { url: "https://me:secret@x.example" }, { theme: "x".repeat(61) }]) {  // gitleaks:allow public-check:allow (an invented address, refused)
      expect((await w.alice("POST", "/api/creations", { ...APP, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await w.alice("POST", "/api/creations", { ...APP, body: "" })).status).toBe(201);
    expect((await w.alice("POST", "/api/creations", { ...APP, url: "" })).status).toBe(201);
  });

  it("has the network's form, private and signed by a person", () => {
    const c = { id: "i", ...APP, photo: null, photos: [], createdAt: "2027-01-03T10:00:00.000Z", updatedAt: null } as Creation;
    expect(publicationOfCreation(c, "Alice")).toEqual({ v: 1, id: "i", channel: "mes-creations", author: { kind: "person", name: "Alice" }, type: "app", title: "Budget", summary: "Un simulateur. Pour **décider**.", body: APP.body, url: APP.url, tags: ["theatre-co"], published_at: c.createdAt, visibility: "private", origin: { kind: "channel", ref: "mes-creations" } });
    expect(publicationOfCreation({ ...c, body: "x".repeat(900), theme: "!!" }, "A")).toMatchObject({ summary: `${"x".repeat(499)}…` });
    expect(publicationOfCreation({ ...c, theme: "!!" }, "A")).not.toHaveProperty("tags");
    expect(tagOf(`${"a".repeat(63)} b`)).toMatch(/^a{63}$/);
  });
});

describe("one's publications read by a tool", () => {
  it("are all there, corrected and removed ones told since a date, and nothing of the watch", async () => {
    const w = await world();
    const follow = await w.store.createFollow(ALICE, { name: "Secret theme", category: "theme", kind: null, progress: null });
    await w.store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: "e", title: "Secret article", detail: "Secret source", url: "https://secret.example/", priority: "now", publishedAt: null });
    const first = (await w.alice("POST", "/api/creations", APP)).json as Creation;
    const second = (await w.alice("POST", "/api/creations", { ...APP, title: "Autre" })).json as Creation;
    const opened = await w.alice("POST", "/api/accesses", { name: "My reader", creations: true });
    expect(opened).toMatchObject({ status: 201, json: { access: { creations: true, recipe: null, channelId: null, projectId: null } } });
    const { token } = opened.json as { token: string };
    const api = async (query = "") => (await (await w.door.request(`/api/flux/publications${query}`, { headers: { authorization: `Bearer ${token}` } })).json()) as { kind: string; total: number; publications: Publication[]; removed: object[] };
    expect(await api()).toMatchObject({ kind: "creations", total: 2, publications: [{ title: "Autre", visibility: "private" }, { title: "Budget" }], removed: [] });
    w.at("2027-01-05T10:00:00Z");
    await w.alice("PUT", `/api/creations/${first.id}`, { ...APP, title: "Budget 2" });
    await w.alice("DELETE", `/api/creations/${second.id}`);
    expect(await api("?since=2027-01-04T00:00:00Z")).toMatchObject({ total: 1, publications: [{ id: first.id, title: "Budget 2", updated_at: "2027-01-05T10:00:00.000Z" }], removed: [{ id: second.id, deleted_at: "2027-01-05T10:00:00.000Z" }] });
    for (const file of ["feed.json", "feed.xml"]) {
      const text = await (await w.door.request(`/api/flux/${token}/${file}`)).text();
      expect(text).toContain("Budget 2");
      expect(text).not.toMatch(/secret/i);
    }
    expect((await w.door.request(`/api/flux/${token}`)).status).toBe(404); // no page to share
    expect(((await w.bob("GET", "/api/accesses")).json as { accesses: object[] }).accesses).toEqual([]);
  });

  it("leaves the addresses given before as they were", () => {
    const db = openSqlite(":memory:");
    for (const f of readdirSync(MIGRATIONS_DIR).sort().filter((f) => f < "0022")) db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
    db.exec("INSERT INTO users (id, display_name, created_at) VALUES ('u', 'U', 'x'); INSERT INTO projects (id, user_id, name, words, created_at) VALUES ('p', 'u', 'P', '[]', 'x'); INSERT INTO accesses (id, user_id, name, project_id, token_hash, created_at) VALUES ('a', 'u', 'Reader', 'p', 'h', 'x')");
    db.exec(readFileSync(join(MIGRATIONS_DIR, "0022_creations.sql"), "utf8"));
    expect(db.prepare("SELECT * FROM accesses").all()).toEqual([{ id: "a", user_id: "u", name: "Reader", recipe: null, channel_id: null, project_id: "p", creations: 0, token_hash: "h", created_at: "x", last_used_at: null }]);
    expect(() => db.exec("UPDATE accesses SET creations = 1")).toThrow(/CHECK/);
  });
});

it("the page says what each one is, and offers the themes already used", () => {
  const c = { type: "note", theme: "Management", createdAt: "2027-01-03T12:00:00.000Z", updatedAt: null };
  expect(creationLine(c)).toBe("Idée ou avis · Management · 3 janvier 2027");
  expect(creationLine({ ...c, theme: "", updatedAt: "2027-01-05T12:00:00.000Z" })).toBe("Idée ou avis · 3 janvier 2027 · corrigé le 5 janvier 2027");
  expect(themesOf([c, c, { theme: "" }, { theme: "Argent" }])).toEqual(["Argent", "Management"]);
});

describe("a draft", () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 10, 8, 0, 2, 0, 3, 1, 1, 17, 0xff, 0xda, 0, 5, 1, 1, 0, 7, 0xff, 0xd9]).toString("base64");

  it("is its user's alone, told to no reader, until it is published, dated that day", async () => {
    const w = await world();
    const made = await w.alice("POST", "/api/creations", { type: "photo", photo: JPEG, draft: true });
    expect(made).toMatchObject({ status: 201, json: { title: "", photo: { width: 3, height: 2 } } });
    const path = `/api/creations/${made.json.id}`;
    const { token } = (await w.alice("POST", "/api/accesses", { name: "r", creations: true })).json as { token: string };
    const read = async () => (await (await w.door.request("/api/flux/publications", { headers: { authorization: `Bearer ${token}` } })).json()) as { total: number; removed: object[] };
    const photo = async () => (await w.door.request(`/api/flux/${token}/photos/${made.json.id}.jpg`)).status;
    expect((await w.alice("GET", "/api/creations")).json).toEqual([]);
    expect((await w.alice("GET", "/api/creations/drafts")).json).toHaveLength(1);
    expect((await w.bob("GET", "/api/creations/drafts")).json).toEqual([]);
    expect((await w.bob("PUT", path, { type: "note", title: "x" })).status).toBe(404);
    expect(await read()).toMatchObject({ total: 0, removed: [] });
    expect(await photo()).toBe(404);
    expect((await w.alice("GET", "/api/account/export")).json).toMatchObject({ creations: [], creationDrafts: [{ photo: { data: JPEG } }] });

    w.at("2027-01-04T10:00:00Z");
    expect((await w.alice("PUT", path, { type: "photo", title: "Un soir", draft: true })).json).toMatchObject({ title: "Un soir", photo: { width: 3 }, updatedAt: "2027-01-04T10:00:00.000Z" });
    expect(await read()).toMatchObject({ total: 0 });
    w.at("2027-01-06T10:00:00Z");
    expect((await w.alice("PUT", path, { type: "photo", title: "Un soir" })).json).toMatchObject({ createdAt: "2027-01-06T10:00:00.000Z", updatedAt: null, photo: { width: 3 } });
    expect((await w.alice("GET", "/api/creations/drafts")).json).toEqual([]);
    expect(await read()).toMatchObject({ total: 1 });
    expect(await photo()).toBe(200);
    expect((await w.alice("PUT", path, { type: "photo", title: "Un soir", draft: true })).status).toBe(400);
  });

  it("may lack anything but not everything, keeps the limits, and leaves nothing once deleted", async () => {
    const w = await world();
    for (const bad of [{ type: "note" }, { type: "photo" }, { type: "video", title: "x" }, { type: "note", url: "javascript:alert(1)" }, { type: "note", photo: JPEG }, { type: "note", title: "x", draft: "yes" }]) expect((await w.alice("POST", "/api/creations", { draft: true, ...bad })).status, JSON.stringify(bad)).toBe(400);
    const { id } = (await w.alice("POST", "/api/creations", { type: "photo", photo: JPEG, draft: true, proposal: "pub_x_1" })).json as Creation;
    expect(await w.db.all("SELECT ref FROM creation_answers")).toEqual([{ ref: "pub_x_1" }]);
    expect((await w.alice("PUT", `/api/creations/${id}`, { type: "app", title: "x" })).status).toBe(400); // not enough to publish
    expect((await w.alice("DELETE", `/api/creations/${id}`)).status).toBe(204);
    for (const table of ["creations", "creation_photos"]) expect(await w.db.all(`SELECT * FROM ${table}`)).toEqual([]);
  });

  it("is named by what it has", () => {
    const c = { type: "note", title: "", body: "Une idée\net la suite", url: null, theme: "", createdAt: "2027-01-03T12:00:00.000Z", updatedAt: null };
    expect([c, { ...c, title: "T" }, { ...c, body: "", url: "https://x.example" }, { ...c, body: "" }].map(draftName)).toEqual(["Une idée", "T", "https://x.example", "Sans titre"]);
    expect(draftLine(c)).toBe("Brouillon · Idée ou avis · écrit le 3 janvier 2027");
  });
});

describe("a few words published in one go", () => {
  const now = new Date("2027-01-03T12:00:00Z");

  it("give the title, the text and the link, which the server takes", async () => {
    const w = await world();
    const long = `${"mot ".repeat(60)}fin`;
    const cases: [string, boolean, object][] = [
      ["  Une idée  ", false, { type: "note", title: "Une idée", body: "", url: "" }],
      ["Une idée\n\nLa suite\nencore", false, { title: "Une idée", body: "La suite\nencore" }],
      ["Mon app\nhttps://x.example/a.", false, { title: "Mon app", url: "https://x.example/a" }],
      ["https://www.x.example/a", false, { title: "x.example", body: "", url: "https://www.x.example/a" }],
      ["Deux https://a.example https://b.example", false, { url: "" }],
      ["Chez moi http://immich.home/1", false, { url: "" }],
      [long, false, { title: `${"mot ".repeat(48)}mot…`, body: long }],
      ["", true, { type: "photo", title: "Photo du 3 janvier 2027", body: "", url: "" }],
      ["Un soir\nhttps://x.example", true, { title: "Un soir", body: "https://x.example", url: "" }],
    ];
    for (const [said, photo, fields] of cases) {
      const f = quickFields(said, photo, now);
      expect(f, said).toMatchObject(fields);
      expect(f.title.length).toBeLessThanOrEqual(200);
      if (!photo) expect((await w.alice("POST", "/api/creations", f)).status, said).toBe(201);
    }
  });

  it("come from another app only when they are for this tab", () => {
    expect(sharedWords("?v=publier&title=Un+titre&text=Un+titre+et+la+suite")).toEqual({ text: "Un titre et la suite", photo: false });
    expect(sharedWords("?v=publier&text=a&title=a&photo=1")).toEqual({ text: "a", photo: true });
    expect(sharedWords("?v=publier&ecrire=1")).toEqual({ text: "", photo: false });
    expect(sharedWords("?v=publier")).toBeNull();
    expect(sharedWords("?text=https://x.example")).toBeNull();
    expect(sharedLink("?text=https://x.example")).toMatchObject({ url: "https://x.example" });
    expect(sharedLink("?v=publier&text=https://x.example&photo=1")).toBeNull();
  });
});

describe("what was published, found again", () => {
  const of = (title: string, createdAt: string, more: object = {}) => ({ type: "note", title, body: "", url: null, theme: "", photos: [], createdAt, updatedAt: null, ...more });
  const list = [
    of("L’été à Sète", "2027-07-03T12:00:00.000Z", { type: "photo", theme: "Voyage", photos: [{ width: 1, height: 1 }] }),
    of("Budget", "2027-01-20T12:00:00.000Z", { type: "app", url: "https://x.example/argent" }),
    of("<b>Une idée", "2027-01-03T12:00:00.000Z", { body: "Pour l'accueil", theme: "Voyage" }),
    of("Avant", "2026-05-03T12:00:00.000Z"),
  ];
  const titles = (asked: string) => searched(list, asked).map((c: { title: string }) => c.title);

  it("by all its words, in any field, accents, case and apostrophes aside", () => {
    expect(titles("ete SETE")).toEqual(["L’été à Sète"]);
    expect(titles("l'été")).toEqual(["L’été à Sète"]);
    expect(titles("voyage idée")).toEqual(["<b>Une idée"]);
    expect(titles("argent")).toEqual(["Budget"]);
    expect(titles("janvier 2027")).toEqual(["Budget", "<b>Une idée"]);
    expect(titles("  ")).toHaveLength(4);
    expect(titles("budget sète")).toEqual([]);
  });

  it("by its year, month by month", () => {
    expect(yearsOf(list)).toEqual([2027, 2026]);
    const view = yearView(list, 2027);
    expect(view).toMatchObject({ total: 3, themes: [["Voyage", 2]], types: [["Application", 1], ["Idée ou avis", 1], ["Photo", 1]] });
    expect(view.months.map((m: { name: string; items: { title: string }[] }) => [m.name, m.items.map((i) => i.title)])).toEqual([["janvier", ["<b>Une idée", "Budget"]], ["juillet", ["L’été à Sète"]]]);
    const html = yearHtml(view, () => "PHOTO") as string;
    expect(html).toContain("3 publications");
    expect(html).toContain("&lt;b&gt;Une idée");
    expect(html.match(/PHOTO/g)).toHaveLength(1);
  });
});

it("the preview says who will read it, and never « you alone » when it could not check", () => {
  expect(audience([])).toBe("Qui le verra : toi uniquement.");
  expect(audience(["Mon lecteur", "Ma Console"])).toContain("toute personne qui a une adresse de ta chaîne (Mon lecteur, Ma Console)");
  expect(audience(null)).toContain("impossible à vérifier");
});
