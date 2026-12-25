import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api/app.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";
import {
  apiBackend,
  checkArgs,
  decodeValue,
  encode,
  LOCAL_USER,
  main,
  openBackend,
  runVerb,
  snapshotScript,
  storeBackend,
  VERBS,
  whereFrom,
  type Backend,
  type Envelope,
} from "../src/node/verbs.ts";
import { ALICE, memoryStore } from "./helpers.ts";

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64");
const unpack = (line: string): Envelope => JSON.parse(Buffer.from(line, "base64").toString("utf8")) as Envelope;

/** A store with one follow and two items of Alice's (invented). */
async function seeded() {
  const store = await memoryStore();
  const follow = await store.createFollow(ALICE, { name: "A band", category: "personne", kind: null, progress: null });
  const items = [
    (await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: "e1", title: "New album", url: "https://example.test/1", priority: "now" }))!,
    (await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: "e2", title: "A tour", priority: "later" }))!,
  ];
  return { store, follow, items };
}

describe("the verbs' arguments", () => {
  it("accepts each verb's own arguments and refuses the rest", () => {
    expect(checkArgs("feed", {})).toEqual({ args: {} });
    expect(checkArgs("feed", null)).toEqual({ args: {} });
    expect(checkArgs("feed", { category: "lieu" })).toEqual({ args: { category: "lieu" } });
    expect(checkArgs("feed", { category: "nope" })).toHaveProperty("error");
    expect(checkArgs("feed", { other: 1 })).toEqual({ error: "unknown argument 'other' for feed" });
    expect(checkArgs("feed", [])).toEqual({ error: "the arguments must be a JSON object" });
    expect(checkArgs("feed", "x")).toEqual({ error: "the arguments must be a JSON object" });
    expect(checkArgs("rm", {})).toEqual({ error: "no such verb: rm" });
    expect(checkArgs("seen", {})).toEqual({ error: "id is required for seen" });
    expect(checkArgs("seen", { id: "a b; rm" })).toEqual({ error: "id is not an item id" });
    expect(checkArgs("seen", { id: "ok-1", seen: "yes" })).toEqual({ error: "seen must be true or false" });
    expect(checkArgs("seen", { id: "ok-1", seen: false })).toEqual({ args: { id: "ok-1", seen: false } });
    expect(checkArgs("seen", { id: "ok-1", seen: null })).toEqual({ args: { id: "ok-1" } });
  });

  it("refuses an invalid call before opening anything", async () => {
    let opened = false;
    const env = await runVerb("seen", { id: "../x" }, async () => {
      opened = true;
      throw new Error("never");
    });
    expect(env).toMatchObject({ ok: false, refused: "id is not an item id" });
    expect(opened).toBe(false);
  });
});

describe("the verbs on the store (the server not running)", () => {
  it("reads the feed, the digest, marks an item seen, and says so in info", async () => {
    const { store, follow, items } = await seeded();
    const open = async () => storeBackend(store, ALICE);
    const info = await runVerb("info", {}, open);
    expect(JSON.parse(info.out)).toMatchObject({ app: "radar", api: 1, via: "store" });
    expect(JSON.parse(info.out).verbs.map((v: { name: string }) => v.name)).toEqual(Object.keys(VERBS));

    const feed = JSON.parse((await runVerb("feed", {}, open)).out);
    expect(feed.follows.map((f: { id: string }) => f.id)).toEqual([follow.id]);
    expect(feed.items).toHaveLength(2);
    expect(JSON.parse((await runVerb("feed", { category: "lieu" }, open)).out).items).toEqual([]);

    const digest = JSON.parse((await runVerb("digest", {}, open)).out);
    expect(digest).toHaveProperty("frequency", "weekly");

    const seen = await runVerb("seen", { id: items[0]!.id }, open);
    expect(seen.ok).toBe(true);
    expect(JSON.parse(seen.out)).toMatchObject({ id: items[0]!.id, seen: true });
    expect(JSON.parse((await runVerb("seen", { id: items[0]!.id, seen: false }, open)).out).seen).toBe(false);
    expect(await runVerb("seen", { id: "missing" }, open)).toMatchObject({ ok: false, code: 1, err: "no such item: missing" });
  });

  it("answers an error envelope when the backend fails", async () => {
    expect(await runVerb("feed", {}, async () => Promise.reject(new Error("no store")))).toMatchObject({ ok: false, err: "no store" });
    const broken: Backend = { via: "store", feed: () => Promise.reject(new Error("locked")), digest: async () => ({ frequency: "off", digest: null, nextAt: null }), setSeen: async () => null };
    expect(await runVerb("feed", {}, async () => broken)).toMatchObject({ ok: false, code: 1, err: "locked" });
  });
});

