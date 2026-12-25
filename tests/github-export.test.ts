// The private export to the user's GitHub repo (wi-radar-github-link, SPEC §8.1, ADR « Radar's link to a personal
// GitHub repo is a private export »): the files, one commit per export through a fake GitHub, the configuration read
// from the environment (nothing done without it), the API's routes and the CLI. No network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { Accounts } from "../src/auth/accounts.ts";
import type { WebAuthnLib } from "../src/auth/passkeys.ts";
import { main as exportCli, parseArgs } from "../src/export/cli.ts";
import { EXPORT_FORMAT, GithubError, exportFiles, githubConfigFrom, publicConfig, pushExport, runExport, type ExportInput } from "../src/export/github.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { fakeGithub } from "./fake-github.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { githubExportDone, githubExportView } from "../web/logic.js";

// an invented owner, repo and token
const REPO = "alice-example/radar-backup";
const TOKEN = "test-token-not-a-secret"; // an invented value the fake GitHub expects; gitleaks:allow
const ENV = { RADAR_GITHUB_REPO: REPO, RADAR_GITHUB_TOKEN: TOKEN };

async function world(userId = ALICE) {
  const db = sqliteDb(memoryDb());
  let n = 0;
  const store = new Store(db, () => new Date("2026-12-07T10:00:00Z"), () => `id-${++n}`);
  const sources = new SourceStore(db);
  await store.ensureUser(userId, "Alice");
  const anime = await store.createFollow(userId, { name: "An | anime", category: "oeuvre", kind: "Anime", progress: { done: 3, total: 12, unit: "épisodes" }, link: "https://watch.example/anime/1" });
  const later = await store.createFollow(userId, { name: "A film to see", category: "oeuvre", kind: "Film", progress: null, status: "watchlist" });
  await sources.add(userId, anime.id, { source: "anilist", ref: "101", settings: {} });
  const e1 = await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep1", title: "Episode 1", priority: "now", publishedAt: "2026-11-01T10:00:00Z" });
  const e2 = await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep2", title: "Episode 2", priority: "now", publishedAt: "2026-11-08T10:00:00Z" });
  await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep3", title: "Episode 3", priority: "now", publishedAt: "2026-11-15T10:00:00Z" });
  await store.setSeen(userId, e1!.id, true);
  await store.setSeen(userId, e2!.id, true);
  return { db, store, sources, anime, later };
}

describe("the export's configuration", () => {
  it("says what is missing, and is complete with a repo and a token (branch main by default)", () => {
    expect(githubConfigFrom({}).missing).toEqual(["RADAR_GITHUB_REPO", "RADAR_GITHUB_TOKEN"]);
    expect(githubConfigFrom({ RADAR_GITHUB_REPO: "not a repo", RADAR_GITHUB_TOKEN: TOKEN }).missing).toEqual(["RADAR_GITHUB_REPO (owner/name)"]);
    expect(githubConfigFrom({ ...ENV, RADAR_GITHUB_BRANCH: "../x" }).missing).toEqual(["RADAR_GITHUB_BRANCH (a branch name)"]);
    const c = githubConfigFrom({ ...ENV, RADAR_GITHUB_BRANCH: " backup ", RADAR_GITHUB_ACCOUNT: "user-1" });
    expect(c).toMatchObject({ repo: REPO, branch: "backup", account: "user-1", missing: [] });
    expect(githubConfigFrom(ENV).branch).toBe("main");
  });

  it("never shows the token", () => {
    expect(JSON.stringify(publicConfig(githubConfigFrom(ENV)))).not.toContain(TOKEN);
  });
});

