// Radar's releases to come for Envies' agenda (wi-radar-calendar-events, SPEC §5.6): AniList's coming episodes kept
// per source, the items in Envies' shape (checked by Envies' own parser, tests/envies-agenda.ts), and the retained
// state hub/radar/etat/agenda published on an in-memory broker. No network but the loopback.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import type { MqttClient } from "mqtt";
import { afterEach, describe, expect, it } from "vitest";
import { parseReport } from "../src/api/ingest-api.ts";
import { AGENDA_TICK_MS, AgendaPublisher, agendaAccount } from "../src/bus/agenda.ts";
import { connectHubBus, type KitBus } from "../src/bus/hub.ts";
import { agendaItems, GENRES, localDayAndHour, MAX_AGENDA_ITEMS, type UpcomingRelease } from "../src/core/agenda.ts";
import { checkSource, MAX_UPCOMING } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { watchWrites } from "../src/node/server.ts";
import { anilist } from "../src/sources/anilist.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { client, PASSWORD, startBroker, until } from "./broker.ts";
import { agendaOf } from "./envies-agenda.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");
const MEDIA = readFileSync(join(FIXTURES, "anilist", "media.json"), "utf8");
const NOW = new Date("2026-12-07T12:00:00Z");
/** The PC's zone in these tests: the day and the hour Envies shows are Paris's. */
const TZ = "Europe/Paris";
const TOPIC = "hub/radar/etat/agenda";