describe("the verbs through the local API", () => {
  /** Radar's user API in local mode, as a fetch: what the verbs see on 127.0.0.1. */
  async function apiFetch(user: string | null = ALICE) {
    const s = await seeded();
    const app = createApp({ store: s.store, auth: async () => user });
    const calls: string[] = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return app.request(url, init);
    }) as typeof fetch;
    return { ...s, fetchFn, calls };
  }

  it("reads and writes the same as the store", async () => {
    const { items, fetchFn, calls } = await apiFetch();
    const open = async () => apiBackend("http://127.0.0.1:8790", fetchFn);
    expect(JSON.parse((await runVerb("info", {}, open)).out).via).toBe("api");
    const feed = JSON.parse((await runVerb("feed", { category: "personne" }, open)).out);
    expect(feed.items).toHaveLength(2);
    expect(feed.follows).toHaveLength(1);
    expect(JSON.parse((await runVerb("digest", {}, open)).out).frequency).toBe("weekly");
    expect(JSON.parse((await runVerb("seen", { id: items[1]!.id }, open)).out).seen).toBe(true);
    expect(await runVerb("seen", { id: "missing" }, open)).toMatchObject({ ok: false, err: "no such item: missing" });
    expect(calls).toContain("GET http://127.0.0.1:8790/api/items?category=personne");
    expect(calls).toContain(`PATCH http://127.0.0.1:8790/api/items/${items[1]!.id}`);
  });

  it("says when Radar runs with passkey accounts, or answers an error", async () => {
    const { fetchFn } = await apiFetch(null);
    const env = await runVerb("digest", {}, async () => apiBackend("http://127.0.0.1:8790", fetchFn));
    expect(env.err).toMatch(/local mode/);
    const failing = (async () => new Response(JSON.stringify({ error: "internal error" }), { status: 500 })) as typeof fetch;
    expect((await runVerb("digest", {}, async () => apiBackend("http://x", failing))).err).toBe("Radar's API answered 500: internal error");
  });
});

describe("where the verbs go", () => {
  it("takes the port and the store from the environment", () => {
    expect(whereFrom({}, "/r")).toEqual({ port: 8790, dbPath: resolve("/r", "data", "radar.db") });
    expect(whereFrom({ RADAR_PORT: "8791", RADAR_DB: "x.db" }, "/r").port).toBe(8791);
    expect(() => whereFrom({ RADAR_PORT: "no" })).toThrow(/not a port/);
  });

  it("goes to the API when it answers, else to the store's file, else says how to start Radar", async () => {
    const up = (async () => new Response("{}", { status: 200 })) as typeof fetch;
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const dir = mkdtempSync(join(tmpdir(), "radar-verbs-"));
    expect((await openBackend({ port: 1, dbPath: join(dir, "none.db") }, up)).via).toBe("api");
    await expect(openBackend({ port: 1, dbPath: join(dir, "none.db") }, down)).rejects.toThrow(/not running on port 1 and has no store/);

    const dbPath = join(dir, "radar.db");
    const db = openSqlite(dbPath);
    migrate(db, MIGRATIONS_DIR);
    db.close();
    const backend = await openBackend({ port: 1, dbPath }, down);
    expect(backend.via).toBe("store");
    expect(await backend.feed()).toEqual({ items: [], follows: [] }); // the local user, made on first use
    const users = openSqlite(dbPath).prepare("SELECT id FROM users").all() as { id: string }[];
    expect(users.map((u) => u.id)).toEqual([LOCAL_USER]);
  });
});