describe("the export's files", () => {
  it("hold the follows with their sources, link, progress and status, and the seen history newest first", async () => {
    const w = await world();
    const { collectExport } = await import("../src/export/github.ts");
    const { files, counts } = exportFiles(await collectExport(w.store, w.sources, ALICE));
    expect(Object.keys(files)).toEqual(["radar/follows.json", "radar/history.json", "radar/README.md"]);
    expect(counts).toEqual({ follows: 2, active: 1, watchlist: 1, seen: 2 });
    const follows = JSON.parse(files["radar/follows.json"]!) as { format: string; follows: Record<string, unknown>[] };
    expect(follows.format).toBe(EXPORT_FORMAT);
    expect(follows.follows.map((f) => f.name)).toEqual(["An | anime", "A film to see"]);
    expect(follows.follows[0]).toMatchObject({ status: "active", kind: "Anime", progress: { done: 3, total: 12, unit: "épisodes" }, link: "https://watch.example/anime/1", sources: [{ source: "anilist", ref: "101", settings: {} }] });
    expect(follows.follows[1]).toMatchObject({ status: "watchlist", link: null, sources: [] });
    const history = JSON.parse(files["radar/history.json"]!) as { seen: { title: string; follow: string }[] };
    expect(history.seen.map((i) => i.title)).toEqual(["Episode 2", "Episode 1"]);
    expect(history.seen[0]!.follow).toBe("An | anime");
    const readme = files["radar/README.md"]!;
    expect(readme).toContain("| An \\| anime | oeuvre | Anime | Suivi | 3 / 12 épisodes | [ouvrir](https://watch.example/anime/1) |");
    expect(readme).toContain("| A film to see | oeuvre | Film | À voir |  |  |");
    expect(readme).toContain("- 2026-11-08 · An \\| anime · Episode 2");
  });

  it("are the same text for the same data, whatever the order the store gives", () => {
    const f = (id: string, createdAt: string) => ({ id, name: id, category: "theme" as const, kind: null, progress: null, link: null, status: "active" as const, relevance: null, report: null, createdAt, sources: [] });
    const a: ExportInput = { follows: [f("b", "2026-01-02"), f("a", "2026-01-01")], items: [] };
    const b: ExportInput = { follows: [f("a", "2026-01-01"), f("b", "2026-01-02")], items: [] };
    expect(exportFiles(a).files).toEqual(exportFiles(b).files);
  });
});

describe("the push to GitHub", () => {
  const files = { "radar/README.md": "# Radar\n", "radar/follows.json": "{}\n" };

  it("makes one commit on the branch, keeps the repo's other files, and none when nothing changed", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const r = await pushExport(githubConfigFrom(ENV), files, "Radar export 1", gh.fetch);
    expect(r).toMatchObject({ repo: REPO, branch: "main", changed: true, files: Object.keys(files) });
    expect(r.url).toBe(`https://github.com/${REPO}/commit/${r.commit}`);
    expect(gh.files()).toEqual({ "notes.md": "my own notes\n", ...files });
    expect(gh.log()).toEqual(["Radar export 1", "Initial commit"]);

    const again = await pushExport(githubConfigFrom(ENV), files, "Radar export 2", gh.fetch);
    expect(again).toMatchObject({ changed: false, commit: r.commit });
    expect(gh.log()).toHaveLength(2);

    await pushExport(githubConfigFrom(ENV), { ...files, "radar/follows.json": "[1]\n" }, "Radar export 3", gh.fetch);
    expect(gh.log()).toEqual(["Radar export 3", "Radar export 1", "Initial commit"]);
  });

  it("sends the token only in the Authorization header", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    await pushExport(githubConfigFrom(ENV), files, "m", gh.fetch);
    expect(gh.requests.every((q) => q.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(gh.requests.some((q) => q.path.includes(TOKEN) || q.body?.includes(TOKEN))).toBe(false);
  });

  it("starts an empty repo through the contents API, then commits the rest", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN, empty: true });
    const r = await pushExport(githubConfigFrom(ENV), files, "Radar export", gh.fetch);
    expect(r.changed).toBe(true);
    expect(gh.files()).toEqual(files);
    expect(gh.log()).toEqual(["Radar export", "Radar export"]);
  });

  it("says why GitHub refused, never with the token", async () => {
    const cases: [ReturnType<typeof fakeGithub>, Record<string, string>, number, RegExp][] = [
      [fakeGithub({ repo: REPO, token: "another" }), ENV, 401, /refused the token/],
      [fakeGithub({ repo: REPO, token: TOKEN, readOnly: true }), ENV, 403, /may not write to alice-example\/radar-backup: give it Contents: read and write/],
      [fakeGithub({ repo: "alice-example/other", token: TOKEN }), ENV, 404, /not found, or the token cannot reach it/],
      [fakeGithub({ repo: REPO, token: TOKEN }), { ...ENV, RADAR_GITHUB_BRANCH: "backup" }, 404, /has no branch backup/],
      [fakeGithub({ repo: REPO, token: TOKEN, raceOnce: true }), ENV, 422, /moved during the export: run it again/],
    ];
    for (const [gh, env, status, why] of cases) {
      const e = (await pushExport(githubConfigFrom(env), files, "m", gh.fetch).catch((x: unknown) => x)) as GithubError;
      expect(e).toBeInstanceOf(GithubError);
      expect(e.status).toBe(status);
      expect(e.message).toMatch(why);
      expect(e.message).not.toContain(TOKEN);
    }
  });

  it("does nothing without its configuration", async () => {
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    await expect(pushExport(githubConfigFrom({ RADAR_GITHUB_REPO: REPO }), files, "m", gh.fetch)).rejects.toThrow(/missing RADAR_GITHUB_TOKEN/);
    expect(gh.requests).toEqual([]);
  });

  it("exports the user's data from the store, the commit message saying when and what", async () => {
    const w = await world();
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const r = await runExport({ config: githubConfigFrom(ENV), store: w.store, sources: w.sources, userId: ALICE, fetch: gh.fetch, now: () => new Date("2026-12-08T15:00:00Z") });
    expect(r.counts).toEqual({ follows: 2, active: 1, watchlist: 1, seen: 2 });
    expect(gh.log()[0]).toBe("Radar export 2026-12-08T15:00Z: 2 follow(s), 2 seen");
    expect(Object.keys(gh.files()).sort()).toEqual(["notes.md", "radar/README.md", "radar/follows.json", "radar/history.json"].sort());
  });
});

