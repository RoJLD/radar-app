// The restore of a GitHub export (wi-radar-github-import, SPEC §8.1, ADR « Radar's import of a GitHub export: its
// keys, its merge and its command »): the format checked, the round trip, the merge that never deletes, a second
// restore that changes nothing, the read from the repo through a fake GitHub, and the CLI. No network.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { collectExport, exportFiles, githubConfigFrom, pushExport, GithubError } from "../src/export/github.ts";
import { main as restoreCli, parseArgs, readFolderExport } from "../src/export/restore-cli.ts";
import { RestoreError, applyRestore, describePlan, largerProgress, parseExport, planRestore, readGithubExport, type ExportData } from "../src/export/restore.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { exportWorld } from "./export-world.ts";
import { fakeGithub } from "./fake-github.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";

const FIXTURE = join(import.meta.dirname, "..", "fixtures", "export");
const fixture = (name: string): string => readFileSync(join(FIXTURE, "radar", name), "utf8");
const fixtureData = (): ExportData => parseExport(fixture("follows.json"), fixture("history.json"));
/** The files the restore reads, which the fixture holds (the export's README.md summary is not read). */
const DATA_FILES = ["radar/follows.json", "radar/history.json"];

// an invented owner, repo and token
const REPO = "alice-example/radar-backup";
const TOKEN = "test-token-not-a-secret"; // an invented value the fake GitHub expects; gitleaks:allow
const ENV = { RADAR_GITHUB_REPO: REPO, RADAR_GITHUB_TOKEN: TOKEN };

async function emptyWorld(...users: string[]) {
  const db = sqliteDb(memoryDb());
  let n = 0;
  const store = new Store(db, () => new Date("2026-12-08T10:00:00Z"), () => `new-${++n}`);
  const sources = new SourceStore(db);
  for (const u of users.length ? users : [ALICE]) await store.ensureUser(u, u);
  const restore = async (userId = ALICE, data = fixtureData()) => {
    const plan = await planRestore(db, userId, data, { now: () => new Date("2026-12-08T10:00:00Z"), newId: () => `new-${++n}` });
    await applyRestore(db, plan);
    return plan;
  };
  const exported = async (userId = ALICE) => exportFiles(await collectExport(store, sources, userId)).files;
  return { db, store, sources, restore, exported };
}

describe("the export's fixture", () => {
  it("is what the export writes for tests/export-world.ts", async () => {
    const w = await exportWorld();
    const { files } = exportFiles(await collectExport(w.store, w.sources, ALICE));
    for (const path of DATA_FILES) expect(files[path], path).toBe(readFileSync(join(FIXTURE, path), "utf8"));
  });
});

