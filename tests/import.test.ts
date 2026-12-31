// « Exporter mes données » read back, and the lists of feeds (OPML): what comes back, the merge, the files refused.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { main as restoreCli } from "../src/export/restore-cli.ts";
import { parseOpml } from "../src/export/opml.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { ActionStore } from "../src/store/actions.ts";
import { IdeaStore } from "../src/store/ideas.ts";
import { ReportStore } from "../src/store/reports.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { TrialStore } from "../src/store/trials.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { importView } from "../web/import.js";

async function radar() {
  const db = sqliteDb(memoryDb());
  const store = new Store(db);
  await store.ensureUser(ALICE, "Alice");
  const app = createRadar({ db, auth: { mode: "local", userId: ALICE } });
  const get = async (path: string) => (await app.request(path)).text();
  const send = async (text: string, apply = false) => {
    const r = await app.request("/api/account/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, apply }) });
    return { status: r.status, json: (await r.json()) as Record<string, never> };
  };
  return { db, store, app, get, send };
}

/** A Radar with some of everything. */
async function full() {
  const r = await radar();
  const sources = new SourceStore(r.db);
  const theme = await r.store.createFollow(ALICE, { name: "Management", category: "theme", kind: null, progress: null, report: { every: "monthly", email: true, notify: false, summary: false } });
  const film = await r.store.createFollow(ALICE, { name: "Un film", category: "oeuvre", kind: "film", progress: null, status: "watchlist" });
  await sources.add(ALICE, theme.id, { source: "rss", ref: "https://news.example/feed?a=1&b=2", settings: { kind: "article" } });
  const add = (followId: string, n: number, url: string) => r.store.addItem(ALICE, { followId, source: "rss", externalId: `x${n}`, title: `Article ${n}`, summary: `Résumé ${n}`, url, publishedAt: new Date().toISOString(), priority: "week" });
  const [one, two] = [await add(theme.id, 1, "https://news.example/1"), await add(theme.id, 2, "https://news.example/2")];
  await add(film.id, 3, "https://news.example/3");
  await r.store.updateItem(ALICE, one!.id, { seen: true, feedback: "useful", saved: true });
  await r.store.updateSettings(ALICE, { digestFrequency: "daily", discover: true });
  const report = await new ReportStore(r.db).buildNow(ALICE, theme.id);
  const actions = new ActionStore(r.db);
  const project = await actions.saveProject(ALICE, { name: "Atelier", words: ["feedback"], follows: [theme.id], about: "Former", ideas: false });
  await actions.add(ALICE, { id: two!.id, url: two!.url }, { kind: "task", title: "Lire", note: "", day: null, time: null, projectId: project.id });
  await new TrialStore(r.db).add(ALICE, { reportId: report!.id, title: "Essayer", article: "Article 1", url: null, askOn: "2027-02-01" });
  await new IdeaStore(r.db).keep(ALICE, project.id, [{ itemId: one!.id, title: "Une idée", test: "", article: "Article 1", url: null }]);
  return r;
}

/** What of an export comes back. */
const compared = (text: string) => {
  const { follows, items, settings, reports, projects, actions, trials, ideas } = JSON.parse(text) as Record<string, unknown>;
  return { follows, items, settings, reports, projects, actions, trials, ideas };
};

describe("« Exporter mes données » read back", () => {
  it("gives a new Radar all it held, writes nothing before the user says so, and adds nothing twice", async () => {
    const from = await full();
    const text = await from.get("/api/account/export");
    const to = await radar();
    const empty = compared(await to.get("/api/account/export"));

    const seen = await to.send(text);
    expect(seen).toMatchObject({ status: 200, json: { kind: "radar", applied: false, nothing: false, follows: { added: expect.arrayContaining(["Management", "Un film"]) as string[] }, sources: { added: 1 }, items: { added: 3 }, more: { reports: 1, projects: 1, actions: 1, trials: 1, ideas: 1 }, settings: true, refused: 0 } });
    expect(compared(await to.get("/api/account/export"))).toEqual(empty);

    expect((await to.send(text, true)).json).toMatchObject({ applied: true });
    expect(compared(await to.get("/api/account/export"))).toEqual(compared(text));
    expect((await to.send(text, true)).json).toMatchObject({ nothing: true });
    expect(await to.db.first("SELECT COUNT(*) AS n FROM reports WHERE email = 1")).toEqual({ n: 0 }); // an old report never leaves again
  });

  it("completes a Radar that has data, keeps what the user has there, and points to its own follows", async () => {
    const from = await full();
    const text = await from.get("/api/account/export");
    const to = await radar();
    const mine = await to.store.createFollow(ALICE, { name: "management", category: "theme", kind: null, progress: null });
    await to.store.addItem(ALICE, { followId: mine.id, source: "rss", externalId: "x1", title: "Article 1", priority: "now" });
    await to.store.updateSettings(ALICE, { digestFrequency: "off" });
    expect((await to.send(text, true)).json).toMatchObject({ settings: false, items: { added: 2, marked: 1 }, more: { reports: 1 } });
    const after = compared(await to.get("/api/account/export")) as { follows: { id: string; name: string }[]; settings: object; reports: { followId: string }[]; items: { externalId: string; seen: boolean; savedAt: string | null }[]; projects: { follows: string[] }[] };
    expect(after.follows.map((f) => f.name).sort()).toEqual(["Un film", "management"]);
    expect([after.settings, after.reports[0]!.followId, after.projects[0]!.follows]).toMatchObject([{ digestFrequency: "off" }, mine.id, [mine.id]]);
    expect(after.items.find((i) => i.externalId === "x1")).toMatchObject({ seen: true, savedAt: expect.any(String) as string });
    expect((await to.send(text)).json).toMatchObject({ nothing: true });
  });

  it("leaves a bad entry out and says it, and takes no address that is not of the web", async () => {
    const text = await (await full()).get("/api/account/export");
    const v = JSON.parse(text) as { reports: { content: unknown }[]; items: { url: string; priority: string }[]; trials: object[] };
    v.reports[0]!.content = { sections: 3 };
    v.items[0]!.url = "javascript:alert(1)";
    v.items[1]!.priority = "urgent";
    v.trials.push({ id: "t" });
    const to = await radar();
    expect(await to.send(JSON.stringify(v), true)).toMatchObject({ status: 200, json: { refused: 3, items: { added: 2 }, more: { reports: 0, trials: 1 } } });
    expect((await to.app.request("/api/reports")).status).toBe(200);
    expect(await to.get("/api/account/export")).not.toContain("javascript:");
  });

  it.each([
    ["{half", /abîmé/],
    ['{"format":"other/1"}', /n’est pas un export/],
    ['{"format":"radar-export/2","follows":[]}', /mets Radar à jour/],
    ['{"format":"radar-export/1"}', /liste de suivis/],
    ["<opml", /abîmé/],
    ["<html><body>x</body></html>", /abîmé/],
    ["<opml><body></body></opml>", /aucun flux/],
    ["", /vide/],
  ])("refuses %j and writes nothing", async (text, why) => {
    const to = await radar();
    const r = await to.send(text, true);
    expect([r.status, r.json.error]).toEqual([400, expect.stringMatching(why)]);
    expect(await to.store.listFollows(ALICE)).toEqual([]);
  });

  it("is read by the command line too, from the same file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-import-"));
    const file = join(dir, "radar-export.json");
    writeFileSync(file, await (await full()).get("/api/account/export"));
    const env = { RADAR_DB: join(dir, "data", "radar.db") };
    expect(await restoreCli(["--from-file", file, "--apply"], env)).toMatchObject({ code: 0, lines: expect.arrayContaining(["  follows: 2 added (Management, Un film), 0 updated, 0 kept", "  reports: 1 added, projects: 1 added, actions: 1 added, trials: 1 added, ideas: 1 added"]) as string[] });
    expect(await restoreCli(["--from-file", join(dir, "none.json")], env)).toMatchObject({ code: 1 });
  });
});