describe("the API's routes", () => {
  it("report what is missing and export nothing without the configuration (local mode)", async () => {
    const w = await world("local");
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const app = createRadar({ db: w.db, auth: { mode: "local", userId: "local" }, fetch: gh.fetch });
    expect(await (await app.request("/api/export/github")).json()).toEqual({ repo: null, branch: "main", missing: ["RADAR_GITHUB_REPO", "RADAR_GITHUB_TOKEN"], allowed: true, account: "local" });
    const r = await app.request("/api/export/github", { method: "POST" });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ missing: ["RADAR_GITHUB_REPO", "RADAR_GITHUB_TOKEN"] });
    expect(gh.requests).toEqual([]);
  });

  it("export the local user's data in one commit, and answer 502 when GitHub refuses", async () => {
    const w = await world("local");
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const app = createRadar({ db: w.db, auth: { mode: "local", userId: "local" }, fetch: gh.fetch, github: githubConfigFrom(ENV) });
    const state = await (await app.request("/api/export/github")).json();
    expect(state).toEqual({ repo: REPO, branch: "main", missing: [], allowed: true, account: "local" });
    expect(JSON.stringify(state)).not.toContain(TOKEN);
    const r = await app.request("/api/export/github", { method: "POST" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ changed: true, repo: REPO, counts: { follows: 2, seen: 2 } });
    expect(gh.log()).toHaveLength(2);
    expect(await (await app.request("/api/export/github", { method: "POST" })).json()).toMatchObject({ changed: false });

    const refused = createRadar({ db: w.db, auth: { mode: "local", userId: "local" }, fetch: fakeGithub({ repo: REPO, token: "other" }).fetch, github: githubConfigFrom(ENV) });
    const bad = await refused.request("/api/export/github", { method: "POST" });
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as { error: string }).error).toMatch(/refused the token/);
  });

  it("serve, in passkey mode, only the account RADAR_GITHUB_ACCOUNT names", async () => {
    const origin = "http://localhost:8790";
    let n = 0;
    const lib = {
      generateRegistrationOptions: async () => ({ challenge: `reg-${++n}` }),
      verifyRegistrationResponse: async ({ response }: { response: { id: string } }) => ({ verified: true, registrationInfo: { credential: { id: response.id, publicKey: new Uint8Array([1]), counter: 0, transports: [] } } }),
    } as unknown as WebAuthnLib;
    const db = sqliteDb(memoryDb());
    let u = 0;
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const make = (account?: string) =>
      createRadar({ db, accounts: new Accounts(db), auth: { mode: "passkey", origin, lib, newUserId: () => `user-${++u}` }, fetch: gh.fetch, github: githubConfigFrom({ ...ENV, ...(account && { RADAR_GITHUB_ACCOUNT: account }) }) });
    const signUp = async (app: ReturnType<typeof make>, name: string) => {
      const opts = await app.request("/auth/register/options", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ displayName: name }) });
      const challenge = opts.headers.getSetCookie().find((c) => c.startsWith("radar_challenge="))!.split(";")[0]!;
      const r = await app.request("/auth/register/verify", { method: "POST", headers: { origin, cookie: challenge, "content-type": "application/json" }, body: JSON.stringify({ response: { id: `cred-${name}` } }) });
      const cookie = r.headers.getSetCookie().find((c) => c.startsWith("radar_session="))!.split(";")[0]!;
      return (method: string) => app.request("/api/export/github", { method, headers: { cookie, origin } });
    };
    // no account named: the state says so, the export refuses
    const open = make();
    expect((await open.request("/api/export/github")).status).toBe(401);
    const alice = await signUp(open, "alice");
    expect(await (await alice("GET")).json()).toMatchObject({ missing: ["RADAR_GITHUB_ACCOUNT"], account: "user-1" });
    expect((await alice("POST")).status).toBe(409);
    // the host's owner named: they export, another account is refused
    const owned = make("user-1");
    const bob = await signUp(owned, "bob");
    expect(await (await bob("GET")).json()).toMatchObject({ allowed: false, account: "user-2" });
    expect((await bob("POST")).status).toBe(403);
    expect(gh.requests).toEqual([]);
  });
});

