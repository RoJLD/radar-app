import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { accountsOf } from "../src/auth/sign-in.ts";
import type { WebAuthnLib } from "@hub/web-kit/accounts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { memoryDb } from "./helpers.ts";

const ORIGIN = "http://localhost:8790";

// The WebAuthn library stubbed: a « response » says which challenge it answers and whether it is good. The real
// ceremonies are checked end to end with a virtual authenticator (README, runbook); here, Radar's own logic.
let n = 0;
const lib = {
  generateRegistrationOptions: async (o: { rpID: string; userName: string; excludeCredentials?: unknown[] }) => ({ challenge: `reg-${++n}`, rp: { id: o.rpID }, user: { name: o.userName }, excludeCredentials: o.excludeCredentials }),
  verifyRegistrationResponse: async ({ response, expectedChallenge, expectedOrigin }: { response: { id: string; challenge: string }; expectedChallenge: string; expectedOrigin: string }) =>
    response.challenge === expectedChallenge && expectedOrigin === ORIGIN
      ? { verified: true, registrationInfo: { credential: { id: response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] } } }
      : { verified: false },
  generateAuthenticationOptions: async () => ({ challenge: `login-${++n}` }),
  verifyAuthenticationResponse: async ({ response, expectedChallenge, credential }: { response: { challenge: string; sig: string }; expectedChallenge: string; credential: { counter: number; publicKey: Uint8Array } }) =>
    response.challenge === expectedChallenge && response.sig === "good" && credential.publicKey.join() === "1,2,3"
      ? { verified: true, authenticationInfo: { newCounter: credential.counter + 1 } }
      : { verified: false },
} as unknown as WebAuthnLib;

function setup(origin = ORIGIN, now?: () => Date, signup: "invited" | "open" = "open") {
  const db = sqliteDb(memoryDb());
  const accounts = accountsOf(db, now);
  let u = 0;
  const app = createRadar({ db, accounts, auth: { mode: "passkey", origin, lib, newUserId: () => `user-${++u}`, signup } });
  return { app, accounts };
}

