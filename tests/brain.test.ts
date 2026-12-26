import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import { decisionsIn, inForce, rereader } from "../src/core/brain.ts";
import { brainFrom } from "../src/node/brain.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { touchLine } from "../web/actions.js";

const LOG = `# Decisions

## 2027-01-05 — The roof is made of slate

**Decision.** Slate, by an invented roofer. The zinc waits.

## Format

Not a decision.

## ADR-002: Zinc for the gutters (2027-01-06)

Zinc lasts.

## 2027-01-07 — A garden

No word of it.
`;
const dir = mkdtempSync(join(tmpdir(), "radar-brain-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the user's brain", () => {
  it("has its decisions read from their headings, those taken back left out", () => {
    const all = decisionsIn(LOG.replace(/\n/g, "\r\n"));
    expect(all.map((d) => [d.date, d.title])).toEqual([["2027-01-05", "The roof is made of slate"], ["2027-01-06", "Zinc for the gutters"], ["2027-01-07", "A garden"]]);
    const back = decisionsIn("## 2027-02-01 — REVERSAL: Zinc for the gutters\n\nCopper.\n");
    expect(inForce([...all, ...back]).map((d) => d.title)).toEqual(["The roof is made of slate", "A garden", "REVERSAL: Zinc for the gutters"]);
    // decided again later under the same title
    expect(inForce([...back, ...decisionsIn("## 2027-03-01 — Zinc for the gutters\n")])).toHaveLength(2);
  });

  it("gives the decisions that hold the word, the titles first, with the passage", () => {
    const reread = rereader([{ id: "house", title: "House", decisions: decisionsIn(LOG) }]);
    expect(reread("House", ["zinc"])).toEqual([
      { project: "house", word: "zinc", date: "2027-01-06", title: "Zinc for the gutters", line: "" },
      { project: "house", word: "zinc", date: "2027-01-05", title: "The roof is made of slate", line: "The zinc waits." },
    ]);
    expect(reread("house", ["copper"])).toEqual([]);
    expect(reread("other", ["zinc"])).toEqual([]);
    const long = rereader([{ id: "h", title: "h", decisions: [{ date: "2027-01-01", title: "t", body: `${"a ".repeat(300)}zinc ${"b ".repeat(300)}` }] }])("h", ["zinc"])[0]!.line;
    expect(long).toContain("zinc");
    expect(long.length).toBeLessThan(230);
  });

  it("is read from its folder: the registry, the logs, their folders, and what changed since", () => {
    mkdirSync(join(dir, "notes", "house"), { recursive: true });
    writeFileSync(join(dir, "notes", "house.md"), LOG);
    writeFileSync(join(dir, "notes", "house", "one.md"), "---\nkind: adr\n---\n\n## 2027-02-02 — A window\n\nOak.\n");
    writeFileSync(join(dir, "projects.yaml"), "# invented\nhouse: {title: My house, root: ., decisions: notes/house.md}\nelsewhere: {title: Read only}\naway: {title: Away, root: ../nowhere-radar}\nodd: 3\n");
    const read = brainFrom(dir)!;
    expect(read().map((p) => [p.id, p.title, p.decisions.length])).toEqual([["house", "My house", 4], ["elsewhere", "Read only", 0], ["away", "Away", 0]]);
    appendFileSync(join(dir, "notes", "house.md"), "\n## 2027-02-03 — A door\n");
    expect(read()[0]!.decisions).toHaveLength(5);
    writeFileSync(join(dir, "projects.yaml"), "a: [");
    expect(read()).toEqual([]);
    expect(brainFrom(" ")).toBeNull();
    expect(brainFrom(join(dir, "missing"))!()).toEqual([]);
  });

  it("is shown with the articles of its own account only", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    const brain = (u: string) => (u === ALICE ? [{ id: "house", title: "House", decisions: decisionsIn(LOG) }] : []);
    for (const [userId, count] of [[ALICE, 2], [BOB, 0]] as const) {
      await store.ensureUser(userId, userId);
      const app = createRadar({ db, auth: { mode: "local", userId }, brain });
      const json = async (path: string, body?: unknown) => (await app.request(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})).json() as Promise<Record<string, never>>;
      const follow = await store.createFollow(userId, { name: "Theme", category: "theme", kind: null, progress: null });
      const add = (title: string) => store.addItem(userId, { followId: follow.id, source: "rss", externalId: title, title, url: null, priority: "week" });
      const item = (await add("Le zinc plus cher"))!;
      await add("Autre chose");
      await json("/api/projects", { name: "House", words: ["zinc"] });
      const r = (await json("/api/projects")) as unknown as { touches: object; decisions: Record<string, unknown[]> };
      expect(Object.keys(r.touches)).toEqual([item.id]);
      expect(r.decisions[item.id]?.length ?? 0).toBe(count);
      expect(await json("/api/brain")).toEqual(count ? [{ id: "house", title: "House", decisions: 3 }] : []);
      expect(JSON.stringify([await json("/api/account/export"), await json("/api/actions")])).not.toContain("gutters");
    }
  });

  it("is said by the page, escaped", () => {
    const links = { projects: [{ id: "p", name: "House" }], touches: { i: ["p"] }, decisions: { i: [{ project: "house", word: "zinc", date: "2027-01-06", title: "<i>", line: "a & b" }] } };
    const html = touchLine({ id: "i" }, links);
    expect(html).toContain("Une décision à relire");
    expect(html).toContain("&lt;i&gt;<small>06/01/2027 · parle aussi de « zinc »</small><small>a &amp; b</small>");
  });
});
