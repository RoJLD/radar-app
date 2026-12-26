import { describe, expect, it } from "vitest";
import { InputError } from "../src/core/model.ts";
import { SourceError } from "../src/core/sources.ts";
import { LOGBOOK, entryOfRow, hubJournal, journalBase } from "../src/sources/hub-journal.ts";
import { adaptersFor } from "../src/sources/index.ts";

const TS = "2026-12-25T10:00:00.000Z";
const row = (id: number, topic: string, source: string, data: unknown, more = {}) => ({ id, topic, valid: true, duplicate: false, eventId: null, msg: { type: topic.split("/")[2], source, ts: TS, version: 1, data }, ...more });
const NOW = new Date("2026-12-26T08:00:00Z");

describe("the hub's logbook", () => {
  it("tells a fact of the table with the table's words, never the message's", () => {
    expect(entryOfRow(row(1, "hub/focus/session_fin", "focus", { minutes: 25, title: "<b>mine</b>", note: { secret: 1 } }, { eventId: "0193a6f2-7c1e-7b3a-9f10-2c4d5e6f7c20" }), null)).toEqual({
      externalId: "evt_0193a6f2-7c1e-7b3a-9f10-2c4d5e6f7c20",
      kind: "article",
      title: "Session de travail terminée",
      detail: "App Focus · 25 min",
      publishedAt: TS,
    });
    expect(entryOfRow(row(2, "hub/plantes/arrosee", "plantes", { plantId: "p", nom: "Ficus d'exemple" }), null)).toMatchObject({ externalId: `evt_plantes.arrosee.${TS}`, title: "Plante arrosée", detail: "Plantes · Ficus d'exemple" });
    expect(entryOfRow(row(3, "hub/plantes/arrosee", "plantes", { nom: { not: "a text" } }), null)).toMatchObject({ detail: "Plantes" });
  });

  it("gives nothing for what the table does not tell, what the journal refused, another app's words, and Radar's own", () => {
    const told = row(1, "hub/plantes/arrosee", "plantes", { nom: "Ficus" });
    expect(entryOfRow(told, null)).not.toBeNull();
    expect(entryOfRow({ ...told, valid: false }, null)).toBeNull();
    expect(entryOfRow({ ...told, duplicate: true }, null)).toBeNull();
    expect(entryOfRow(row(1, "hub/plantes/arrosee", "focus", { nom: "Ficus" }), null)).toBeNull();
    expect(entryOfRow(row(1, "hub/plantes/soif", "plantes", { nom: "Ficus" }), null)).toBeNull();
    expect(entryOfRow(row(1, "hub/plantes/etat/tournee", "plantes", {}), null)).toBeNull();
    expect(entryOfRow({ ...told, msg: { ...told.msg, ts: "hier" } }, null)).toBeNull();
    expect(entryOfRow(told, "focus")).toBeNull();
    expect(LOGBOOK["hub/radar/rapport_pret"]).toBeDefined();
    expect(entryOfRow(row(1, "hub/radar/rapport_pret", "radar", { id: "r", titre: "Veille", retenus: 3 }), null)).toBeNull();
    expect(entryOfRow({}, null)).toBeNull();
  });

  it("tells an app's own publication only while it is private and the app's", () => {
    const pub = { v: 1, id: "p1", channel: "jalons", author: { kind: "app", name: "Game Studio" }, type: "note", title: "Jalon atteint", summary: "Le prototype tourne.", url: "http://127.0.0.1:8800/x", published_at: TS, visibility: "private", origin: { kind: "app", ref: "game-studio" } };
    expect(entryOfRow(row(1, "hub/game-studio/publication", "game-studio", pub), null)).toMatchObject({ title: "Jalon atteint", detail: "game-studio · Le prototype tourne.", url: null });
    expect(entryOfRow(row(1, "hub/game-studio/publication", "game-studio", { ...pub, url: "https://example.com/x" }), null)).toMatchObject({ url: "https://example.com/x" });
    expect(entryOfRow(row(1, "hub/game-studio/publication", "game-studio", { ...pub, visibility: "public" }), null)).toBeNull();
    expect(entryOfRow(row(1, "hub/game-studio/publication", "game-studio", { ...pub, author: { kind: "person", name: "x" } }), null)).toBeNull();
    expect(entryOfRow(row(1, "hub/game-studio/publication", "game-studio", { ...pub, title: 3 }), null)).toBeNull();
  });

  it("reads the last week first, then only what came since", async () => {
    const calls: string[] = [];
    const answer = (events: unknown[]) => (async (u: string, init?: RequestInit) => {
      calls.push(String(u));
      expect(init?.redirect).toBe("error");
      return new Response(JSON.stringify({ events }));
    }) as typeof fetch;
    const a = hubJournal();
    const first = await a.fetch({ ref: "tout", settings: {}, cursor: null, now: NOW, fetch: answer([row(41, "hub/plantes/soif", "plantes", {}), row(42, "hub/plantes/arrosee", "plantes", { nom: "Ficus" })]) });
    expect(first).toMatchObject({ name: "Journal de bord du hub", cursor: "42", entries: [{ title: "Plante arrosée" }] });
    const u = new URL(calls[0]!);
    expect(`${u.origin}${u.pathname}`).toBe("http://127.0.0.1:8795/api/journal");
    expect(Object.fromEntries(u.searchParams)).toEqual({ topic: "hub/#", limit: "500", since: "2026-12-19T08:00:00.000Z" });
    const next = await a.fetch({ ref: "focus", settings: {}, cursor: "42", now: NOW, fetch: answer([]) });
    expect(next).toMatchObject({ name: "Journal de bord : App Focus", cursor: "42", entries: [] });
    expect(new URL(calls[1]!).searchParams.get("after")).toBe("42");
    expect(new URL(calls[1]!).searchParams.has("since")).toBe(false);
  });

  it("says why when the journal is not there, and reads this computer only", async () => {
    const a = hubJournal();
    const ctx = { ref: "tout", settings: {}, cursor: null, now: NOW };
    await expect(a.fetch({ ...ctx, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch })).rejects.toThrow(/hub-bus\) is not running here/);
    await expect(a.fetch({ ...ctx, fetch: (async () => new Response("no", { status: 500 })) as typeof fetch })).rejects.toThrow(/HTTP 500/);
    await expect(a.fetch({ ...ctx, fetch: (async () => new Response("<html>")) as typeof fetch })).rejects.toThrow(/did not answer as a journal/);
    expect(journalBase(undefined)).toBe("http://127.0.0.1:8795");
    expect(journalBase("http://localhost:9000/x")).toBe("http://localhost:9000");
    for (const bad of ["http://192.168.1.20:8795", "https://hub.example", "http://user:pw@127.0.0.1:8795", "pas une adresse"]) expect(() => journalBase(bad)).toThrow(SourceError);
    await expect(hubJournal("http://192.168.1.20:8795").fetch({ ...ctx, fetch })).rejects.toThrow(/another machine is not built/);
  });

  it("takes « tout » or one app's id", () => {
    const a = hubJournal();
    expect(a.normalise("", {})).toEqual({ ref: "tout", settings: {} });
    expect(a.normalise(" Plantes ", {})).toEqual({ ref: "plantes", settings: {} });
    expect(() => a.normalise("mes plantes", {})).toThrow(InputError);
  });

  it("is offered only where Radar runs with the hub", () => {
    expect(Object.keys(adaptersFor({}))).not.toContain("hub-journal");
    expect(Object.keys(adaptersFor({ HUB_BUS_URL: " " }))).not.toContain("hub-journal");
    expect(Object.keys(adaptersFor({ HUB_BUS_URL: "mqtt://127.0.0.1:1883" }))).toContain("hub-journal");
    expect(Object.keys(adaptersFor({ HUB_JOURNAL_URL: "http://127.0.0.1:8795" }))).toContain("hub-journal");
  });
});