/** A browser: keeps the cookies the server sets, sends the page's origin on writes. */
function browser(app: ReturnType<typeof setup>["app"], origin = ORIGIN) {
  const jar = new Map<string, string>();
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.request(path, {
      method,
      headers: {
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(method !== "GET" ? { origin } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const sc of r.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const [k, v] = kv!.split("=");
      if (/max-age=0/i.test(sc) || v === "") jar.delete(k!);
      else jar.set(k!, v!);
    }
    return r;
  };
  return { call, jar };
}

async function signUp(b: ReturnType<typeof browser>, displayName: string, credentialId: string) {
  const opts = (await (await b.call("POST", "/auth/register/options", { displayName })).json()) as { challenge: string };
  return b.call("POST", "/auth/register/verify", { response: { id: credentialId, challenge: opts.challenge }, deviceLabel: "PC" });
}

async function signIn(b: ReturnType<typeof browser>, credentialId: string, sig = "good") {
  const opts = (await (await b.call("POST", "/auth/login/options")).json()) as { challenge: string };
  return b.call("POST", "/auth/login/verify", { response: { id: credentialId, challenge: opts.challenge, sig } });
}

describe("passkey sign-up", () => {
  it("creates the account, its passkey and a session in an HttpOnly, Lax cookie", async () => {
    const { app } = setup();
    const b = browser(app);
    const r = await signUp(b, "Alice", "cred-a");
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ user: { id: "user-1", displayName: "Alice" } });
    const cookie = r.headers.getSetCookie().find((c) => c.startsWith("radar_session="))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/Secure/);
    const me = (await (await b.call("GET", "/auth/me")).json()) as { user: { displayName: string }; passkeys: { deviceLabel: string }[] };
    expect(me.user.displayName).toBe("Alice");
    expect(me.passkeys).toEqual([expect.objectContaining({ deviceLabel: "PC" })]);
    expect((await b.call("POST", "/api/follows", { name: "An anime", category: "oeuvre" })).status).toBe(201);
  });

  it("marks the cookie Secure on an https origin", async () => {
    const origin = "https://radar.example.org";
    const { app } = setup(origin);
    const b = browser(app, origin);
    const opts = (await (await b.call("POST", "/auth/register/options", { displayName: "Alice" })).json()) as { challenge: string };
    const r = await b.call("POST", "/auth/register/verify", { response: { id: "cred-a", challenge: opts.challenge } });
    // the stub only verifies the localhost origin: the refusal still clears the challenge cookie, Secure
    expect(r.status).toBe(400);
    expect(r.headers.getSetCookie().join()).toMatch(/__Host-radar_challenge=;.*Secure/);
  });

  it("needs a name, a live challenge used once, and refuses a passkey twice", async () => {
    const { app } = setup();
    const b = browser(app);
    const noName = await b.call("POST", "/auth/register/options", {});
    expect(noName.status).toBe(400);
    expect(((await noName.json()) as { field: string }).field).toBe("displayName");
    expect((await b.call("POST", "/auth/register/verify", { response: { id: "x", challenge: "none" } })).status).toBe(400);
    const opts = (await (await b.call("POST", "/auth/register/options", { displayName: "Alice" })).json()) as { challenge: string };
    const saved = b.jar.get("radar_challenge")!;
    expect((await b.call("POST", "/auth/register/verify", { response: { id: "cred-a", challenge: opts.challenge } })).status).toBe(201);
    b.jar.set("radar_challenge", saved); // a replay of the same challenge
    expect((await b.call("POST", "/auth/register/verify", { response: { id: "cred-b", challenge: opts.challenge } })).status).toBe(400);
    const again = browser(app);
    expect((await signUp(again, "Mallory", "cred-a")).status).toBe(409);
  });

  it("lets a challenge expire after five minutes", async () => {
    let t = new Date("2026-12-07T10:00:00Z").getTime();
    const { app } = setup(ORIGIN, () => new Date(t));
    const b = browser(app);
    const opts = (await (await b.call("POST", "/auth/register/options", { displayName: "Alice" })).json()) as { challenge: string };
    t += 6 * 60_000;
    expect((await b.call("POST", "/auth/register/verify", { response: { id: "cred-a", challenge: opts.challenge } })).status).toBe(400);
  });
});

describe("passkey sign-in", () => {
  it("opens a session on another device, and counts the passkey's use", async () => {
    const { app, accounts } = setup();
    await signUp(browser(app), "Alice", "cred-a");
    const phone = browser(app);
    expect((await phone.call("GET", "/api/follows")).status).toBe(401);
    const r = await signIn(phone, "cred-a");
    expect(r.status).toBe(200);
    expect(((await r.json()) as { user: { id: string } }).user.id).toBe("user-1");
    expect((await phone.call("GET", "/api/follows")).status).toBe(200);
    expect((await accounts.passkey("cred-a"))?.counter).toBe(1);
  });

  it("refuses an unknown passkey and a bad signature", async () => {
    const { app } = setup();
    await signUp(browser(app), "Alice", "cred-a");
    const b = browser(app);
    expect((await signIn(b, "cred-z")).status).toBe(401);
    expect((await signIn(b, "cred-a", "forged")).status).toBe(401);
    expect(b.jar.has("radar_session")).toBe(false);
  });

  it("adds a second passkey to the signed-in account", async () => {
    const { app, accounts } = setup();
    const b = browser(app);
    await signUp(b, "Alice", "cred-a");
    const opts = (await (await b.call("POST", "/auth/register/options", {})).json()) as { challenge: string; excludeCredentials: { id: string }[] };
    expect(opts.excludeCredentials.map((c) => c.id)).toEqual(["cred-a"]);
    expect((await b.call("POST", "/auth/register/verify", { response: { id: "cred-phone", challenge: opts.challenge }, deviceLabel: "Phone" })).status).toBe(201);
    expect((await accounts.passkeysOf("user-1")).map((p) => p.id)).toEqual(["cred-a", "cred-phone"]);
  });
});

