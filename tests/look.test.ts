// The app's look (wi-brain-app-looks): its colours written once in web/look.css under the hub kit's names, the list of
// its palettes beside, and every file of it kept by the service worker, so the page has its colours offline too.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..", "web");
const read = (name: string) => readFileSync(join(WEB, name), "utf8");
const css = read("look.css");
const page = read("index.html");
const list = JSON.parse(read("look.json")) as { kind: string; id: string; palettes: { id: string }[] };

describe("the look", () => {
  it("lists the palettes look.css writes, and no other", () => {
    expect(list.kind).toBe("hubui.look/v1");
    expect([...css.matchAll(/\[data-palette="([^"]+)"\]/g)].map((m) => m[1])).toEqual(list.palettes.map((p) => p.id));
  });

  it("is on the page before the first paint: the script, then the colours", () => {
    expect(page).toContain(`<script src="/ui/look.js" data-look="${list.id}"></script>`);
    expect(page.indexOf("/ui/look.js")).toBeLessThan(page.indexOf('href="/look.css"'));
    expect(existsSync(join(import.meta.dirname, "../web/ui/look.js"))).toBe(true);
  });

  it("gives every name of the look the page reads", () => {
    const own = read("styles.css");
    const names = ["bg", "panel", "ink", "mute", "line", "accent", "bar", "bar-deep", "on-bar", "primary", "on-primary", "font-title"];
    const given = new Set([...css.matchAll(/--ui-([a-z-]+):/g)].map((m) => m[1]));
    for (const name of names.filter((n) => own.includes(`var(--ui-${n})`))) expect(given, name).toContain(name);
    expect(own).toContain("var(--ui-bar)");
  });

  it("is kept offline, its fonts with it, and the installed app wears the bar's colour", () => {
    const worker = read("sw.js");
    const fonts = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1] ?? "");
    expect(fonts.length).toBeGreaterThan(0);
    for (const file of ["/ui/look.js", "/look.css", "/look.json", ...fonts]) expect(worker, file).toMatch(new RegExp(`["']${file}["']`));
    for (const font of fonts) expect(existsSync(join(WEB, font)), font).toBe(true);
    const manifest = JSON.parse(read("manifest.webmanifest")) as { theme_color: string };
    expect(css).toMatch(new RegExp(`--ui-bar: (light-dark\\()?${manifest.theme_color}`));
  });
});