describe("pnpm export", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function storeFile() {
    const dir = mkdtempSync(join(tmpdir(), "radar-export-"));
    dirs.push(dir);
    const path = join(dir, "radar.db");
    const sqlite = openSqlite(path);
    migrate(sqlite, MIGRATIONS_DIR);
    const store = new Store(sqliteDb(sqlite));
    await store.ensureUser("local", "Local");
    await store.createFollow("local", { name: "A topic", category: "theme", kind: null, progress: null });
    sqlite.close();
    return { dir, path };
  }

  it("reads its arguments", () => {
    expect(parseArgs([])).toEqual({ out: null, user: null });
    expect(parseArgs(["--out", "x", "--user", "u"])).toEqual({ out: "x", user: "u" });
    expect(parseArgs(["--", "--out", "x"])).toEqual({ out: "x", user: null });
    expect(() => parseArgs(["--token", "x"])).toThrow(/unknown or incomplete argument --token/);
  });

  it("says what is missing and exports nothing, or writes the files to a folder with no token", async () => {
    const { dir, path } = await storeFile();
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const none = await exportCli([], { RADAR_DB: path }, gh.fetch);
    expect(none).toEqual({ code: 2, lines: [expect.stringMatching(/not configured, nothing exported: missing RADAR_GITHUB_REPO, RADAR_GITHUB_TOKEN/)] });
    expect(gh.requests).toEqual([]);
    const out = join(dir, "out");
    expect((await exportCli(["--out", out], { RADAR_DB: path })).code).toBe(0);
    expect(JSON.parse(readFileSync(join(out, "radar", "follows.json"), "utf8")).follows[0].name).toBe("A topic");
  });

  it("commits to the repo, then says nothing is new", async () => {
    const { path } = await storeFile();
    const gh = fakeGithub({ repo: REPO, token: TOKEN });
    const first = await exportCli([], { RADAR_DB: path, ...ENV }, gh.fetch);
    expect(first.code).toBe(0);
    expect(first.lines[0]).toMatch(/1 follow\(s\), 0 seen, committed to alice-example\/radar-backup \(main\): https:\/\/github.com\//);
    expect((await exportCli([], { RADAR_DB: path, ...ENV }, gh.fetch)).lines[0]).toMatch(/nothing new since the last export/);
    const refused = await exportCli([], { RADAR_DB: path, ...ENV, RADAR_GITHUB_TOKEN: "wrong" }, gh.fetch);
    expect(refused.code).toBe(1);
    expect(refused.lines.join()).not.toContain("wrong");
  });
});

describe("the page's « Sauvegarde GitHub »", () => {
  it("says what is missing, whose export it is, or offers the button", () => {
    expect(githubExportView(null)).toEqual({ text: "Indisponible hors ligne.", can: false });
    expect(githubExportView({ repo: null, branch: "main", missing: ["RADAR_GITHUB_TOKEN"], allowed: true, account: "local" })).toMatchObject({ can: false, text: expect.stringContaining("il manque RADAR_GITHUB_TOKEN.") });
    expect(githubExportView({ repo: REPO, branch: "main", missing: ["RADAR_GITHUB_ACCOUNT"], allowed: true, account: "user-1" }).text).toContain("(ton compte : user-1)");
    expect(githubExportView({ repo: REPO, branch: "main", missing: [], allowed: false, account: "user-2" }).can).toBe(false);
    expect(githubExportView({ repo: REPO, branch: "main", missing: [], allowed: true, account: "local" })).toEqual({ text: `Vers ${REPO} (branche main), un commit par export.`, can: true });
    expect(githubExportDone({ changed: true, commit: "abcdef0123", counts: { follows: 2, seen: 5 } })).toBe("Exporté vers GitHub : 2 suivi(s), 5 vu(s), commit abcdef0");
    expect(githubExportDone({ changed: false })).toBe("Rien de nouveau depuis le dernier export");
  });
});