describe("the command line", () => {
  const fixed = async (): Promise<Backend> => storeBackend(await memoryStore(), ALICE);

  it("prints one base64 line for a verb, a refusal for bad input", async () => {
    const r = await main(["verb", "digest", b64({})], {}, fixed);
    expect(r.code).toBe(0);
    expect(unpack(r.line)).toMatchObject({ ok: true });
    expect(unpack((await main(["verb", "info"], {}, fixed)).line).ok).toBe(true); // no value: no arguments
    expect(unpack((await main(["verb", "digest", "%%%"], {}, fixed)).line)).toMatchObject({ ok: false, refused: "the value is not base64" });
    expect(unpack((await main(["verb", "nope", b64({})], {}, fixed)).line).refused).toBe("no such verb: nope");
    expect((await main([], {}, fixed)).code).toBe(2);
  });

  it("writes the snapshot the page reads, its JSON safe in a script", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "radar-snap-")), "snapshot.js");
    const r = await main(["snapshot", "--out", out], {}, fixed);
    expect(r.line).toMatch(/snapshot written .* \(via store\)/);
    const text = readFileSync(out, "utf8");
    expect(text).toMatch(/^\/\/ Radar's snapshot/);
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    expect(JSON.parse(json)).toHaveProperty("feed.items");
    expect(snapshotScript("t", { items: [], follows: [{ id: "f", name: "</script>", category: "lieu", kind: null, progress: null, link: null, status: "active", relevance: null, report: null, createdAt: "t" }] }, { frequency: "off", digest: null, nextAt: null })).not.toContain("</script>");
  });

  it("decodes and encodes the envelope's base64", () => {
    expect(decodeValue(undefined)).toEqual({});
    expect(decodeValue(b64({ a: "é" }))).toEqual({ a: "é" });
    expect(unpack(encode({ ok: true, code: 0, out: "ü", err: "" })).out).toBe("ü");
  });
});

describe.skipIf(process.platform !== "win32")("the verb script (tools/verb.ps1), as the desktop channel runs it", () => {
  const VERB = join(import.meta.dirname, "..", "tools", "verb.ps1");
  const run = (env: Record<string, string>, ...args: string[]) => {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", VERB, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
      timeout: 60_000,
    });
    return r.stdout.trim().split(/\r?\n/).pop() ?? "";
  };

  it("answers a verb from the store, refuses a bad name without running Node", async () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-verbps-"));
    const dbPath = join(dir, "radar.db");
    const sqlite = openSqlite(dbPath);
    migrate(sqlite, MIGRATIONS_DIR);
    const store = new Store(sqliteDb(sqlite));
    await store.ensureUser(LOCAL_USER, "Local user");
    const f = await store.createFollow(LOCAL_USER, { name: "A place", category: "lieu", kind: null, progress: null });
    const item = await store.addItem(LOCAL_USER, { followId: f.id, source: "rss", externalId: "x", title: "Open day", priority: "week" });
    sqlite.close();
    // A port nothing listens on: the verbs go to the store.
    const env = { RADAR_DB: dbPath, RADAR_PORT: "8798" };
    const feed = unpack(run(env, "verb", "feed", "-Value", b64({})));
    expect(feed.ok).toBe(true);
    expect(JSON.parse(feed.out).items.map((i: { title: string }) => i.title)).toEqual(["Open day"]);
    expect(JSON.parse(unpack(run(env, "verb", "seen", "-Value", b64({ id: item!.id }))).out).seen).toBe(true);
    expect(unpack(run(env, "verb", "Bad;Name")).err).toMatch(/not a verb name/);
    expect(unpack(run(env, "verb", "feed", "-Value", "a b")).err).toBe("the value is not base64");

    const snap = join(dir, "snapshot.js");
    expect(run(env, "snapshot", "-Out", snap)).toMatch(/snapshot written/);
    expect(existsSync(snap) && readFileSync(snap, "utf8")).toContain("Open day");
  }, 120_000);
});
