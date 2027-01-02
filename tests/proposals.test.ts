// What the user's other apps propose to publish: nothing until an app is allowed, never published by itself, read in
// the hub's journal and never kept. No network; invented content.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { journalUrl } from "../src/sources/index.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { appsHtml, proposalsHtml } from "../web/proposals.js";

// The last finished week of any day is found from today: the routes read the clock.
const DAY = 86_400_000;
const lastWeek = (() => { const d = new Date(); return new Date(d.getTime() - (((d.getUTCDay() + 6) % 7) + 4) * DAY).toISOString(); })();
const recent = new Date().toISOString();

let n = 0;
const row = (app: string, name: string, data: unknown, ts = lastWeek, more = {}) => ({ id: ++n, topic: `hub/${app}/${name}`, valid: true, duplicate: false, eventId: null, msg: { type: name, source: app, ts, version: 1, data }, ...more });
const publication = (app: string, id: string, more = {}) => row(app, "publication", { v: 1, id, author: { kind: "app", name: app }, type: "app", title: `Made ${id}`, summary: "Short.", url: "https://x.example/made", visibility: "private", origin: { kind: "app", ref: app }, published_at: recent, ...more }, recent);

const ROWS = () => [
  row("focus", "session_fin", { sessionId: "a", minutes: 50, outcome: "completed" }),
  row("focus", "session_fin", { sessionId: "b", minutes: 75, outcome: "partial" }),
  row("focus", "session_fin", { sessionId: "now", minutes: 25, outcome: "completed" }, recent),
  row("plantes", "arrosee", { plantId: "p", nom: "Ficus" }),
  publication("game-studio", "one"),
];

async function world(rows: unknown[] = ROWS(), journal: (userId: string) => string | null = (u) => (u === ALICE ? "" : null)) {
  const db = sqliteDb(memoryDb());
  const store = new Store(db);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const asked: string[] = [];
  const state = { down: false };
  const fetchFn = (async (input: string | URL | Request) => {
    const q = new URL(String(input)).searchParams;
    asked.push(q.get("topic")!);
    if (state.down) throw new TypeError("refused");
    const like = new RegExp(`^${q.get("topic")!.replace(/\+/g, "[^/]+")}$`);
    const events = (rows as { id: number; topic: string }[]).filter((r) => like.test(r.topic) && r.id > Number(q.get("after") ?? 0)).slice(0, Number(q.get("limit")));
    return Response.json({ events });
  }) as typeof fetch;
  const as = (userId: string) => {
    const app = createRadar({ db, auth: { mode: "local", userId }, store, journal, fetch: fetchFn });
    return async (method: string, path: string, body?: unknown) => {
      const r = await app.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      const said = await r.text();
      return { status: r.status, json: said ? JSON.parse(said) : null };
    };
  };
  const alice = as(ALICE);
  const proposals = async () => (await alice("GET", "/api/creations/proposals")).json;
  const allow = (app: string, allowed = true) => alice("PUT", `/api/creations/apps/${app}`, { allowed });
  return { db, alice, bob: as(BOB), proposals, allow, asked, state };
}

