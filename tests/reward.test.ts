// The reward mode's bridge with App Focus (SPEC §5.5, wi-radar-focus-bridge): App Focus's hub/focus/session_fin read
// from the hub's bus, against an in-memory MQTT broker (aedes) that, like the hub's Mosquitto, admits only the apps'
// identities with their password and lets each publish under its own prefix (hub-apps docs/bus.md, ADR-019).
import type { MqttClient } from "mqtt";
import { afterEach, describe, expect, it } from "vitest";
import { connectFocusBridge, type FocusLink } from "../src/bus/focus.ts";
import { focusSessionOf, REWARD_UNLOCK_MIN, unlocks, unlockUntil, type FocusSession } from "../src/core/reward.ts";
import { buildServer } from "../src/node/server.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { rewardLock } from "../web/logic.js";
import { client, PASSWORD, startBroker, until } from "./broker.ts";
import { ALICE, BOB, memoryDb, memoryStore, testApp } from "./helpers.ts";

const TOPIC = "hub/focus/session_fin";

/** App Focus's side: a plain MQTT client as the identity « focus ». */
const appFocus = (url: string): Promise<MqttClient> => client(url, "focus");
const sessionFin = (data: Record<string, unknown>, ts = "2026-12-07T09:55:00.000Z") =>
  JSON.stringify({ type: "session_fin", source: "focus", ts, version: 1, data });
const DATA = { sessionId: "s-1", minutes: 25, outcome: "completed", eventId: "e-1", startedAt: "2026-12-07T09:30:00.000Z", endedAt: "2026-12-07T09:55:00.000Z" };
const publish = (c: MqttClient, payload: string) => new Promise<void>((ok) => c.publish(TOPIC, payload, { qos: 1 }, () => ok()));

const session = (over: Partial<FocusSession> = {}): FocusSession => ({ eventId: "e-1", sessionId: "s-1", minutes: 25, outcome: "completed", endedAt: "2026-12-07T09:55:00.000Z", ...over });

let cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

describe("a session_fin message", () => {
  it("reads the catalogue's v1 data; eventId, else the session, is the dedupe key", () => {
    expect(focusSessionOf({ ts: "x", version: 1, data: DATA })).toEqual(session());
    expect(focusSessionOf({ ts: "2026-12-07T09:55:00Z", version: 1, data: { sessionId: "s-2", minutes: 5, outcome: "aborted" } }))
      .toEqual({ eventId: "s-2", sessionId: "s-2", minutes: 5, outcome: "aborted", endedAt: "2026-12-07T09:55:00.000Z" });
  });

  it("sets aside what is not one", () => {
    for (const bad of [null, { version: 2, data: DATA }, { version: 1, data: { ...DATA, minutes: -1 } }, { version: 1, data: { ...DATA, sessionId: "" } }, { version: 1, data: { ...DATA, endedAt: "soon" } }, { version: 1, data: "x" }]) {
      expect(focusSessionOf(bad)).toBeNull();
    }
  });

  it("only a completed session unlocks, for 30 minutes from its end (from now when its end is ahead)", () => {
    expect(unlocks(session())).toBe(true);
    for (const outcome of ["partial", "paused", "blocked", "aborted"]) expect(unlocks(session({ outcome }))).toBe(false);
    expect(REWARD_UNLOCK_MIN).toBe(30);
    const now = new Date("2026-12-07T10:00:00Z");
    expect(unlockUntil("2026-12-07T09:55:00.000Z", now)).toBe("2026-12-07T10:25:00.000Z");
    expect(unlockUntil("2026-12-07T11:00:00.000Z", now)).toBe("2026-12-07T10:30:00.000Z");
  });
});

