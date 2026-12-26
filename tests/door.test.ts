// Radar opened to its owner's other devices, through the server and its Host check. Invented names.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { doorOf } from "../src/auth/door.ts";
import { buildServer } from "../src/node/server.ts";
import { Store } from "../src/store/store.ts";
// @ts-expect-error: the page's module, plain JavaScript
import { doorView, qrPath } from "../web/door.js";
import { memoryDb } from "./helpers.ts";

const PORT = 8790;
const PC = `http://127.0.0.1:${PORT}`;
const AWAY = "https://pc.example.ts.net:8790";

async function world() {
  const db = sqliteDb(memoryDb());
  await new Store(db).ensureUser("local", "Local user");
  const app = buildServer({ db, auth: { mode: "local", userId: "local", door: doorOf(db, { port: PORT, userId: "local" }) }, port: PORT });
  /** A request as `tailscale serve` carries it (AWAY), or from this PC. */
  const ask = (origin: string, path: string, { body, cookie }: { body?: unknown; cookie?: string } = {}) =>
    app.request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        host: new URL(origin).host,
        ...(origin === AWAY && { "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" }),
        ...(cookie && { cookie }),
        ...(body !== undefined && { origin, "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  return { ask, app };
}
const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const keyOf = (link: string) => link.split("#key=")[1];

describe("Radar on its owner's other devices", () => {
  it("answers this PC alone at first, with no sign-in", async () => {
    const { ask } = await world();
    expect(await (await ask(PC, "/auth/me")).json()).toMatchObject({ mode: "local", user: { id: "local" } });
    expect((await ask(PC, "/api/items")).status).toBe(200);
    expect((await ask(AWAY, "/api/items")).status).toBe(403);
    expect(await (await ask(PC, "/api/opening")).json()).toMatchObject({ level: "me", owner: true });
  });

  it("opens at the private address, where a link lets one device in, once", async () => {
    const { ask } = await world();
    const opened = await ask(PC, "/api/opening", { body: { level: "private", origin: AWAY } });
    const { link } = (await opened.json()) as { link: string };
    expect(link.startsWith(`${AWAY}/#key=`)).toBe(true);
    // This PC goes on, signed in; without its session it is refused, as everybody.
    expect((await ask(PC, "/api/items", { cookie: cookieOf(opened) })).status).toBe(200);
    for (const path of ["/api/items", "/api/account/export", "/api/reports", "/api/channels", "/api/push", "/auth/me"]) {
      for (const from of [PC, AWAY]) expect([path, (await ask(from, path)).status]).toEqual([path, 401]);
    }
    const phone = await ask(AWAY, "/auth/key", { body: { key: keyOf(link) } });
    expect(phone.status).toBe(200);
    expect((await ask(AWAY, "/auth/key", { body: { key: keyOf(link) } })).status).toBe(401);
    const cookie = cookieOf(phone);
    expect(await (await ask(AWAY, "/auth/me", { cookie })).json()).toMatchObject({ mode: "passkey", user: { id: "local" } });
    // The same person, the same data.
    expect((await ask(AWAY, "/api/follows", { cookie, body: { name: "Dune", category: "oeuvre" } })).status).toBe(201);
    expect(await (await ask(PC, "/api/follows", { cookie: cookieOf(opened) })).json()).toHaveLength(1);
  });

  it("makes another link for the owner's devices, and none for someone else", async () => {
    const { ask } = await world();
    const cookie = cookieOf(await ask(PC, "/api/opening", { body: { level: "private", origin: AWAY } }));
    expect(((await (await ask(PC, "/api/opening/people", { cookie, body: { id: "local" } })).json()) as { link: string }).link).toContain("#key=");
    expect((await ask(PC, "/api/opening/people", { cookie, body: { name: "Bo" } })).status).toBe(403);
    expect((await ask(PC, "/api/opening/people", { body: { id: "local" } })).status).toBe(401);
    expect(await (await ask(AWAY, "/auth/mode")).json()).toMatchObject({ invite: true });
  });

  it("closes at once, the data kept", async () => {
    const { ask } = await world();
    const cookie = cookieOf(await ask(PC, "/api/opening", { body: { level: "private", origin: AWAY } }));
    expect((await ask(PC, "/api/opening", { cookie, body: { level: "me" } })).status).toBe(200);
    expect((await ask(AWAY, "/api/items", { cookie })).status).toBe(403);
    expect((await ask(PC, "/api/items")).status).toBe(200);
  });

  it("draws a QR code with its margin, and offers the setting to the owner alone", () => {
    expect(qrPath({ getModuleCount: () => 2, isDark: (y: number, x: number) => y === x })).toEqual({ size: 10, d: "M4 4h1v1h-1zM5 5h1v1h-1z" });
    expect(doorView(null)).toBeNull();
    expect(doorView({ level: "me", owner: false })).toBeNull();
    expect(doorView({ level: "private", origin: AWAY, owner: true })).toMatchObject({ open: true, origin: AWAY });
  });
});