describe("reading an export", () => {
  it("reads both files of radar-github-export/1", () => {
    const data = fixtureData();
    expect(data.follows.map((f) => f.name)).toEqual(["An | anime", "A film to see", "Night skies"]);
    expect(data.follows[0]).toMatchObject({ progress: { done: 2, total: 12, unit: "épisodes" }, link: "https://watch.example/anime/1", sources: [{ source: "anilist", ref: "101" }] });
    expect(data.seen).toHaveLength(4);
  });

  it("refuses another format with a clear message, naming the file", () => {
    const history = fixture("history.json");
    const v2 = fixture("follows.json").replace("radar-github-export/1", "radar-github-export/2");
    expect(() => parseExport(v2, history)).toThrow(/radar\/follows.json is in format radar-github-export\/2, which this Radar cannot read \(it reads radar-github-export\/1\): update Radar/);
    expect(() => parseExport(fixture("follows.json"), JSON.stringify({ seen: [] }))).toThrow(/radar\/history.json is not a Radar export: its format is null, expected radar-github-export\/1/);
    expect(() => parseExport("{not json", history)).toThrow(RestoreError);
    expect(() => parseExport("[]", history)).toThrow(/not a JSON object/);
  });

  it("refuses a malformed entry, naming its field", () => {
    const follows = JSON.parse(fixture("follows.json")) as { follows: Record<string, unknown>[] };
    const bad = (patch: Record<string, unknown>) => JSON.stringify({ ...follows, follows: [{ ...follows.follows[0], ...patch }] });
    const history = fixture("history.json");
    expect(() => parseExport(bad({ category: "film" }), history)).toThrow(/radar\/follows.json: follows\[0\].category must be one of oeuvre, personne, lieu, theme/);
    expect(() => parseExport(bad({ status: "done" }), history)).toThrow(/follows\[0\].status must be one of active, watchlist/);
    expect(() => parseExport(bad({ progress: { done: 5, total: 2, unit: "x" } }), history)).toThrow(/follows\[0\].progress is refused: progress.done cannot exceed/);
    expect(() => parseExport(bad({ link: "javascript:alert(1)" }), history)).toThrow(/follows\[0\].link is refused/);
    expect(() => parseExport(bad({ sources: [{ source: "rss", ref: "x", settings: [] }] }), history)).toThrow(/follows\[0\].sources\[0\].settings must be an object/);
    expect(() => parseExport(JSON.stringify({ ...follows, follows: [follows.follows[0], follows.follows[0]] }), history)).toThrow(/follows\[1\].id repeats id-1/);
    const seen = JSON.parse(history) as { seen: Record<string, unknown>[] };
    expect(() => parseExport(fixture("follows.json"), JSON.stringify({ ...seen, seen: [{ ...seen.seen[0], externalId: "" }] }))).toThrow(/radar\/history.json: seen\[0\].externalId must be a non-empty string/);
  });
});