describe("the lists of feeds (OPML)", () => {
  const CHANNEL = `UC${"a".repeat(22)}`;
  const OTHER = `<?xml version="1.0"?><opml version="1.0"><body>
    <outline text="RH &amp; droit"><outline type="rss" text="A" xmlUrl="https://a.example/rss?x=1&amp;y=2"/><outline type="rss" xmlUrl="https://b.example/rss"/><outline type="rss" xmlUrl="https://b.example/rss"/></outline>
    <outline type="rss" text="Seul" xmlUrl="https://c.example/atom"/>
    <outline type="rss" text="Chaîne" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL}"/>
    <outline type="rss" text="Fichier" xmlUrl="file:///etc/passwd"/></body></opml>`;

  it("make a theme of each folder and of each feed alone, without what Radar does not read", async () => {
    const to = await radar();
    expect((await to.send(OTHER, true)).json).toMatchObject({ kind: "opml", follows: { added: ["RH & droit", "Seul"] }, sources: { added: 3 }, refused: 2 });
    expect((await to.send(OTHER, true)).json).toMatchObject({ nothing: true, refused: 2 });
    const kept = await to.db.all<{ ref: string }>("SELECT ref FROM follow_sources ORDER BY ref");
    expect(kept.map((s) => s.ref)).toEqual(["https://a.example/rss?x=1&y=2", "https://b.example/rss", "https://c.example/atom"]);
    const withKey = parseOpml(OTHER, adaptersFor({ RADAR_YOUTUBE_KEY: "invented" }));
    expect([withKey.follows.at(-1), withKey.refused]).toMatchObject([{ name: "Chaîne", sources: [{ source: "youtube", ref: `https://www.youtube.com/channel/${CHANNEL}` }] }, 1]);
  });

  it("go out and come back as they were, their follows of the same family", async () => {
    const from = await full();
    const person = await from.store.createFollow(ALICE, { name: 'Une "autrice" <&>', category: "personne", kind: null, progress: null });
    await new SourceStore(from.db).add(ALICE, person.id, { source: "youtube", ref: `https://www.youtube.com/channel/${CHANNEL}`, settings: {} });
    await new SourceStore(from.db).add(ALICE, person.id, { source: "rss", ref: "https://blog.example/feed", settings: { kind: "article" } });
    const { follows } = parseOpml(await from.get("/api/account/opml"), adaptersFor({ RADAR_YOUTUBE_KEY: "invented" }));
    expect(follows.map(({ name, category, sources }) => ({ name, category, refs: sources.map((s) => s.ref) }))).toEqual([
      { name: 'Une "autrice" <&>', category: "personne", refs: [`https://www.youtube.com/channel/${CHANNEL}`, "https://blog.example/feed"] },
      { name: "Management", category: "theme", refs: ["https://news.example/feed?a=1&b=2"] },
    ]);
  });
});

it("shows what a file would add, its names escaped", () => {
  const r = { kind: "radar", applied: false, follows: { added: ["<b>A</b>"], updated: [], kept: 0 }, sources: { added: 2 }, items: { added: 1, marked: 0 }, more: { actions: 2 }, settings: false, refused: 1 };
  const html = importView(r) as string;
  expect(html).toContain("1 suivi : &lt;b&gt;A&lt;/b&gt;");
  expect(html).toContain("2 choses à faire");
  expect(html).toContain("1 entrée illisible laissée");
  expect(importView({ ...r, follows: { added: [], updated: [] }, sources: { added: 0 }, items: { added: 0, marked: 0 }, more: {}, refused: 0 })).toContain("Rien à ajouter");
});