describe("the store's unlocks", () => {
  it("unlock the users with the bridge on, once per event, while the unlock lasts", async () => {
    const s = await memoryStore(); // its clock: 2026-12-07T10:00:00Z
    await s.updateSettings(ALICE, { reward: true, focusBridge: true });
    await s.updateSettings(BOB, { reward: true });
    expect(await s.unlockFromFocus(session())).toEqual([ALICE]);
    expect(await s.unlockFromFocus(session())).toEqual([]); // QoS 1 delivered it twice
    expect(await s.rewardFor(ALICE)).toMatchObject({ reward: true, focusBridge: true, unlocked: true, until: "2026-12-07T10:25:00.000Z", session: { minutes: 25, endedAt: "2026-12-07T09:55:00.000Z" } });
    expect(await s.rewardFor(BOB)).toMatchObject({ focusBridge: false, unlocked: false, until: null, session: null });
    expect(await s.listUnlocks(ALICE)).toEqual([{ sessionId: "s-1", minutes: 25, endedAt: "2026-12-07T09:55:00.000Z", until: "2026-12-07T10:25:00.000Z" }]);
  });

  it("do nothing for a session not completed, and end when the unlock runs out or the bridge is turned off", async () => {
    let now = new Date("2026-12-07T10:00:00Z");
    const s = new Store(sqliteDb(memoryDb()), () => now);
    await s.ensureUser(ALICE, "Alice");
    await s.updateSettings(ALICE, { reward: true, focusBridge: true });
    expect(await s.unlockFromFocus(session({ outcome: "aborted" }))).toEqual([]);
    expect((await s.rewardFor(ALICE)).unlocked).toBe(false);
    await s.unlockFromFocus(session());
    expect((await s.rewardFor(ALICE)).unlocked).toBe(true);
    await s.updateSettings(ALICE, { focusBridge: false });
    expect((await s.rewardFor(ALICE)).unlocked).toBe(false);
    await s.updateSettings(ALICE, { focusBridge: true });
    now = new Date("2026-12-07T10:26:00Z");
    expect((await s.rewardFor(ALICE)).unlocked).toBe(false);
    // a month later, the next session prunes the old unlocks
    now = new Date("2027-01-10T10:00:00Z");
    await s.unlockFromFocus(session({ eventId: "e-2", sessionId: "s-2", endedAt: "2027-01-10T09:55:00.000Z" }));
    expect((await s.listUnlocks(ALICE)).map((u) => u.sessionId)).toEqual(["s-2"]);
  });

  it("go with the account: erased with the user", async () => {
    const s = await memoryStore();
    await s.updateSettings(ALICE, { focusBridge: true });
    await s.unlockFromFocus(session());
    await s.deleteUser(ALICE);
    expect(await s.listUnlocks(ALICE)).toEqual([]);
  });
});

describe("GET /api/reward and the setting", () => {
  it("says the bridge is not on this host by default (Workers), and takes focusBridge", async () => {
    const { call } = await testApp();
    expect(await (await call("GET", "/api/reward")).json()).toEqual({
      reward: false, focusBridge: false, bridge: { available: false, connected: false, why: "no hub bus on this host" }, unlocked: false, until: null, session: null,
    });
    expect(await (await call("PATCH", "/api/settings", ALICE, { focusBridge: true })).json()).toMatchObject({ focusBridge: true });
    expect((await call("PATCH", "/api/settings", ALICE, { focusBridge: "yes" })).status).toBe(400);
    expect((await call("GET", "/api/reward", null)).status).toBe(401);
  });

  it("reports this server's bridge and the caller's unlock", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db); // the real clock, as the server's
    await store.ensureUser(ALICE, "Alice");
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: 8790, bridge: () => ({ available: true, connected: true, why: "" }) });
    const get = (p: string) => app.request(p, { headers: { host: "127.0.0.1:8790" } });
    await store.updateSettings(ALICE, { reward: true, focusBridge: true });
    expect(await (await get("/api/reward")).json()).toMatchObject({ bridge: { available: true, connected: true }, unlocked: false });
    await store.unlockFromFocus(session({ endedAt: new Date().toISOString() }));
    const r = (await (await get("/api/reward")).json()) as { unlocked: boolean; session: unknown };
    expect(r.unlocked).toBe(true);
    expect(r.session).toMatchObject({ minutes: 25 });
  });
});