describe("restoring into a store", () => {
  it("gives back the same data in an empty store: exported again, the same files", async () => {
    const w = await emptyWorld();
    const plan = await w.restore();
    expect(plan.follows).toEqual({ added: ["An | anime", "A film to see", "Night skies"], updated: [], kept: 0 });
    expect(plan.sources).toEqual({ added: 3, kept: 0 });
    expect(plan.seen).toEqual({ added: 4, marked: 0, kept: 0, skipped: 0 });
    const files = await w.exported();
    for (const path of DATA_FILES) expect(files[path], path).toBe(readFileSync(join(FIXTURE, path), "utf8"));
    const world = await exportWorld();
    expect(files["radar/README.md"]).toBe(exportFiles(await collectExport(world.store, world.sources, ALICE)).files["radar/README.md"]);
    // the restored sources are due at once, for the ingestor
    expect(await w.sources.due(10)).toHaveLength(3);
  });

  it("changes nothing the second time", async () => {
    const w = await emptyWorld();
    await w.restore();
    const before = await w.exported();
    const again = await w.restore();
    expect(again.statements).toEqual([]);
    expect(again.follows).toEqual({ added: [], updated: [], kept: 3 });
    expect(again.sources).toEqual({ added: 0, kept: 3 });
    expect(again.seen).toEqual({ added: 0, marked: 0, kept: 4, skipped: 0 });
    expect(describePlan(again, true)[0]).toMatch(/nothing to restore for user-alice/);
    expect(await w.exported()).toEqual(before);
  });

  it("merges into a store in use: matches by name, keeps the larger progress, fills, marks seen, deletes nothing", async () => {
    const w = await emptyWorld();
    // re-created by hand after a reinstall: other ids, another case, the anime watched further
    const anime = await w.store.createFollow(ALICE, { name: "an | ANIME", category: "oeuvre", kind: null, progress: { done: 5, total: 12, unit: "épisodes" } });
    const film = await w.store.createFollow(ALICE, { name: "A film to see", category: "oeuvre", kind: null, progress: null, status: "watchlist" });
    const mine = await w.store.createFollow(ALICE, { name: "Mine only", category: "personne", kind: null, progress: null });
    const ep1 = await w.store.addItem(ALICE, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep1", title: "Episode 1", priority: "now" });
    await w.sources.add(ALICE, anime.id, { source: "anilist", ref: "101", settings: {} });

    const plan = await w.restore();
    expect(plan.follows.added).toEqual(["Night skies"]);
    expect(plan.follows.updated).toEqual([
      { name: "an | ANIME", changes: ["kind", "link"] },
      { name: "A film to see", changes: ["kind"] },
    ]);
    expect(plan.sources).toEqual({ added: 2, kept: 1 });
    expect(plan.seen).toEqual({ added: 3, marked: 1, kept: 0, skipped: 0 });

    const follows = await w.store.listFollows(ALICE);
    expect(follows.map((f) => f.name).sort()).toEqual(["A film to see", "Mine only", "Night skies", "an | ANIME"]);
    expect(await w.store.getFollow(ALICE, anime.id)).toMatchObject({ name: "an | ANIME", progress: { done: 5, total: 12 }, link: "https://watch.example/anime/1" });
    expect(await w.store.getFollow(ALICE, film.id)).toMatchObject({ kind: "Film", status: "watchlist" });
    expect(await w.store.getFollow(ALICE, mine.id)).not.toBeNull();
    const items = await w.store.listItems(ALICE, undefined, { watchlist: true });
    expect(items.find((i) => i.id === ep1!.id)!.seen).toBe(true);
    expect(items.filter((i) => i.followId === anime.id).map((i) => i.externalId).sort()).toEqual(["anilist:101:ep1", "anilist:101:ep2"]);
    expect((await w.restore()).statements).toEqual([]);
  });

  it("moves « À voir » to followed when the export has it followed, never the reverse", async () => {
    const w = await emptyWorld();
    await w.restore();
    const data = fixtureData();
    await w.store.updateFollow(ALICE, "id-1", { status: "watchlist" });
    await w.store.updateFollow(ALICE, "id-2", { status: "active" });
    const plan = await w.restore(ALICE, data);
    expect(plan.follows.updated).toEqual([{ name: "An | anime", changes: ["followed (was « À voir »)"] }]);
    expect((await w.store.getFollow(ALICE, "id-1"))!.status).toBe("active");
    expect((await w.store.getFollow(ALICE, "id-2"))!.status).toBe("active");
  });

  it("keeps the larger progress, by done then total", () => {
    const p = (done: number, total: number) => ({ done, total, unit: "ep" });
    expect(largerProgress(p(3, 12), p(5, 12))).toEqual(p(5, 12));
    expect(largerProgress(p(5, 12), p(3, 12))).toEqual(p(5, 12));
    expect(largerProgress(p(5, 12), p(5, 24))).toEqual(p(5, 24));
    expect(largerProgress(null, p(1, 2))).toEqual(p(1, 2));
    expect(largerProgress(p(1, 2), null)).toEqual(p(1, 2));
  });

  it("does not guess between two follows of the same name: the export's is added", async () => {
    const w = await emptyWorld();
    await w.store.createFollow(ALICE, { name: "Night skies", category: "theme", kind: null, progress: null });
    await w.store.createFollow(ALICE, { name: "night skies", category: "theme", kind: null, progress: null });
    const plan = await w.restore();
    expect(plan.follows.added).toContain("Night skies");
    expect((await w.store.listFollows(ALICE)).filter((f) => f.name.toLowerCase() === "night skies")).toHaveLength(3);
  });

  it("gives a new id when another account's follow has the export's, and keeps the history on it", async () => {
    const w = await emptyWorld(ALICE, BOB);
    await w.restore(BOB);
    const plan = await w.restore(ALICE);
    expect(plan.follows.added).toHaveLength(3);
    const alice = await w.store.listFollows(ALICE);
    expect(alice.every((f) => f.id.startsWith("new-"))).toBe(true);
    expect((await w.store.listItems(ALICE, undefined, { watchlist: true })).filter((i) => i.seen)).toHaveLength(4);
    expect(await w.store.listFollows(BOB)).toHaveLength(3);
  });

  it("skips a seen item whose follow is not in follows.json", async () => {
    const w = await emptyWorld();
    const data = fixtureData();
    data.seen.push({ ...data.seen[0]!, id: "orphan", followId: "gone", externalId: "x" });
    const plan = await w.restore(ALICE, data);
    expect(plan.seen).toMatchObject({ added: 4, skipped: 1 });
    expect(describePlan(plan, false).join("\n")).toMatch(/dry run for user-alice, nothing written[\s\S]*1 skipped \(their follow is not in radar\/follows.json\)/);
  });
});

describe("reading the export from the repo", () => {
  const files = () => Object.fromEntries(DATA_FILES.map((p) => [p, readFileSync(join(FIXTURE, p), "utf8")]));

  it("reads both files at the branch, read only, the token in the header only", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    await pushExport(githubConfigFrom(ENV), files(), "Radar export", gh.fetch);
    const before = gh.requests.length;
    const text = await readGithubExport(githubConfigFrom(ENV), gh.fetch);
    expect(text).toEqual({ follows: fixture("follows.json"), history: fixture("history.json") });
    const reads = gh.requests.slice(before);
    expect(reads.every((q) => q.method === "GET" && q.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(reads.some((q) => q.path.includes(TOKEN))).toBe(false);
  });

  it("reads a file over the contents API's limit through its blob", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN, largeFrom: 1 });
    await pushExport(githubConfigFrom(ENV), files(), "Radar export", gh.fetch);
    expect((await readGithubExport(githubConfigFrom(ENV), gh.fetch)).history).toBe(fixture("history.json"));
    expect(gh.requests.some((q) => q.path.includes("/git/blobs/"))).toBe(true);
  });

  it("says what is wrong, never with the token", async () => {
    const cases: [ReturnType<typeof fakeGithub>, Record<string, string>, number, RegExp][] = [
      [fakeGithub({ repo: REPO, token: TOKEN }), ENV, 404, /alice-example\/radar-backup \(main\) has no radar\/follows.json: export to it first/],
      [fakeGithub({ repo: REPO, token: "another" }), ENV, 401, /refused the token/],
      [fakeGithub({ repo: "alice-example/other", token: TOKEN }), ENV, 404, /not found, or the token cannot reach it/],
      [fakeGithub({ repo: REPO, token: TOKEN }), {}, 0, /not configured: missing RADAR_GITHUB_REPO, RADAR_GITHUB_TOKEN/],
    ];
    for (const [gh, env, status, why] of cases) {
      const e = (await readGithubExport(githubConfigFrom(env), gh.fetch).catch((x: unknown) => x)) as GithubError;
      expect(e).toBeInstanceOf(GithubError);
      expect(e.status).toBe(status);
      expect(e.message).toMatch(why);
      expect(e.message).not.toContain(TOKEN);
    }
  });
});

