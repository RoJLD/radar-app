import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { linkIn } from "../src/core/links.ts";
import { InputError } from "../src/core/model.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { sharedLink } from "../web/links.js";

const URL_ = "https://journal.example/article?id=7";

describe("a link sent to oneself", () => {
  it("is found in what was shared, its trackers out", () => {
    expect(linkIn(`Un bel article ${URL_}&utm_source=x&fbclid=y`)).toBe(URL_);
    expect(linkIn("(voir https://a.example/b).")).toBe("https://a.example/b).".replace(/\)\.$/, ")"));
    expect(linkIn("https://a.example/?q=a+b%20c")).toBe("https://a.example/?q=a+b%20c");
    for (const bad of ["", null, "rien ici", "javascript:alert(1)", "https://u:p" + "@a.example/"]) expect(() => linkIn(bad)).toThrow(InputError);
  });

  it("is kept once, to read, with the page's title, for its user only", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
    let page = () => new Response('<meta property="og:title" content="Un  bel article &amp; plus"><title>x</title>', { headers: { "content-type": "text/html" } });
    const calls: string[] = [];
    const fetch = (async (u: string) => (calls.push(String(u)), String(u).endsWith("/robots.txt") ? new Response("User-agent: *\nDisallow: /prive") : page())) as typeof globalThis.fetch;
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, fetch });
    const add = async (body: unknown) => {
      const r = await app.request("/api/links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, ...((await r.json()) as { added?: boolean; item?: { title: string; seen: boolean; savedAt: string | null } }) };
    };
    expect(await add({ url: `${URL_}&utm_medium=mail` })).toMatchObject({ status: 201, added: true, item: { title: "Un bel article & plus", seen: false, savedAt: expect.any(String) } });
    expect(await add({ url: URL_ })).toMatchObject({ status: 200, added: false });
    expect(calls).toHaveLength(2);
    expect(await add({ url: "https://journal.example/prive/1" })).toMatchObject({ added: true, item: { title: "journal.example/prive/1" } });
    page = () => {
      throw new TypeError("fetch failed");
    };
    expect(await add({ url: "https://journal.example/b" })).toMatchObject({ added: true, item: { title: "journal.example/b" } });
    expect(await add({ url: "https://journal.example/c", title: "Donné" })).toMatchObject({ item: { title: "Donné" } });
    expect((await add({ url: "rien" })).status).toBe(400);
    expect((await store.listFollows(ALICE)).map((f) => f.name)).toEqual(["Mes liens"]);
    expect(await store.listFollows(BOB)).toEqual([]);
  });

  it("is read from what the phone shares", () => {
    expect(sharedLink("?title=Un%20article&text=https%3A%2F%2Fa.example%2Fb")).toEqual({ url: "https://a.example/b", title: "Un article" });
    expect(sharedLink("?title=https%3A%2F%2Fa.example")).toEqual({ url: "https://a.example", title: "" });
    expect(sharedLink("?v=rapports")).toBeNull();
  });
});