describe("what the apps propose to publish", () => {
  it("is nothing until an app is allowed, whose facts alone are then read", async () => {
    const w = await world();
    expect(await w.proposals()).toEqual({ available: true, problem: null, proposals: [], apps: [{ id: "focus", name: "App Focus", allowed: false }, { id: "game-studio", name: "Game studio", allowed: false }, { id: "plantes", name: "Plantes", allowed: false }] });
    expect(w.asked).toEqual(["hub/+/publication"]);
    expect((await w.allow("focus")).status).toBe(204);
    const { proposals } = await w.proposals();
    expect(proposals).toMatchObject([{ app: "focus", type: "note", title: "Ma semaine avec App Focus", body: "2 sessions de travail terminées, 2 h 05 en tout.", url: null }]);
    expect(w.asked).not.toContain("hub/plantes/arrosee");
    await w.allow("focus", false);
    expect((await w.proposals()).proposals).toEqual([]);
    expect(await w.db.all("SELECT * FROM creation_apps")).toEqual([]);
  });

  it("is published only by its user, and then proposed no more, even once taken back", async () => {
    const w = await world();
    await w.allow("game-studio");
    const [p] = (await w.proposals()).proposals;
    expect(p).toMatchObject({ ref: "pub_game-studio_one", type: "app", title: "Made one", body: "Short.", url: "https://x.example/made" });
    expect((await w.alice("GET", "/api/creations")).json).toEqual([]);
    expect((await w.alice("POST", "/api/creations", { type: "app", title: "", body: "x", proposal: p.ref })).status).toBe(400);
    expect((await w.proposals()).proposals).toHaveLength(1);
    const made = await w.alice("POST", "/api/creations", { type: p.type, title: "My words", body: p.body, url: p.url, proposal: p.ref });
    expect(made).toMatchObject({ status: 201, json: { title: "My words" } });
    expect((await w.proposals()).proposals).toEqual([]);
    await w.alice("DELETE", `/api/creations/${made.json.id}`);
    await w.alice("POST", "/api/creations/proposals", { ref: p.ref, dismissed: false });
    expect((await w.proposals()).proposals).toEqual([]);
  });

  it("is dropped once its app takes it back, unless the app announces it again", async () => {
    const back = (app: string, id: string) => row(app, "publication_retiree", { id, deleted_at: recent }, recent);
    const rows = [publication("creation", "apps/garden"), publication("creation", "apps/forge"), back("creation", "apps/garden"), back("focus", "apps/forge")];
    const w = await world(rows);
    await w.allow("creation");
    expect((await w.proposals()).proposals).toMatchObject([{ ref: "pub_creation_apps/forge", appName: "Création" }]);
    rows.push(publication("creation", "apps/garden"));
    expect((await w.proposals()).proposals).toHaveLength(2);
  });

  it("can be dismissed, and proposed again", async () => {
    const w = await world();
    await w.allow("plantes");
    const [p] = (await w.proposals()).proposals;
    expect(p.body).toBe("1 arrosage : Ficus.");
    await w.alice("POST", "/api/creations/proposals", { ref: p.ref, dismissed: true });
    expect((await w.proposals()).proposals).toEqual([]);
    await w.alice("POST", "/api/creations/proposals", { ref: p.ref, dismissed: false });
    expect((await w.proposals()).proposals).toHaveLength(1);
  });

  it("keeps the last version of a publication, and leaves out the watch, the forged and the refused", async () => {
    const forged = publication("game-studio", "forged");
    forged.msg.source = "focus";
    const w = await world([
      publication("game-studio", "one"),
      publication("game-studio", "one", { title: "Corrected", url: "http://127.0.0.1:1/x" }),
      publication("game-studio", "report", { type: "report" }),
      publication("game-studio", "public", { visibility: "public" }),
      { ...publication("game-studio", "refused"), valid: false },
      forged,
      publication("radar", "watch"),
    ]);
    await w.allow("game-studio");
    const read = await w.proposals();
    expect(read.proposals).toMatchObject([{ title: "Corrected", url: null }]);
    expect(read.apps.map((a: { id: string }) => a.id)).not.toContain("radar");
    expect((await w.allow("radar")).status).toBe(400);
  });

  it("reads past the first page of the journal", async () => {
    const w = await world(Array.from({ length: 501 }, () => row("focus", "session_fin", { minutes: 1 })));
    await w.allow("focus");
    expect((await w.proposals()).proposals[0].body).toMatch(/^501 sessions/);
  });

  it("says when the journal does not answer, the choices still there", async () => {
    const w = await world();
    await w.allow("focus");
    w.state.down = true;
    expect(await w.proposals()).toMatchObject({ available: true, problem: expect.stringMatching(/does not answer/), proposals: [], apps: [{ id: "focus", allowed: true }, { id: "plantes", allowed: false }] });
  });

  it("is for the household's owner, where Radar runs with the hub", async () => {
    const w = await world();
    expect((await w.bob("GET", "/api/creations/proposals")).json).toEqual({ available: false, apps: [], proposals: [], problem: null });
    expect(journalUrl({})).toBeNull();
    expect(journalUrl({ HUB_BUS_URL: "mqtt://127.0.0.1:1883" })).toBe("");
  });
});

it("the page shows the proposals with their words escaped, and nothing without the hub", () => {
  expect(proposalsHtml({ available: false })).toBe("");
  expect(proposalsHtml(null)).toBe("");
  const apps = [{ id: "focus", name: "App Focus", allowed: true }];
  const html = proposalsHtml({ available: true, apps, problem: null, proposals: [{ ref: "r", appName: "App Focus", title: "<b>x</b>", body: "", at: recent }] });
  expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  expect(proposalsHtml({ available: true, apps, problem: "down", proposals: [] })).toContain("ne répond pas");
  expect(proposalsHtml({ available: true, apps: [], problem: null, proposals: [] })).toContain("Aucune app");
  expect(appsHtml({ apps })).toContain("checked");
});