const answer = (body = MEDIA) => (async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

async function world() {
  let n = 0;
  let now = NOW;
  const db = sqliteDb(memoryDb());
  const store = new Store(db, () => now, () => `id-${++n}`);
  const sources = new SourceStore(db, () => now, () => `s-${++n}`);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  const follow = await store.createFollow(ALICE, { name: "Le jardin des comètes", category: "oeuvre", kind: "anime", progress: null, link: "https://stream.example.org/jardin" });
  const src = (await sources.add(ALICE, follow.id, { source: "anilist", ref: "https://anilist.co/anime/424242", settings: {} }))!;
  /** One check of the AniList source, its report stored. */
  const check = async (body = MEDIA) => {
    const due = (await sources.due(10)).find((d) => d.id === src.id) ?? { id: src.id, source: "anilist", ref: src.ref, settings: {}, cursor: null };
    return sources.report(await checkSource({ ...due, cursor: null }, { adapters: { anilist }, fetch: answer(body), now: () => now }));
  };
  return { db, store, sources, follow, src, check, setNow: (d: Date) => (now = d), upcoming: (user = ALICE) => sources.upcoming(user, now.toISOString(), MAX_AGENDA_ITEMS) };
}

describe("the releases to come in the store", () => {
  it("keeps a check's coming episodes with their follow, soonest first", async () => {
    const w = await world();
    await w.check();
    const got = await w.upcoming();
    expect(got.map((u) => [u.externalId, u.at])).toEqual([
      ["anilist:424242:ep4", "2026-12-13T11:00:00.000Z"],
      ["anilist:424242:ep5", "2026-12-20T11:00:00.000Z"],
      ["anilist:424242:ep6", "2026-12-27T11:00:00.000Z"],
      ["anilist:424242:ep7", "2027-01-03T11:00:00.000Z"],
    ]);
    expect(got[0]).toEqual({
      externalId: "anilist:424242:ep4",
      kind: "episode",
      title: "The Comet Garden · épisode 4",
      detail: "Épisode 4 sur 12",
      url: "https://anilist.co/anime/424242",
      at: "2026-12-13T11:00:00.000Z",
      followId: w.follow.id,
      followName: "Le jardin des comètes",
      followLink: "https://stream.example.org/jardin",
    });
    expect(await w.upcoming(BOB)).toEqual([]);
  });

  it("replaces the list at each check that reads it, keeps it otherwise, and drops what has passed", async () => {
    const w = await world();
    await w.check();
    await w.sources.report({ sourceId: w.src.id, entries: [], cursor: null, error: null }); // a check that read none
    expect(await w.upcoming()).toHaveLength(4);
    await w.sources.report({ sourceId: w.src.id, entries: [], cursor: null, error: "AniList answered HTTP 500", upcoming: [] });
    expect(await w.upcoming()).toHaveLength(4);
    w.setNow(new Date("2026-12-14T00:00:00Z"));
    expect((await w.upcoming()).map((u) => u.externalId)).toEqual(["anilist:424242:ep5", "anilist:424242:ep6", "anilist:424242:ep7"]);
    const done = JSON.parse(MEDIA);
    done.data.Media.nextAiringEpisode = null;
    done.data.Media.airingSchedule.nodes = [];
    await w.check(JSON.stringify(done));
    expect(await w.upcoming()).toEqual([]);
  });

  it("leaves out a follow « À voir », and goes with its source and its follow", async () => {
    const w = await world();
    await w.check();
    await w.store.updateFollow(ALICE, w.follow.id, { status: "watchlist" });
    expect(await w.upcoming()).toEqual([]);
    await w.store.updateFollow(ALICE, w.follow.id, { status: "active" });
    expect(await w.upcoming()).toHaveLength(4);
    await w.sources.remove(ALICE, w.src.id);
    expect(await w.db.all("SELECT * FROM upcoming", [])).toEqual([]);
  });

  it("takes them from an ingestor elsewhere, checked (the ingest API)", () => {
    const u = { externalId: "anilist:1:ep2", kind: "episode", title: "Ep 2", at: "2026-12-13T11:00:00Z", url: "https://anilist.co/anime/1" };
    expect(parseReport({ sourceId: "s", entries: [], upcoming: [u] }).upcoming).toEqual([{ ...u, detail: undefined, at: "2026-12-13T11:00:00.000Z" }]);
    expect(parseReport({ sourceId: "s", entries: [] })).not.toHaveProperty("upcoming");
    for (const bad of [{ ...u, at: "soon" }, { ...u, kind: "rumour" }, { ...u, url: "javascript:alert(1)" }, { ...u, title: "" }]) {
      expect(() => parseReport({ sourceId: "s", entries: [], upcoming: [bad] })).toThrow(InputError);
    }
    expect(() => parseReport({ sourceId: "s", entries: [], upcoming: Array(MAX_UPCOMING + 1).fill(u) })).toThrow(InputError);
  });
});

describe("the agenda's items, in Envies' shape (envies SPEC §4.1)", () => {
  const release = (over: Partial<UpcomingRelease> = {}): UpcomingRelease => ({
    externalId: "anilist:424242:ep4",
    kind: "episode",
    title: "The Comet Garden · épisode 4",
    detail: "Épisode 4 sur 12",
    url: "https://anilist.co/anime/424242",
    at: "2026-12-13T11:00:00.000Z",
    followId: "f-1",
    followName: "Le jardin des comètes",
    followLink: "https://stream.example.org/jardin",
    ...over,
  });

  it("says what, when (the day and the hour where the server is), which follow, and links where it is watched", () => {
    expect(agendaItems([release()], { timeZone: TZ })).toEqual([
      {
        id: "anilist:424242:ep4",
        date: "2026-12-13",
        heure: "12:00",
        titre: "The Comet Garden · épisode 4",
        genre: "épisode",
        detail: "Suivi : Le jardin des comètes · Épisode 4 sur 12",
        lien: "https://stream.example.org/jardin",
      },
    ]);
    expect(localDayAndHour("2026-12-13T23:30:00Z", TZ)).toEqual({ date: "2026-12-14", heure: "00:30" });
    expect(localDayAndHour("2027-07-01T22:15:00Z", TZ)).toEqual({ date: "2027-07-02", heure: "00:15" });
    expect(GENRES.chapter).toBe("chapitre");
  });

  it("falls back on the source's page, keeps one per id, and cuts what Envies would refuse", () => {
    const items = agendaItems(
      [release({ followLink: null }), release({ followId: "f-2" }), release({ externalId: "x:2", followLink: "javascript:alert(1)", url: null, title: "t".repeat(300), detail: "" })],
      { timeZone: TZ },
    );
    expect(items.map((i) => i.id)).toEqual(["anilist:424242:ep4", "x:2"]);
    expect(items[0]!.lien).toBe("https://anilist.co/anime/424242");
    expect(items[1]).not.toHaveProperty("lien");
    expect(items[1]!.titre).toHaveLength(200);
    expect(items[1]!.detail).toBe("Suivi : Le jardin des comètes");
    const many = Array.from({ length: MAX_AGENDA_ITEMS + 5 }, (_, i) => release({ externalId: `e-${i}` }));
    expect(agendaItems(many)).toHaveLength(MAX_AGENDA_ITEMS);
  });

  it("is read whole by Envies' own parser", async () => {
    const w = await world();
    await w.check();
    const items = agendaItems(await w.upcoming(), { timeZone: TZ });
    const got = agendaOf({ version: 1, data: { items, updatedAt: NOW.toISOString() } });
    expect(typeof got === "string" ? got : got.setAside).toBe(0);
    if (typeof got === "string") return;
    expect(got.items.map((i) => [i.date, i.heure, i.titre, i.genre, i.lien])).toEqual([4, 5, 6, 7].map((n, k) => [
      ["2026-12-13", "2026-12-20", "2026-12-27", "2027-01-03"][k],
      "12:00",
      `The Comet Garden · épisode ${n}`,
      "épisode",
      "https://stream.example.org/jardin",
    ]));
  });

  const ENVIES = join(import.meta.dirname, "..", "..", "envies", "src", "bus", "agenda.ts");
  const sibling = [ENVIES, join("E:", "VSCODE", "envies", "src", "bus", "agenda.ts")].find((p) => existsSync(p));
  it.skipIf(!sibling)("the copy of Envies' parser is Envies' code (where its checkout is beside)", () => {
    const strip = (s: string) => s.replace(/\r\n/g, "\n");
    const ours = strip(readFileSync(join(import.meta.dirname, "envies-agenda.ts"), "utf8"));
    const body = ours.slice(ours.indexOf("// BEGIN envies src/bus/agenda.ts\n") + 34, ours.indexOf("// END envies src/bus/agenda.ts"));
    expect(strip(readFileSync(sibling!, "utf8"))).toContain(body);
  });
});

describe("who the agenda is for", () => {
  it("the local user; in passkey mode the account RADAR_AGENDA_ACCOUNT names, else nobody", () => {
    expect(agendaAccount({ mode: "local", userId: "local" }, {})).toEqual({ userId: "local" });
    expect(agendaAccount({ mode: "passkey" }, { RADAR_AGENDA_ACCOUNT: " user-alice " })).toEqual({ userId: ALICE });
    expect(agendaAccount({ mode: "passkey" }, {})).toMatchObject({ why: expect.stringMatching(/RADAR_AGENDA_ACCOUNT/) });
  });
});

describe("the writes that change it", () => {
  it("a write the API took under /api/ or /ingest/, not a read nor a refusal", async () => {
    let n = 0;
    const app = watchWrites(async (req) => new Response(null, { status: new URL(req.url).pathname === "/api/bad" ? 400 : 200 }), () => n++);
    await app(new Request("http://x/api/follows", { method: "POST" }));
    await app(new Request("http://x/ingest/report", { method: "POST" }));
    await app(new Request("http://x/api/follows/f-1", { method: "DELETE" }));
    expect(n).toBe(3);
    await app(new Request("http://x/api/follows"));
    await app(new Request("http://x/api/bad", { method: "POST" }));
    await app(new Request("http://x/auth/logout", { method: "POST" }));
    expect(n).toBe(3);
  });
});

describe("Radar's agenda on the hub's bus", { timeout: 20000 }, () => {
  let cleanup: (() => Promise<unknown> | unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.reverse()) await f();
    cleanup = [];
  });

  async function radarBus(url: string): Promise<KitBus> {
    const bus = await connectHubBus({ env: { HUB_BUS_URL: url, HUB_BUS_PASSWORD_RADAR: PASSWORD, HUB_BUS_PASSWORD: "the-bridge-s-own" } }); // gitleaks:allow (an invented password)
    cleanup.push(() => bus.close());
    return bus;
  }

  /** Envies' side: its identity, subscribed to Radar's agenda; each message as it came. */
  async function envies(url: string) {
    const c: MqttClient = await client(url, "envies");
    cleanup.push(() => c.endAsync());
    const got: { retained: boolean; msg: { type: string; source: string; version: number; data: { items: unknown[]; updatedAt: string } } }[] = [];
    c.on("message", (_t, payload, packet) => got.push({ retained: packet.retain, msg: JSON.parse(String(payload)) }));
    await new Promise<void>((ok) => c.subscribe(TOPIC, { qos: 1 }, () => ok()));
    return got;
  }

  it("is off without HUB_BUS_URL, or without an account, and says why", async () => {
    const bus = await connectHubBus({ env: {} });
    const off = new AgendaPublisher({ bus, read: async () => [] });
    expect(off.status()).toEqual({ available: false, why: "HUB_BUS_URL is not set", published: null, publishedAt: null });
    expect(await off.refresh()).toBe("off");
    off.start().poke();
    off.stop();
    const b = await startBroker();
    cleanup.push(b.close);
    const nobody = new AgendaPublisher({ bus: await radarBus(b.url), read: null, why: "RADAR_AGENDA_ACCOUNT is not set" });
    expect(nobody.status()).toMatchObject({ available: false, why: "RADAR_AGENDA_ACCOUNT is not set" });
    expect(await nobody.refresh()).toBe("off");
  });

  it("publishes the releases to come as a retained state at start, again only when they change", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const w = await world();
    await w.check();
    const bus = await radarBus(b.url);
    const lines: string[] = [];
    const agenda = new AgendaPublisher({
      bus,
      read: async () => agendaItems(await w.upcoming(), { timeZone: TZ }),
      now: () => NOW,
      log: (x) => lines.push(x),
      settleMs: 20,
    }).start();
    cleanup.push(() => agenda.stop());
    await until(() => agenda.status().published === 4);
    expect(agenda.status()).toMatchObject({ available: true, why: "", published: 4, publishedAt: NOW.toISOString() });

    // Envies, started later, gets it from the broker (retained), and its own parser takes every item
    const got = await envies(b.url);
    await until(() => got.length === 1);
    expect(got[0]!.retained).toBe(true);
    expect(got[0]!.msg).toMatchObject({ type: "etat/agenda", source: "radar", version: 1, data: { updatedAt: NOW.toISOString() } });
    const read = agendaOf(got[0]!.msg);
    expect(typeof read !== "string" && [read.items.length, read.setAside, read.items[0]!.date, read.items[0]!.heure]).toEqual([4, 0, "2026-12-13", "12:00"]);

    expect(await agenda.refresh()).toBe("unchanged");
    // the follow put back « À voir »: the agenda empties, published once after the write
    await w.store.updateFollow(ALICE, w.follow.id, { status: "watchlist" });
    agenda.poke();
    agenda.poke();
    await until(() => got.length === 2);
    expect(got[1]!.msg.data.items).toEqual([]);
    await new Promise((r) => setTimeout(r, 100));
    expect(got).toHaveLength(2);
    expect(b.refused).toEqual([]);
    expect(lines.some((x) => x.includes("agenda published (4 releases to come)"))).toBe(true);
    expect(AGENDA_TICK_MS).toBe(60_000);
  });

  it("waits for the broker, and publishes once it is there", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const bus = await radarBus(b.url);
    const agenda = new AgendaPublisher({ bus, read: async () => [], settleMs: 20, tickMs: 5000 });
    cleanup.push(() => agenda.stop());
    expect(bus.connected).toBe(false);
    expect(await agenda.refresh()).toBe("waiting");
    agenda.start();
    await until(() => agenda.status().published === 0);
  });
});
