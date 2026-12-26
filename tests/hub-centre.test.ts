// Radar and the hub's notification centre (ADR-2026-12-25-notification-centre): a report ready told on the bus,
// once, for the published account and the follows that ask; the centre's digest read from its file and shown as text.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import type { KitBus } from "../src/bus/hub.ts";
import { reportTeller } from "../src/bus/reports.ts";
import { readHubDigest } from "../src/core/hub-digest.ts";
import type { Report } from "../src/core/report.ts";
import { hubDigestFrom, hubDigestPath } from "../src/node/hub-digest.ts";
import { HUB_FOLDER } from "../src/node/hub-folder.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { hubNotices } from "../web/logic.js";

const NOW = new Date("2026-12-26T10:00:00Z");
const notice = (o = {}) => ({ title: "Ficus a soif", body: "Salon", app: "plantes", at: "2026-12-26T08:00:00Z", ...o });
const file = (o = {}) => ({ v: 1, at: "2026-12-26T09:58:00Z", items: [notice()], ...o });
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function bus(o: Partial<KitBus> = {}) {
  const sent: unknown[] = [];
  const b = { enabled: true, why: "", connected: true, publish: async (e: string, d: unknown) => (sent.push([e, d]), true), ...o } as unknown as KitBus;
  return { b, sent };
}
const report = { id: "r1", every: "weekly", start: "2026-12-14T23:00:00Z", end: "2026-12-21T23:00:00Z", final: true, createdAt: "2026-12-22T00:00:00Z", content: { name: "Management", found: 4 } } as unknown as Report;

describe("a report told to the hub", () => {
  it("goes for the published account alone, and only on a bus that answers", async () => {
    const { b, sent } = bus();
    const tell = reportTeller(b, { userId: ALICE })!;
    await tell("someone-else", report);
    await tell(ALICE, report);
    expect(sent).toEqual([["rapport_pret", { id: "r1", titre: expect.stringMatching(/^Management : /), retenus: 4 }]]);
    const away = bus({ connected: false });
    await reportTeller(away.b, { userId: ALICE })!(ALICE, report);
    expect(away.sent).toEqual([]);
    expect(reportTeller(bus({ enabled: false }).b, { userId: ALICE })).toBeNull();
    expect(reportTeller(b, { why: "no account" })).toBeNull();
  });
});

describe("the centre's digest", () => {
  it("is taken when fresh and understood, else empty", () => {
    expect(readHubDigest(file(), NOW)).toEqual([notice()]);
    for (const bad of [null, "x", {}, file({ v: 2 }), file({ at: "2026-12-25T09:00:00Z" }), file({ at: "?" }), file({ items: {} })]) expect(readHubDigest(bad, NOW)).toEqual([]);
    expect(readHubDigest(file({ items: [null, 3, { title: 4 }, notice({ at: "?" }), notice({ body: 5 })] }), NOW)).toEqual([notice({ body: "" })]);
    expect(readHubDigest(file({ items: Array(80).fill(notice()) }), NOW)).toHaveLength(50);
  });

  it("is read from the hub's file, a missing or broken one being empty", () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-hub-"));
    dirs.push(dir);
    const path = join(dir, "digest.json"), read = hubDigestFrom(path, () => NOW);
    expect(read()).toEqual([]);
    writeFileSync(path, "{");
    expect(read()).toEqual([]);
    writeFileSync(path, JSON.stringify(file()));
    expect(read()).toEqual([notice()]);
    expect(hubDigestPath({})).toBeNull();
    expect(hubDigestPath({ LOCALAPPDATA: dir })).toBe(join(dir, HUB_FOLDER, "notices", "digest.json"));
    expect(hubDigestPath({ LOCALAPPDATA: dir, RADAR_HUB_DIGEST: "off" })).toBeNull();
  });

  it("looks where the setting says, then where the hub says, then in the hub's usual folder", () => {
    const dir = tmpdir(), env = { LOCALAPPDATA: join(dir, "local"), HUB_CACHE: join(dir, "cache") };
    expect(hubDigestPath({ ...env, RADAR_HUB_DIGEST: join(dir, "mine.json") })).toBe(join(dir, "mine.json"));
    expect(hubDigestPath({ ...env, RADAR_HUB_DIGEST: "off" })).toBeNull();
    expect(hubDigestPath(env)).toBe(join(dir, "cache", "notices", "digest.json"));
    // Started with Windows, by its icon, or by its own update: the hub said nothing.
    expect(hubDigestPath({ LOCALAPPDATA: env.LOCALAPPDATA })).toBe(join(dir, "local", HUB_FOLDER, "notices", "digest.json"));
    expect(hubDigestPath({ ...env, HUB_CACHE: "cache" })).toBe(join(dir, "local", HUB_FOLDER, "notices", "digest.json"));
  });

  it("is served to the user signed in, and empty without the hub", async () => {
    const auth = { mode: "local" as const, userId: ALICE };
    const get = async (hubDigest?: (u: string) => ReturnType<typeof notice>[]) => (await createRadar({ db: sqliteDb(memoryDb()), auth, ...(hubDigest && { hubDigest }) }).request("/api/hub-digest")).json();
    expect(await get()).toEqual([]);
    expect(await get((u) => (u === ALICE ? [notice()] : []))).toEqual([notice()]);
  });

  it("is drawn as text, newest first", () => {
    const html = hubNotices([notice(), notice({ title: "<img src=x>", at: "2026-12-26T09:00:00Z" })]);
    expect(html).not.toContain("<img");
    expect(html.indexOf("&lt;img")).toBeLessThan(html.indexOf("Ficus"));
    expect(hubNotices(null)).toBe("");
  });
});
