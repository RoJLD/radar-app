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
import { creationLine, themesOf } from "../web/creations.js";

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
    const c = { id: "i", ...APP, photo: null, createdAt: "2027-01-03T10:00:00.000Z", updatedAt: null } as Creation;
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
