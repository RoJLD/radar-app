import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { authFrom, buildServer, portFrom } from "../src/node/server.ts";
import { SAMPLE_PATH, seed } from "../src/node/seed.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb, memoryStore } from "./helpers.ts";

const PORT = 8790;
const get = async (path: string, host = `127.0.0.1:${PORT}`) => {
  const app = buildServer({ db: sqliteDb(memoryDb()), auth: { mode: "local", userId: ALICE }, port: PORT });
  return app.request(path, { headers: { host } });
};

describe("the local server's page", () => {
  // ADR-2026-12-25-kit-writes-same-site: a site open in this PC's browser reaches 127.0.0.1 too.
  it("refuses a write another site's page sent, and takes the page's own", async () => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: PORT });
    const write = (headers: Record<string, string>) =>
      app.request(`http://127.0.0.1:8790/api/follows`, { method: "POST", headers: { host: "127.0.0.1:8790", ...headers }, body: JSON.stringify({ name: "Dune", category: "oeuvre" }) });
    const foreign = await write({ origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" });
    expect([foreign.status, await foreign.json()]).toEqual([403, { error: "foreign origin" }]);
    const own = await write({ origin: "http://127.0.0.1:8790", "sec-fetch-site": "same-origin", "content-type": "application/json" });
    expect(own.status).toBe(201);
  });

  // ADR-2026-12-25-kit-small-guards.
  it("refuses a body past the kit's limit, and asks no browser for HTTPS at an address with a port", async () => {
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: PORT });
    const big = { method: "POST", headers: { host: "127.0.0.1:8790", "content-length": String(33 * 1024 * 1024) }, body: "{}" };
    expect((await app.request("http://127.0.0.1:8790/api/follows", big)).status).toBe(413);
    // Every address of Radar has a port, and the browser keeps this promise for the name: it would ask HTTPS of each app of
    // this computer. The kit makes it at an address without a port only, since kit 0.84.0.
    const hsts = async (headers: Record<string, string>) =>
      (await app.request("http://127.0.0.1:8790/api/", { headers: { host: "127.0.0.1:8790", ...headers } })).headers.get("strict-transport-security");
    expect([await hsts({}), await hsts({ "x-forwarded-proto": "https" })]).toEqual([null, null]);
  });

  it("serves the page with its security headers", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves the manifest as a manifest, with installable icons", async () => {
    const r = await get("/manifest.webmanifest");
    expect(r.headers.get("content-type")).toContain("application/manifest+json");
    const m = (await r.json()) as { display: string; start_url: string; icons: { sizes: string; type: string }[] };
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const icon of ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png"]) {
      const png = await get(icon);
      expect(png.status, icon).toBe(200);
      expect(Buffer.from(await png.arrayBuffer()).subarray(1, 4).toString("ascii")).toBe("PNG");
    }
  });

  it("serves the service worker uncached, and every file of its shell", async () => {
    const r = await get("/sw.js");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    const shell = /const SHELL = \[([\s\S]*?)\];/.exec(await r.text())![1]!.match(/'([^']+)'/g)!.map((s) => s.slice(1, -1));
    for (const path of shell) expect((await get(path)).status, path).toBe(200);
  });

  it("serves the reader of an iPhone's photos, with its licence", async () => {
    const r = await get("/heif/libheif.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("javascript");
    expect(await r.text()).toContain("HeifDecoder");
    expect((await get("/heif/LICENSE")).status).toBe(200);
  });

  it("serves the kit's devkit and falls back to the page for an unknown path", async () => {
    expect((await get("/devkit/devkit.js")).status).toBe(200);
    expect(await (await get("/some/view")).text()).toContain("<title>Radar</title>");
  });

  it("still refuses a foreign host, for the page too", async () => {
    expect((await get("/", "evil.example")).status).toBe(403);
  });
});

describe("the server's auth mode", () => {
  it("is one local user by default, passkeys at localhost when asked, and refuses another", () => {
    expect(authFrom({}, 8790)).toMatchObject({ mode: "local", userId: "local" });
    expect(authFrom({ RADAR_AUTH: "passkey" }, 8790)).toEqual({ mode: "passkey", origin: "http://localhost:8790", signup: "invited" });
    expect(authFrom({ RADAR_AUTH: "passkey", RADAR_SIGNUP: "open", RADAR_INVITE: "code" }, 8790)).toMatchObject({ signup: "open", invite: "code" });
    expect(() => authFrom({ RADAR_AUTH: "passkey", RADAR_SIGNUP: "anyone" }, 8790)).toThrow("invited or open");
    expect(authFrom({ RADAR_AUTH: "passkey", RADAR_ORIGIN: "https://radar.example.org" }, 8790)).toMatchObject({ origin: "https://radar.example.org" });
    expect(() => authFrom({ RADAR_AUTH: "open" }, 8790)).toThrow(/local or passkey/);
  });
});

describe("the server's port", () => {
  it("comes from --port, else RADAR_PORT, else 8790, and refuses a non-port", () => {
    expect(portFrom(["--port", "8811"], { RADAR_PORT: "8899" })).toBe(8811);
    expect(portFrom([], { RADAR_PORT: "8899" })).toBe(8899);
    expect(portFrom([], {})).toBe(8790);
    expect(() => portFrom(["--port", "http"], {})).toThrow(/not a port/);
  });
});

describe("the sample seed", () => {
  it("adds the invented sample once, its seen item seen", async () => {
    const store = await memoryStore();
    const sample = JSON.parse(readFileSync(SAMPLE_PATH, "utf8"));
    expect(await seed(store, ALICE, sample)).toEqual({ follows: 7, items: 7 });
    expect((await store.listItems(ALICE)).filter((i) => i.seen)).toHaveLength(1);
    expect(await seed(store, ALICE, sample)).toEqual({ follows: 0, items: 0 });
  });

  it("names the prototype's invented sample only", () => {
    expect(readFileSync(join(SAMPLE_PATH), "utf8")).toContain("Invented titles and names");
  });
});
