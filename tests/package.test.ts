import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { packageRef, packages, packagesIn, usedVersion } from "../src/sources/package.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { recipeBody } from "../web/recipes.js";

const FLAW = { url: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc", title: "Invented bypass", severity: "high", vulnerable_versions: "<2.1.0" };

/** The registries, invented: `latest` on npm, one flaw below 2.1.0. */
function registries(latest: () => string, flaws: unknown[] = []) {
  const calls: { url: string; body: unknown }[] = [];
  const fetch = (async (u: string, init: RequestInit = {}) => {
    calls.push({ url: String(u), body: init.body ? JSON.parse(String(init.body)) : null });
    if (String(u).endsWith("/dist-tags")) return Response.json({ latest: latest(), next: "9.0.0-rc.1" });
    if (String(u).endsWith("/bulk")) {
      const [[name, versions]] = Object.entries(JSON.parse(String(init.body)) as Record<string, string[]>) as [[string, string[]]];
      return Response.json(versions[0]!.startsWith("2.0") ? { [name]: [FLAW, { title: "no address" }] } : {});
    }
    if (String(u).includes("api.osv.dev")) return Response.json({ vulns: flaws });
    if (String(u).includes("pypi.org")) return new Response(`<rss version="2.0"><channel><title>x</title>${["4.2.9", "5.10", "6.0rc1", "5.9.1"].map((v) => `<item><title>${v}</title><pubDate>Wed, 02 Dec 2026 12:55:05 GMT</pubDate></item>`).join("")}</channel></rss>`);
    if (String(u).includes("api.github.com")) return String(u).includes("/none/") ? new Response("{}", { status: 404 }) : Response.json({ tag_name: "v3.4.1", html_url: "https://github.com/a/b/releases/tag/v3.4.1", published_at: "2026-12-01T00:00:00Z", body: "Fixes\n\nand more" });
    throw new TypeError("unexpected");
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const read = (fetch: typeof globalThis.fetch, ref: string, settings = {}) => packages.fetch({ ref, settings, cursor: null, fetch, now: new Date("2026-12-26T00:00:00Z") });

describe("a package followed", () => {
  it("is named by its registry or its page", () => {
    expect(["npm:hono", "https://www.npmjs.com/package/@hono/node-server?x=1", "https://pypi.org/project/Django/5.1/", "PyPI:ruamel.yaml", "https://github.com/a/b.git", "github:a/b"].map(packageRef)).toEqual(["npm:hono", "npm:@hono/node-server", "pypi:django", "pypi:ruamel-yaml", "github:a/b", "github:a/b"]);
    for (const bad of ["hono", "npm:", "npm:../x", "npm:a/b/c", "github:a", "https://a.example/x", "pypi:a b"]) expect(() => packageRef(bad)).toThrow(InputError);
    expect([usedVersion("^4.12.1"), usedVersion("~=5.1"), usedVersion("")]).toEqual(["4.12.1", "5.1", ""]);
    expect(() => usedVersion(">=2 <4")).toThrow(InputError);
  });

  it("tells npm's latest version and the flaws of the one used", async () => {
    const { fetch, calls } = registries(() => "3.1.4");
    const r = await read(fetch, "npm:@lib/core", { version: "2.0.3" });
    expect(r.entries).toEqual([
      { externalId: "npm:@lib/core:GHSA-aaaa-bbbb-cccc", kind: "alert", title: "Faille dans @lib/core 2.0.3 : Invented bypass", detail: "Gravité élevée · versions touchées : <2.1.0", url: FLAW.url },
      { externalId: "npm:@lib/core@3.1", kind: "announcement", title: "@lib/core 3.1.4", detail: "Nouvelle version majeure · tu utilises la 2.0.3", url: "https://www.npmjs.com/package/@lib/core" },
    ]);
    expect(calls).toEqual([{ url: "https://registry.npmjs.org/-/package/@lib%2fcore/dist-tags", body: null }, { url: "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", body: { "@lib/core": ["2.0.3"] } }]);
    await read(fetch, "npm:lib");
    expect(calls[3]!.body).toEqual({ lib: ["3.1.4"] });
  });

  it("tells PyPI's highest finished version, and GitHub's latest release", async () => {
    const { fetch } = registries(() => "");
    expect((await read(fetch, "pypi:lib", { version: "5.9.1" })).entries).toEqual([{ externalId: "pypi:lib@5.10", kind: "announcement", title: "lib 5.10", detail: "Nouvelle version · tu utilises la 5.9.1", url: "https://pypi.org/project/lib/5.10/", publishedAt: "2026-12-02T12:55:05.000Z" }]);
    expect((await read(fetch, "github:a/b")).entries).toEqual([expect.objectContaining({ externalId: "github:a/b@3.4", title: "a/b 3.4.1", detail: "Nouvelle version", summary: "Fixes and more" })]);
    await expect(read(fetch, "github:none/b")).rejects.toThrow(/no such package/);
  });

  it("tells the flaws of a PyPI version, many of them together", async () => {
    const flaw = (n: number, severity: string) => ({ id: `GHSA-aaaa-bbbb-000${n}`, summary: `Flaw ${n}`, database_specific: { severity } });
    const few = registries(() => "", [flaw(1, "HIGH"), { id: "PYSEC-2026-1", summary: "the same" }, { ...flaw(2, "LOW"), withdrawn: "2026-01-01" }]);
    expect((await read(few.fetch, "pypi:lib", { version: "5.9.1" })).entries[0]).toEqual({ externalId: "pypi:lib:GHSA-aaaa-bbbb-0001", kind: "alert", title: "Faille dans lib 5.9.1 : Flaw 1", detail: "Gravité élevée", url: "https://github.com/advisories/GHSA-aaaa-bbbb-0001" });
    expect(few.calls.at(-1)!.body).toEqual({ package: { name: "lib", ecosystem: "PyPI" }, version: "5.9.1" });
    const many = async (n: number) => (await read(registries(() => "", Array.from({ length: n }, (_, i) => flaw(i, i === 3 ? "CRITICAL" : "LOW"))).fetch, "pypi:lib")).entries;
    const [four, version] = await many(4);
    expect(four).toMatchObject({ kind: "alert", title: "4 failles connues dans lib 5.10", detail: "1 de gravité critique, 3 de gravité faible", summary: "Flaw 3 · Flaw 0 · Flaw 1 · Flaw 2" });
    expect(version!.kind).toBe("announcement");
    expect((await many(5))[0]!.externalId).not.toBe(four!.externalId);
  });

  it("shows a flaw at once, a version from the second check, and no patch", async () => {
    const db = sqliteDb(memoryDb());
    const store = new Store(db);
    await store.ensureUser(ALICE, "Alice");
    let at = new Date("2026-12-26T00:00:00Z");
    let latest = "2.1.0";
    const sources = new SourceStore(db, () => at);
    const f = await store.createFollow(ALICE, { name: "Mon app", category: "theme", kind: null, progress: null });
    await sources.add(ALICE, f.id, { source: "package", ref: "npm:lib", settings: { version: "2.0.3" } });
    const { fetch } = registries(() => latest);
    const unseen = async () => {
      await runIngest({ sink: sources.sink(), adapters: { package: packages }, fetch, now: () => at });
      at = new Date(at.getTime() + 4 * 3_600_000);
      return (await store.listItems(ALICE)).filter((i) => !i.seen).map((i) => [i.title, i.priority]);
    };
    const flaw = ["Faille dans lib 2.0.3 : Invented bypass", "now"];
    expect(await unseen()).toEqual([flaw]);
    latest = "2.1.7";
    expect(await unseen()).toEqual([flaw]);
    latest = "2.2.0";
    expect(await unseen()).toEqual([["lib 2.2.0", "week"], flaw]);
  });
});

describe("the tools of an app", () => {
  it("are read from a package.json, without what is not npm's", () => {
    const file = JSON.stringify({ dependencies: { hono: "^4.12.1", own: "file:vendor/own", any: "*", "@a/b": "1.0.0" }, devDependencies: { vitest: "5.0.0" } });
    expect(packagesIn(file)).toEqual([{ ref: "npm:hono", settings: { version: "4.12.1" } }, { ref: "npm:any", settings: {} }, { ref: "npm:@a/b", settings: { version: "1.0.0" } }]);
  });

  it("are read from a requirements.txt or a list", () => {
    expect(packagesIn("# web\nDjango==5.1.2  # pinned\nrequests[socks]>=2.31\n-r other.txt\n\nnpm:@a/b@1.2.0\ngithub:a/b\nhttps://pypi.org/project/rich/")).toEqual([
      { ref: "pypi:django", settings: { version: "5.1.2" } },
      { ref: "pypi:requests", settings: {} },
      { ref: "npm:@a/b", settings: { version: "1.2.0" } },
      { ref: "github:a/b", settings: {} },
      { ref: "pypi:rich", settings: {} },
    ]);
    for (const bad of ["", "{", "{}", "hono", Array.from({ length: 41 }, (_, i) => `npm:p${i}`).join("\n")]) expect(() => packagesIn(bad)).toThrow(InputError);
  });

  it("make one follow of a recipe", () => {
    expect(planRecipe({ recipe: "outils", name: "Mon app", list: "npm:hono@4.12.1" })).toEqual([{ name: "Mon app", relevance: null, report: null, sources: [{ source: "package", ref: "npm:hono", settings: { version: "4.12.1" } }] }]);
    expect(() => planRecipe({ recipe: "outils", name: "Mon app" })).toThrow(InputError);
    expect(recipeBody("outils", { name: " Mon app ", list: "npm:hono" })).toEqual({ recipe: "outils", name: "Mon app", list: "npm:hono" });
  });
});
