// The protections of Radar's sign-in, the kit's turned on (src/auth/sign-in.ts): an invitation serves once, a session
// nobody uses ends, the account's end asks the passkey again, a new device and unusual refusals are told.
import type { WebAuthnLib } from "@hub/web-kit/accounts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { accountsOf, type Tell, type PasskeyConfig } from "../src/auth/sign-in.ts";
import { memoryDb } from "./helpers.ts";

const ORIGIN = "https://radar.example.org";
const DAY = 86_400_000;
let n = 0;
/** The device's side is not tried here: an answer is good when it repeats its challenge. */
const lib = {
  generateRegistrationOptions: async () => ({ challenge: `reg-${++n}` }),
  verifyRegistrationResponse: async ({ response, expectedChallenge }: { response: { id: string; challenge: string }; expectedChallenge: string }) =>
    ({ verified: response.challenge === expectedChallenge, registrationInfo: { credential: { id: response.id, publicKey: new Uint8Array([1]), counter: 0, transports: [] } } }),
  generateAuthenticationOptions: async () => ({ challenge: `login-${++n}` }),
  verifyAuthenticationResponse: async ({ response, expectedChallenge }: { response: { challenge: string }; expectedChallenge: string }) =>
    ({ verified: response.challenge === expectedChallenge, authenticationInfo: { newCounter: 0 } }),
} as unknown as WebAuthnLib;

async function setup(more: Partial<PasskeyConfig> = {}) {
  const db = sqliteDb(memoryDb()), clock = { at: Date.now() }, told: [string, string][] = [];
  // This computer's own user, from before the accounts.
  await db.run("INSERT INTO users (id, display_name, created_at) VALUES ('local', 'Moi', '2026-01-01T00:00:00.000Z')");
  const tell: Tell = (userId, m) => void told.push([userId, m.title]);
  const accounts = accountsOf(db, () => new Date(clock.at), tell);
  let u = 0;
  const app = createRadar({ db, accounts, auth: { mode: "passkey", origin: ORIGIN, lib, newUserId: () => `user-${++u}`, ...more } });
  const browser = () => {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      for (const line of res.headers.getSetCookie()) {
        const [k = "", v = ""] = line.split(";")[0]!.split("=");
        if (v && !/max-age=0/i.test(line)) jar.set(k, v);
        else jar.delete(k);
      }
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
    };
    /** One of the kit's two steps: its options, then the device's answer. */
    const step = async (what: string, id: string, asked: object = {}) => {
      const o = await call("POST", `/auth/${what}/options`, asked);
      return o.status === 200 ? call("POST", `/auth/${what}/verify`, { response: { id, challenge: o.body.challenge } }) : o;
    };
    return { call, signUp: (id: string, invite?: string) => step("register", id, { displayName: id, invite }), signIn: (id: string) => step("login", id), recheck: (id: string) => step("recheck", id) };
  };
  return { app, accounts, clock, told, browser };
}

describe("who may create an account", () => {
  it("is the first person, then whoever holds a code of theirs, once", async () => {
    const { browser } = await setup();
    const ann = browser();
    expect((await ann.call("GET", "/auth/mode")).body).toEqual({ mode: "passkey", invite: false });
    expect((await ann.signUp("ann")).status).toBe(201);
    expect((await ann.call("GET", "/auth/mode")).body).toEqual({ mode: "passkey", invite: true });
    expect((await browser().signUp("eve")).status).toBe(403);
    const { code } = (await ann.call("POST", "/auth/invitations", { name: "Bob" })).body as { code: string };
    const bob = browser();
    expect((await bob.signUp("bob", code)).status).toBe(201);
    expect((await browser().signUp("eve", code)).status).toBe(403);
    expect((await bob.call("POST", "/auth/invitations", { name: "Eve" })).status).toBe(403);
  });

  it("needs the server's code for the first when there is one", async () => {
    const { browser } = await setup({ invite: "first-code" });
    expect((await browser().signUp("eve")).status).toBe(403);
    expect((await browser().signUp("ann", "first-code")).status).toBe(201);
    expect((await browser().signUp("eve", "first-code")).status).toBe(403);
  });

  it("on the internet, is nobody while that code is not set", async () => {
    const { browser } = await setup({ firstNeedsCode: true });
    expect((await browser().signUp("eve")).status).toBe(403);
  });
});

describe("the care of the sessions", () => {
  it("ends one nobody used for two weeks", async () => {
    const { browser, clock } = await setup();
    const ann = browser();
    await ann.signUp("ann");
    clock.at += 13 * DAY;
    expect((await ann.call("GET", "/auth/me")).status).toBe(200);
    clock.at += 14 * DAY;
    expect((await ann.call("GET", "/auth/me")).status).toBe(401);
  });

  it("says what is kept, and how long", async () => {
    const { browser } = await setup();
    expect((await browser().call("GET", "/auth/kept")).body).toMatchObject({ sessionDays: 30, idleDays: 14, traceDays: 90, copyDays: 14, more: [expect.any(String)] });
  });

  it("asks the passkey again before the account's end", async () => {
    const { browser, clock } = await setup();
    const ann = browser();
    await ann.signUp("ann");
    clock.at += 10 * 60_000;
    expect(await ann.call("DELETE", "/api/account")).toMatchObject({ status: 403, body: { code: "recheck" } });
    await ann.recheck("ann");
    expect((await ann.call("DELETE", "/api/account")).status).toBe(204);
  });

  it("tells a person of a device their account never came from, and the first of unusual refusals", async () => {
    const { browser, told } = await setup();
    await browser().signUp("ann");
    await browser().signIn("ann");
    expect(told).toEqual([["user-1", "Connexion depuis un nouvel appareil"]]);
    for (let i = 0; i < 20; i++) await browser().signUp("eve");
    expect(told.slice(1)).toEqual([["user-1", "Essais de connexion inhabituels"]]);
  });
});