describe("Radar on the hub's bus", { timeout: 15000 }, () => {
  async function link(url: string, onSession: (s: FocusSession) => unknown, password = PASSWORD): Promise<FocusLink> {
    // HUB_BUS_PASSWORD_RADAR wins over HUB_BUS_PASSWORD, which on the owner's PC is the hub's bridge's (kit 0.20.0)
    const l = await connectFocusBridge({ env: { HUB_BUS_URL: url, HUB_BUS_PASSWORD_RADAR: password, HUB_BUS_PASSWORD: "the-bridge-s-own" }, onSession }); // gitleaks:allow (an invented password)
    cleanup.push(() => l.close());
    return l;
  }

  it("is off without HUB_BUS_URL and says why", async () => {
    const l = await connectFocusBridge({ env: {}, onSession: () => {} });
    expect(l.status()).toEqual({ available: false, connected: false, why: "HUB_BUS_URL is not set" });
    await l.close();
  });

  it("a completed App Focus session unlocks the users who turned the bridge on, once", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const store = await memoryStore();
    await store.updateSettings(ALICE, { reward: true, focusBridge: true });
    const got: FocusSession[] = [];
    const l = await link(b.url, async (s) => { got.push(s); await store.unlockFromFocus(s); });
    await until(() => l.status().connected);
    const focus = await appFocus(b.url);
    cleanup.push(() => focus.endAsync());
    const now = new Date("2026-12-07T09:55:00.000Z").toISOString();
    await publish(focus, sessionFin({ ...DATA, endedAt: now }, now));
    await publish(focus, sessionFin({ ...DATA, endedAt: now }, now)); // delivered twice
    await publish(focus, sessionFin({ ...DATA, eventId: "e-9", sessionId: "s-9", outcome: "aborted" }));
    await until(() => got.length === 3);
    expect(got.map((s) => s.outcome)).toEqual(["completed", "completed", "aborted"]);
    expect(await store.rewardFor(ALICE)).toMatchObject({ unlocked: true, until: "2026-12-07T10:25:00.000Z" });
    expect(await store.listUnlocks(ALICE)).toHaveLength(1);
  });

  it("sets aside a message that breaks the catalogue, and the broker refuses Radar's identity a wrong password", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const got: FocusSession[] = [];
    const lines: string[] = [];
    const l = await connectFocusBridge({ env: { HUB_BUS_URL: b.url, HUB_BUS_PASSWORD: PASSWORD }, log: (x) => lines.push(x), onSession: (s) => got.push(s) });
    cleanup.push(() => l.close());
    await until(() => l.status().connected);
    const focus = await appFocus(b.url);
    cleanup.push(() => focus.endAsync());
    await publish(focus, sessionFin({ minutes: 25, outcome: "completed" }));
    await until(() => lines.some((x) => x.includes("set aside")));
    expect(got).toEqual([]);
    const wrong = await link(b.url, () => {}, "not-it");
    await new Promise((r) => setTimeout(r, 300));
    expect(wrong.status()).toMatchObject({ available: true, connected: false });
  });
});

describe("the page's lock", () => {
  const settings = { reward: true, focusBridge: true };
  const on = { available: true, connected: true, why: "" };
  it("App Focus opens it when the bridge is on and the server reads the bus", () => {
    expect(rewardLock(settings, { bridge: on, unlocked: false }, false)).toEqual({ locked: true, mode: "focus", note: "" });
    expect(rewardLock(settings, { bridge: on, unlocked: true }, false)).toMatchObject({ locked: false, mode: "focus" });
    expect(rewardLock(settings, { bridge: { ...on, connected: false }, unlocked: false }, false).note).toMatch(/reconnexion/);
    expect(rewardLock(settings, { bridge: on, unlocked: false }, true).locked).toBe(false); // « Débloquer »
  });
  it("the page's own Pomodoro otherwise, saying why when the bridge was asked for", () => {
    expect(rewardLock({ reward: false, focusBridge: true }, null, false)).toEqual({ locked: false, mode: "off", note: "" });
    expect(rewardLock({ reward: true, focusBridge: false }, { bridge: on }, false)).toEqual({ locked: true, mode: "local", note: "" });
    expect(rewardLock(settings, { bridge: { available: false, connected: false, why: "HUB_BUS_URL is not set" } }, false).note).toMatch(/HUB_BUS_URL is not set/);
    expect(rewardLock(settings, null, false)).toMatchObject({ locked: true, mode: "local" });
    expect(rewardLock(settings, null, false).note).toMatch(/serveur injoignable/);
  });
});
