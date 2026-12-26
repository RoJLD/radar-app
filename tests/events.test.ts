import { describe, expect, it } from "vitest";
import { InputError } from "../src/core/model.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { events, icsEvents, instantIn, pageEvents, whenOf } from "../src/sources/events.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { recipeBody } from "../web/recipes.js";

const NOW = new Date("2026-12-26T10:00:00Z");
const URL_ = "https://town.example/agenda.ics";
const ICS = (jazz = "20270115T203000") =>
  [
    "BEGIN:VCALENDAR", "X-WR-CALNAME:Agenda de la ville", "BEGIN:VEVENT", "UID:1", `DTSTART;TZID=Europe/Paris:${jazz}`, "SUMMARY:Jazz au kiosque\\, avec", "  Lune", "LOCATION:Le Kiosque", "DESCRIPTION:Entrée libre\\nTout public", "URL:https://town.example/jazz",
    "BEGIN:VALARM", "DESCRIPTION:Rappel", "END:VALARM", "END:VEVENT", "BEGIN:VEVENT", "UID:2", "DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20270201", "SUMMARY:Exposition : les ponts", "END:VEVENT",
    "BEGIN:VEVENT", "UID:3", "DTSTART:20261201T180000Z", "SUMMARY:Passé", "END:VEVENT", "BEGIN:VEVENT", "UID:4", "DTSTART:20270301T180000Z", "SUMMARY:Annulé", "STATUS:CANCELLED", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
const serve = (body: string, type = "text/calendar") => (async (u: string) => (String(u).endsWith("/robots.txt") ? new Response("") : new Response(body, { headers: { "content-type": type } }))) as typeof globalThis.fetch;
const read = (fetch: typeof globalThis.fetch, settings = {}, ref = URL_) => events.fetch({ ref, settings, cursor: null, fetch, now: NOW });

describe("a public calendar", () => {
  it("reads the times in their zone, summer and winter", () => {
    expect(instantIn(2027, 7, 14, 21, 0, "Europe/Paris").toISOString()).toBe("2027-07-14T19:00:00.000Z");
    expect(whenOf("20270115T203000", "America/New_York")!.at).toBe("2027-01-16T01:30:00.000Z");
    expect(whenOf("2027-01-15T20:30:00+01:00")).toEqual({ at: "2027-01-15T19:30:00.000Z", timed: true });
    expect(whenOf("2027-01-15")).toEqual({ at: "2027-01-14T23:00:00.000Z", timed: false });
    expect([whenOf("bientôt"), whenOf("20271345")]).toEqual([null, null]);
  });

  it("gives its events, the cancelled ones and the alarms left out", () => {
    const { name, events: list } = icsEvents(ICS());
    expect(name).toBe("Agenda de la ville");
    expect(list.map((e) => e.title)).toEqual(["Jazz au kiosque, avec Lune", "Exposition : les ponts", "Passé"]);
    expect(list[0]).toMatchObject({ start: "2027-01-15T19:30:00.000Z", place: "Le Kiosque", summary: "Entrée libre Tout public" });
  });

  it("tells what is to come or under way, and puts what is to come in the agenda", async () => {
    const r = await read(serve(ICS()));
    expect(r.name).toBe("Agenda de la ville");
    expect(r.entries.map((e) => [e.kind, e.title, e.detail])).toEqual([
      ["programme", "Exposition : les ponts", "mardi 1 décembre 2026"],
      ["programme", "Jazz au kiosque, avec Lune", "vendredi 15 janvier 2027 à 20:30 · Le Kiosque"],
    ]);
    expect(r.upcoming).toEqual([{ externalId: r.entries[1]!.externalId, kind: "programme", title: "Jazz au kiosque, avec Lune", url: "https://town.example/jazz", detail: "Le Kiosque", at: "2027-01-15T19:30:00.000Z" }]);
    expect((await read(serve(ICS()))).entries[1]!.externalId).toBe(r.entries[1]!.externalId);
    expect((await read(serve(ICS("20270116T203000")))).entries[1]!.externalId).not.toBe(r.entries[1]!.externalId);
    expect((await read(serve(ICS()), { match: "JAZZ, théâtre" })).entries).toHaveLength(1);
  });

  it("reads a page that describes its events, and says when one does not", async () => {
    const page = `<title>Le club</title><script type="application/ld+json">${JSON.stringify([{ "@type": "MusicEvent", name: "Trio &amp; co".replace("&amp;", "&"), startDate: "2027-02-03T20:00", location: { "@type": "Place", name: "Le Club", address: { addressLocality: "Villeneuve" } }, url: "/trio" }, { "@type": "Event", name: "Annulé", startDate: "2027-02-04", eventStatus: "https://schema.org/EventCancelled" }])}</script>`;
    expect(pageEvents(page, "https://club.example/agenda").events).toEqual([expect.objectContaining({ title: "Trio & co", start: "2027-02-03T19:00:00.000Z", place: "Le Club, Villeneuve", url: "https://club.example/trio" })]);
    expect((await read(serve(page, "text/html"), {}, "https://club.example/agenda")).entries).toHaveLength(1);
    await expect(read(serve("<p>Concert vendredi</p>", "text/html"))).rejects.toThrow(/does not describe its events/);
    await expect(read(serve("%PDF", "application/pdf"))).rejects.toThrow(/neither a calendar nor a web page/);
  });

  it("is followed by its address or by the recipe", () => {
    expect(events.normalise("webcal://town.example/agenda.ics", { match: " jazz " })).toEqual({ ref: URL_, settings: { match: "jazz" } });
    expect(planRecipe(recipeBody("agenda", { name: "Ma ville", pages: URL_, match: "jazz" }))).toEqual([{ name: "Ma ville", relevance: null, report: null, sources: [{ source: "events", ref: URL_, settings: { match: "jazz" } }] }]);
    expect(() => planRecipe({ recipe: "agenda", name: "Ma ville" })).toThrow(InputError);
  });
});