describe("pnpm restore", () => {
  const dirs: string[] = [];
  const temp = () => {
    const d = mkdtempSync(join(tmpdir(), "radar-restore-"));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const follows = (dbPath: string): string[] => {
    const s = openSqlite(dbPath);
    try {
      return (s.prepare("SELECT name FROM follows ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    } finally {
      s.close();
    }
  };

  it("reads its arguments: one source, --apply, --user, pnpm's separator", () => {
    expect(parseArgs(["--", "--from-folder", "x", "--apply", "--user", "u"])).toEqual({ folder: "x", github: false, apply: true, user: "u" });
    expect(parseArgs(["--from-github"])).toEqual({ folder: null, github: true, apply: false, user: null });
    expect(() => parseArgs([])).toThrow(/give one of --from-folder <dir> or --from-github/);
    expect(() => parseArgs(["--from-github", "--from-folder", "x"])).toThrow(/give one of/);
    expect(() => parseArgs(["--from-folder"])).toThrow(/unknown or incomplete argument --from-folder/);
  });

  it("reads the folder pnpm export --out writes, or its radar/ folder", () => {
    expect(readFolderExport(FIXTURE).follows).toBe(fixture("follows.json"));
    expect(readFolderExport(join(FIXTURE, "radar")).history).toBe(fixture("history.json"));
    expect(() => readFolderExport(temp())).toThrow(/no radar\/follows.json in/);
  });

  it("plans without writing, writes with --apply, then has nothing to restore", async () => {
    const dir = temp();
    const db = join(dir, "data", "radar.db");
    const dry = await restoreCli(["--from-folder", FIXTURE], { RADAR_DB: db });
    expect(dry.code).toBe(0);
    expect(dry.lines[0]).toMatch(/no store at .* yet \(RADAR_DB\): --apply creates it/);
    expect(dry.lines.join("\n")).toMatch(/dry run for local, nothing written[\s\S]*follows: 3 added \(An \| anime, A film to see, Night skies\)/);
    expect(existsSync(db)).toBe(false);

    const applied = await restoreCli(["--from-folder", FIXTURE, "--apply"], { RADAR_DB: db });
    expect(applied).toMatchObject({ code: 0 });
    expect(applied.lines[0]).toBe("radar restore: restored into local's data");
    expect(follows(db)).toEqual(["A film to see", "An | anime", "Night skies"]);

    const again = await restoreCli(["--from-folder", FIXTURE, "--apply"], { RADAR_DB: db });
    expect(again.lines[0]).toBe("radar restore: nothing to restore for local, the store already has everything in the export");
  });

  it("restores from the repo through the export's settings", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    await pushExport(githubConfigFrom(ENV), Object.fromEntries(["follows.json", "history.json"].map((n) => [`radar/${n}`, fixture(n)])), "Radar export", gh.fetch);
    const db = join(temp(), "radar.db");
    const r = await restoreCli(["--from-github", "--apply"], { ...ENV, RADAR_DB: db }, gh.fetch);
    expect(r.code).toBe(0);
    expect(r.lines.join("\n")).not.toContain(TOKEN);
    expect(follows(db)).toHaveLength(3);
  });

  it("says what is missing or refused, with its exit code", async () => {
    const dir = temp();
    const db = join(dir, "radar.db");
    expect(await restoreCli(["--from-github"], { RADAR_DB: db })).toEqual({
      lines: ["radar restore: not configured, nothing read: missing RADAR_GITHUB_REPO, RADAR_GITHUB_TOKEN (README, « The GitHub export »)"],
      code: 2,
    });
    const v2 = join(dir, "v2");
    mkdirSync(join(v2, "radar"), { recursive: true });
    writeFileSync(join(v2, "radar", "follows.json"), fixture("follows.json").replace("export/1", "export/2"));
    writeFileSync(join(v2, "radar", "history.json"), fixture("history.json"));
    const refused = await restoreCli(["--from-folder", v2, "--apply"], { RADAR_DB: db });
    expect(refused.code).toBe(1);
    expect(refused.lines[0]).toMatch(/radar restore: radar\/follows.json is in format radar-github-export\/2/);
    expect(existsSync(db)).toBe(false);
    const nobody = await restoreCli(["--from-folder", FIXTURE, "--apply", "--user", "user-nobody"], { RADAR_DB: db });
    expect(nobody.code).toBe(2);
    expect(nobody.lines[0]).toMatch(/so no account user-nobody/);
    expect(existsSync(db)).toBe(false);
    await restoreCli(["--from-folder", FIXTURE, "--apply"], { RADAR_DB: db });
    const stranger = await restoreCli(["--from-folder", FIXTURE, "--user", "user-nobody"], { RADAR_DB: db });
    expect(stranger).toMatchObject({ code: 2, lines: [expect.stringMatching(/no account user-nobody in .*: sign in once to create it/)] });
    expect(await restoreCli(["--nope"], {})).toMatchObject({ code: 2 });
  });
});
