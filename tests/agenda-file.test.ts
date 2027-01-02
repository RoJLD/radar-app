// The releases to come as a file of the hub's common folder, for the household's calendar. Invented releases.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgendaItem } from "../src/core/agenda.ts";
import { agendaPath, sharedAgenda } from "../src/node/agenda-file.ts";

const NOW = new Date("2027-01-02T09:00:00Z");
const item = (id: string, date: string): AgendaItem => ({ id, date, heure: "12:00", titre: `The Comet Garden · ${id}`, genre: "épisode" });

describe("the agenda in the common folder", () => {
  let root = "";
  let lines: string[] = [];
  const log = (x: string) => void lines.push(x);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "radar-agenda-"));
    lines = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const held = () => JSON.parse(readFileSync(agendaPath(root), "utf8"));

  it("is a whole message of the hub's contract 2, written again only when the items change", async () => {
    let items = [item("ep4", "2027-01-10")];
    const agenda = sharedAgenda({ env: { HUB_DATA: root }, read: async () => items, log, now: () => NOW });
    expect(await agenda.publish()).toBe(true);
    expect(agendaPath(root)).toBe(join(root, "radar", "shared", "agenda.json"));
    expect(held()).toEqual({
      event_id: expect.stringMatching(/^[0-9a-f-]{36}$/), type: "etat/agenda", source: "radar", ts: NOW.toISOString(), schema_version: "1.0.0", ledger_bucket: "perso",
      data: { items: [item("ep4", "2027-01-10")], updatedAt: NOW.toISOString() },
    });
    const first = held().event_id;
    expect(await agenda.publish()).toBe(false);
    expect(held().event_id).toBe(first);
    items = []; // the follow was removed: an empty list replaces the former one
    expect(await agenda.publish()).toBe(true);
    expect(held().data.items).toEqual([]);
    expect(readdirSync(dirname(agendaPath(root)))).toEqual(["agenda.json"]);
    expect(lines).toEqual([]);
  });

  it("keeps the newest list when two changes come at once", async () => {
    const lists = [[item("old", "2027-01-10")], [item("new", "2027-01-11")]];
    const agenda = sharedAgenda({ env: { HUB_DATA: root }, read: async () => {
      const mine = lists.shift()!;
      if (lists.length) await new Promise((r) => setTimeout(r, 30));
      return mine;
    }, log });
    await Promise.all([agenda.publish(), agenda.publish()]);
    expect(held().data.items[0].id).toBe("new");
  });

  it("writes nothing without the folder, without an account, or when its disk is away", async () => {
    const read = async () => [item("ep4", "2027-01-10")];
    expect(await sharedAgenda({ env: {}, read, log }).publish()).toBe(false);
    expect(await sharedAgenda({ env: { HUB_DATA: root }, read: null, log }).publish()).toBe(false);
    expect(readdirSync(root)).toEqual([]);
    expect(lines).toEqual([]);
    const away = join(root, "away");
    const agenda = sharedAgenda({ env: { HUB_DATA: away }, read, log });
    expect(await agenda.publish()).toBe(false);
    expect(existsSync(away)).toBe(false);
    expect(lines).toEqual([expect.stringContaining("is not there")]);
    mkdirSync(away); // the disk is back: the next change writes it
    expect(await agenda.publish()).toBe(true);
  });
});
