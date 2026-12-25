import { describe, expect, it } from "vitest";
import { localHostAllowed } from "../src/node/server.ts";
import { BOB, testApp } from "./helpers.ts";

describe("the API", () => {
  it("answers its health without a user, and 401 elsewhere when signed out", async () => {
    const { call } = await testApp();
    expect((await call("GET", "/api/health", null)).status).toBe(200);
    expect((await call("GET", "/api/follows", null)).status).toBe(401);
    expect((await call("GET", "/api/items", null)).status).toBe(401);
  });

  it("creates, lists, patches and deletes follows", async () => {
    const { call } = await testApp();
    const created = await call("POST", "/api/follows", undefined, {
      name: "A scan",
      category: "oeuvre",
      kind: "Scan",
      progress: { done: 57, total: 61, unit: "chapters" },
    });
    expect(created.status).toBe(201);
    const f = (await created.json()) as { id: string };
    expect(await (await call("GET", "/api/follows")).json()).toHaveLength(1);
    const patched = await call("PATCH", `/api/follows/${f.id}`, undefined, { progress: { done: 58, total: 61, unit: "chapters" } });
    expect(((await patched.json()) as { progress: { done: number } }).progress.done).toBe(58);
    expect(f).toMatchObject({ link: null });
    const linked = await call("PATCH", `/api/follows/${f.id}`, undefined, { link: " https://read.example/series/7 " });
    expect(await linked.json()).toMatchObject({ link: "https://read.example/series/7", progress: { done: 58 } });
    expect(await (await call("PATCH", `/api/follows/${f.id}`, undefined, { link: "" })).json()).toMatchObject({ link: null });
    expect((await call("DELETE", `/api/follows/${f.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/follows/${f.id}`)).status).toBe(404);
  });

  it("refuses bad input with the field at fault", async () => {
    const { call } = await testApp();
    const cases: [unknown, string][] = [
      [{ name: "x", category: "film" }, "category"],
      [{ name: " ", category: "theme" }, "name"],
      [{ name: "x", category: "oeuvre", progress: { done: 5, total: 3, unit: "ep" } }, "progress.done"],
      [{ name: "x", category: "oeuvre", link: "javascript:alert(1)" }, "link"],
      [{ name: "x", category: "oeuvre", link: "https://me:pw@read.example/" }, "link"], // an invented address with a user, refused: gitleaks:allow
      [{ name: "x", category: "oeuvre", link: "read.example" }, "link"],
      ["not json", "body"],
    ];
    for (const [body, field] of cases) {
      const r = await call("POST", "/api/follows", undefined, body);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { field: string }).field).toBe(field);
    }
    expect((await call("GET", "/api/items?category=film")).status).toBe(400);
    expect((await call("PATCH", "/api/settings", undefined, { filter: "nope" })).status).toBe(400);
  });

  it("keeps each user's follows and items to themselves", async () => {
    const { call, store } = await testApp();
    const f = (await (await call("POST", "/api/follows", undefined, { name: "A venue", category: "lieu" })).json()) as { id: string };
    const item = await store.addItem("user-alice", { followId: f.id, source: "venue", externalId: "jan", title: "January programme", priority: "week" });
    expect(await (await call("GET", "/api/follows", BOB)).json()).toEqual([]);
    expect((await call("PATCH", `/api/follows/${f.id}`, BOB, { name: "x" })).status).toBe(404);
    expect((await call("PATCH", `/api/items/${item!.id}`, BOB, { seen: true })).status).toBe(404);
    const seen = await call("PATCH", `/api/items/${item!.id}`, undefined, { seen: true });
    expect(((await seen.json()) as { seen: boolean }).seen).toBe(true);
    expect(await (await call("GET", "/api/items?category=lieu")).json()).toHaveLength(1);
  });

  it("reads and changes the settings", async () => {
    const { call } = await testApp();
    expect(await (await call("GET", "/api/settings")).json()).toEqual({ filter: "all", reward: false, digestFrequency: "weekly", focusBridge: false, algorithm: null, discover: false });
    const r = await call("PATCH", "/api/settings", undefined, { reward: true, filter: "theme" });
    expect(await r.json()).toMatchObject({ reward: true, filter: "theme" });
  });

  it("answers 404 for an unknown API route", async () => {
    const { call } = await testApp();
    expect((await call("GET", "/api/nothing")).status).toBe(404);
  });
});

describe("the local server", () => {
  it("serves its own loopback host only", () => {
    expect(localHostAllowed("127.0.0.1:8790", 8790)).toBe(true);
    expect(localHostAllowed("localhost:8790", 8790)).toBe(true);
    expect(localHostAllowed("evil.example:8790", 8790)).toBe(false);
    expect(localHostAllowed("127.0.0.1:9999", 8790)).toBe(false);
    expect(localHostAllowed(undefined, 8790)).toBe(false);
  });
});
