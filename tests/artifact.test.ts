import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VERBS } from "../src/node/verbs.ts";

const ROOT = join(import.meta.dirname, "..");
const PAGE = readFileSync(join(ROOT, "artifact", "index.html"), "utf8");

describe("the artifact face (artifact/index.html)", () => {
  it("loads the kit's runtime and its snapshot beside it, and asks for full access only", () => {
    expect(PAGE).toMatch(/<script src="runtime.js"><\/script>/);
    expect(PAGE).toMatch(/<script src="snapshot.js"><\/script>/);
    const manifest = PAGE.match(/<script type="application\/json" id="claude-artifacts-manifest">(.*?)<\/script>/);
    expect(JSON.parse(manifest![1]!)).toEqual({ permissions: ["full-access"] });
    expect(PAGE).toMatch(/<meta name="claude:search" content="[^"]{80,600}">/);
  });

  it("runs Radar's verb script and asks only the verbs it offers", () => {
    const script = PAGE.match(/script:'([^']+)'/)![1]!.replace(/\\\\/g, "/");
    expect(existsSync(join(ROOT, script))).toBe(true);
    const asked = new Set([...PAGE.matchAll(/RT\.(?:call|can|why|live)\('([a-z.]+)'/g)].map((m) => m[1]!));
    expect([...asked].sort()).toEqual(["digest", "feed", "seen"]);
    for (const verb of asked) expect(VERBS).toHaveProperty(verb);
  });

  it("offers « Lire en direct » while the full access waits, which reads with a gesture (an empty snapshot has no « Vu »)", () => {
    expect(PAGE).toMatch(/c\.id==='desktop'&&c\.state==='ask'\)\?'<button class="install" id="live" type="button">Lire en direct<\/button>'/);
    expect(PAGE).toMatch(/if\(t\.id==='live'\)\{t\.disabled=true;await load\(true\);/);
    expect(PAGE).toMatch(/const o=gesture\?\{gesture:true\}:undefined;\s*const \[f,d\]=\[await RT\.call\('feed',\{\},o\),await RT\.call\('digest',\{\},o\)\]/);
  });

  it("keeps the snapshot (the user's data) out of git", () => {
    expect(readFileSync(join(ROOT, ".gitignore"), "utf8")).toMatch(/^artifact\/snapshot\.js$/m);
  });
});
