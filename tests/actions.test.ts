import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { draftOf, icsOf, parseAction, touched, type Action } from "../src/core/actions.ts";
import { InputError } from "../src/core/model.ts";
import { ActionStore } from "../src/store/actions.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { actionLine, actionText, mailLink, touchLine } from "../web/actions.js";

const NOW = new Date(2027, 0, 10, 12);
const HOUSE = { id: "p1", name: "Maison", words: ["rénovation", "toit"] };
const base: Action = { id: "a1", itemId: "i1", projectId: null, kind: "event", title: "Aide, dossier; à déposer", note: "Ligne 1\nLigne 2", url: "https://a.example/b", day: "2027-03-31", time: null, createdAt: "2027-01-10T11:00:00.000Z", doneAt: null };

describe("an action prepared from an item", () => {
  it("touches a project by its words, the short ones whole", () => {
    const names = (t: string) => touched(t, [HOUSE]).map((p) => p.name);
    expect(names("Renovations : ce qui change")).toEqual(["Maison"]);
    expect(names("Refaire son toit")).toEqual(["Maison"]);
    expect(names("Des toitures vertes")).toEqual([]);
  });

  it("is filled in from the title, the extract and its first limit", () => {
    expect(draftOf({ title: "Rénovation : une aide", summary: "Une aide existe. Dépôt avant le 31 mars 2027." }, [HOUSE], NOW)).toMatchObject({ kind: "event", day: "2027-03-31", projectId: "p1", title: "Rénovation : une aide" });
    expect(draftOf({ title: "Un article du 3 mars 2027", summary: "x".repeat(900) }, [], NOW)).toMatchObject({ kind: "task", day: null, projectId: null, note: `${"x".repeat(399)}…` });
  });

  it("refuses an event without its day, a date that does not exist, and drops a message's date", () => {
    for (const b of [{ kind: "event" }, { kind: "task", day: "2027-02-30" }, { kind: "event", day: "2027-02-03", time: "25:00" }, { kind: "mail" }, { kind: "task", title: " " }]) expect(() => parseAction({ title: "t", ...b })).toThrow(InputError);
    expect(parseAction({ kind: "message", title: "t", day: "2027-02-03", time: "10:00" })).toMatchObject({ day: null, time: null });
  });

  it("opens in a calendar: whole day or an hour, its text escaped and its lines folded", () => {
    const day = icsOf(base, "Maison");
    expect(day).toContain("DTSTART;VALUE=DATE:20270331\r\nDTEND;VALUE=DATE:20270401\r\n");
    expect(day.replaceAll("\r\n ", "")).toContain("SUMMARY:Aide\\, dossier\\; à déposer\r\nDESCRIPTION:Ligne 1\\nLigne 2\\nProjet : Maison\\nhttps://a.example/b\r\n");
    expect(icsOf({ ...base, time: "23:30" }, null)).toContain("DTSTART:20270331T233000\r\nDTEND:20270401T003000\r\n");
    const long = icsOf({ ...base, title: "é".repeat(200) }, null);
    for (const l of long.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
  });

  it("is kept, changed, done and removed, for its user only, and outlives its article", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    for (const u of [ALICE, BOB]) await store.ensureUser(u, u);
    const follow = await store.createFollow(ALICE, { name: "Thème", category: "theme", kind: null, progress: null });
    const add = (n: string, url: string) => store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: n, title: n, url, priority: "week" });
    const item = (await add("Refaire son toit", "https://a.example/toit"))!;
    const odd = (await add("Autre", "javascript:alert(1)"))!;
    const as = (userId: string) => {
      const app = createRadar({ db, auth: { mode: "local", userId } });
      return async (method: string, path: string, body?: unknown) => {
        const r = await app.request(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
        const text = await r.text();
        return { status: r.status, json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
      };
    };
    const [alice, bob] = [as(ALICE), as(BOB)];
    const project = (await alice("POST", "/api/projects", { name: "Maison", words: ["toit"] })).json;
    expect((await alice("POST", "/api/projects", { name: "Maison", words: ["toit", "mur"] })).json).toMatchObject({ id: project.id, words: ["toit", "mur"] });
    expect((await alice("GET", "/api/projects")).json).toMatchObject({ projects: [{ name: "Maison" }], touches: { [item.id]: [project.id] } });
    const draft = (await alice("GET", `/api/items/${item.id}/draft`)).json;
    expect(draft).toMatchObject({ kind: "task", projectId: project.id });
    expect((await alice("GET", "/api/actions")).json).toEqual([]);

    const kept = await alice("POST", "/api/actions", { ...draft, itemId: item.id, url: "https://other.example/" });
    expect(kept).toMatchObject({ status: 201, json: { url: "https://a.example/toit", doneAt: null } });
    expect((await alice("POST", "/api/actions", { kind: "task", title: "x", itemId: odd.id })).json.url).toBeNull();
    const path = `/api/actions/${kept.json.id}`;

    expect((await bob("GET", `/api/items/${item.id}/draft`)).status).toBe(404);
    expect((await bob("POST", "/api/actions", { ...draft, itemId: item.id })).status).toBe(404);
    for (const [m, p, b] of [["PATCH", path, { done: true }], ["PATCH", path, { ...draft, projectId: null }], ["DELETE", path], ["GET", `${path}/event.ics`], ["DELETE", `/api/projects/${project.id}`]] as const) expect((await bob(m, p, b)).status).toBe(404);
    expect((await bob("GET", "/api/account/export")).json).toMatchObject({ projects: [], actions: [] });
    expect((await alice("PATCH", path, { ...draft, projectId: "nope" })).status).toBe(400);

    expect((await alice("GET", `${path}/event.ics`)).status).toBe(400);
    await alice("PATCH", path, { ...draft, kind: "event", day: "2027-03-01" });
    expect((await alice("GET", `${path}/event.ics`)).json).toContain("Projet : Maison");

    await alice("DELETE", `/api/projects/${project.id}`);
    await store.deleteFollow(ALICE, follow.id);
    expect((await alice("PATCH", path, { done: true })).json).toMatchObject({ itemId: null, projectId: null, url: "https://a.example/toit", doneAt: expect.any(String) });
    expect((await alice("GET", "/api/account/export")).json.actions).toHaveLength(2);
    expect((await alice("DELETE", path)).status).toBe(204);
    await store.deleteUser(ALICE);
    expect(await new ActionStore(db).list(ALICE)).toEqual([]);
  });

  it("is said and carried by the page", () => {
    expect(actionLine({ ...base, time: "14:00" }, "Maison", NOW)).toBe("Rendez-vous · 31 mars à 14:00 · Maison");
    expect(actionLine({ ...base, kind: "task", day: "2026-12-31" }, undefined, NOW)).toBe("Tâche · pour le 31 décembre 2026 · en retard");
    expect(actionText(base, "Maison")).toBe("Aide, dossier; à déposer (projet Maison)\nPour le 31/03/2027\nLigne 1\nLigne 2\nhttps://a.example/b");
    expect(mailLink({ ...base, title: "a&b", note: "c?d" })).toBe("mailto:?subject=a%26b&body=c%3Fd%0D%0A%0D%0Ahttps%3A%2F%2Fa.example%2Fb");
    expect(touchLine({ id: "i" }, { projects: [{ id: "p", name: "<b>" }], touches: { i: ["p"] } })).toContain("&lt;b&gt;");
    expect(touchLine({ id: "i" }, {})).toBe("");
  });
});