describe("sessions and origins", () => {
  it("keeps each account's data to itself", async () => {
    const { app } = setup();
    const alice = browser(app);
    const bob = browser(app);
    await signUp(alice, "Alice", "cred-a");
    await signUp(bob, "Bob", "cred-b");
    await alice.call("POST", "/api/follows", { name: "A venue", category: "lieu" });
    expect(await (await bob.call("GET", "/api/follows")).json()).toEqual([]);
  });

  it("refuses a write from another origin or with none", async () => {
    const { app } = setup();
    const b = browser(app);
    await signUp(b, "Alice", "cred-a");
    expect((await b.call("POST", "/api/follows", { name: "x", category: "theme" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await b.call("POST", "/auth/login/options", undefined, { origin: "" })).status).toBe(403);
    expect((await b.call("GET", "/api/follows", undefined, { origin: "https://evil.example" })).status).toBe(200);
  });

  it("logs out: the cookie cleared and its token dead", async () => {
    const { app } = setup();
    const b = browser(app);
    await signUp(b, "Alice", "cred-a");
    const token = b.jar.get("radar_session")!;
    expect((await b.call("POST", "/auth/logout")).status).toBe(204);
    expect(b.jar.has("radar_session")).toBe(false);
    expect((await b.call("GET", "/auth/me", undefined, { cookie: `radar_session=${token}` })).status).toBe(401);
  });
});

describe("the account", () => {
  it("exports everything of the user's, then is erased with its data and sessions", async () => {
    const { app, accounts } = setup();
    const b = browser(app);
    await signUp(b, "Alice", "cred-a");
    await b.call("POST", "/api/follows", { name: "An anime", category: "oeuvre" });
    const exp = await b.call("GET", "/api/account/export");
    expect(exp.headers.get("content-disposition")).toContain("radar-export.json");
    const data = (await exp.json()) as { format: string; follows: unknown[]; passkeys: Record<string, unknown>[] };
    expect(data.format).toBe("radar-export/1");
    expect(data.follows).toHaveLength(1);
    expect((data as unknown as { digests: unknown[] }).digests).toEqual([]);
    expect(Object.keys(data.passkeys[0]!)).not.toContain("publicKey");
    expect((await b.call("DELETE", "/api/account")).status).toBe(204);
    expect((await b.call("GET", "/api/follows")).status).toBe(401);
    expect(await accounts.passkey("cred-a")).toBeNull();
    expect((await signIn(browser(app), "cred-a")).status).toBe(401);
  });

  it("in local mode: the local user, an export, no deletion", async () => {
    const db = sqliteDb(memoryDb());
    const app = createRadar({ db, auth: { mode: "local", userId: "local", displayName: "Local user" } });
    expect(await (await app.request("/auth/me")).json()).toMatchObject({ mode: "local", user: { id: "local" } });
    expect((await app.request("/api/account/export")).status).toBe(200);
    expect((await app.request("/api/account", { method: "DELETE" })).status).toBe(400);
  });
});

// @hub/web-kit 0.34.1: the device's sign-in and its removal can cross; the removal wins.
it("opens nothing for a lost device whose passkey was removed while it signed in", async () => {
  const { accounts } = setup();
  const key = (id: string) => ({ id, userId: "user-1", publicKey: "AQID", counter: 0, transports: [], deviceLabel: id });
  await accounts.addPasskey(key("pc"), "Alice");
  await accounts.addPasskey(key("phone"));
  const phone = (await accounts.openSession("user-1", "phone"))!;
  expect(await accounts.removePasskey("user-1", "phone", undefined)).toBe(true);
  expect(await accounts.openSession("user-1", "phone")).toBe(null);
  expect(await accounts.addPasskey(key("another"), null, phone)).toBe(false);
  expect(await accounts.openSession("user-1", "pc")).toEqual(expect.any(String));
});
