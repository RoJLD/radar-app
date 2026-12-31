#!/usr/bin/env node
// Gives an app colours of its own: a ground, panels, lines, a top bar and an accent of one family, by day and by night, each
// text readable on what is under it. It writes web/look.css, the palette's name in web/look.json, and the colour of the
// browser's bar in the pages and the manifest, which the icons are drawn from. No dependency.
//
//   pnpm look                                                # what the app wears now; writes nothing
//   pnpm look --colour "#b4532a"                             # its colours, from one that comes from its subject
//   node vendor/hub-web-kit/src/look/look.mjs [folder] --auto # a new app's, from its id: only while it wears the kit's own
//
// A look.css written by hand is never replaced without --replace. The colours of --auto are a start, not a choice:
// « pnpm texts --all » says so until someone gives one (src/slop/slop.mjs, `couleur-tiree`).
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The kit's own accent, by day then by night (ui/tokens.css): what every app wears that chose nothing. */
export const KIT_ACCENT = ["#1b64be", "#6aabf1"];
/** The line look.css keeps when the colours were drawn from the id, and the one when they come from a colour given. */
export const DRAWN = "look: drawn from the app's id";
const GIVEN = "look: from the colour";

// Hues of OKLCH an id may draw: not the kit's blue (255), nor the indigo to pink that generated pages all wear (270 to 345).
const HUES = [15, 30, 45, 62, 80, 105, 130, 150, 170, 190, 212, 355];

export class LookRefused extends Error {}

// ---------------------------------------------------------------- colours

/** @typedef {[number, number, number]} Three */
/** @param {number} v */
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** @param {number} v */
const fromLinear = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** @param {string} hex @returns {Three} */
const linearOf = (hex) => [toLinear(parseInt(hex.slice(1, 3), 16) / 255), toLinear(parseInt(hex.slice(3, 5), 16) / 255), toLinear(parseInt(hex.slice(5, 7), 16) / 255)];

/** The contrast of two #rrggbb colours, as WCAG 2 counts it: 1 to 21. @param {string} a @param {string} b */
export function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => { const [r, g, bl] = linearOf(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; });
  return (Math.max(x ?? 0, y ?? 0) + 0.05) / (Math.min(x ?? 0, y ?? 0) + 0.05);
}

/** A #rrggbb colour in OKLCH: lightness 0 to 1, chroma, hue in degrees (Ottosson, 2020). @param {string} hex @returns {Three} */
export function oklch(hex) {
  const [r, g, b] = linearOf(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

/** An OKLCH colour as #rrggbb; one a screen cannot show loses chroma, never its lightness nor its hue. @param {number} L @param {number} C @param {number} h */
export function hexOf(L, C, h) {
  for (let c = C; ; c = Math.max(0, c - 0.004)) {
    const A = c * Math.cos((h * Math.PI) / 180), B = c * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c === 0 || rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return `#${rgb.map((v) => Math.round(255 * fromLinear(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, "0")).join("")}`;
    }
  }
}

/** The colour at this chroma and hue, from a lightness moved step by step until it can be read on each of these. @param {number} L @param {number} C @param {number} h @param {number} step @param {number} least @param {string[]} on */
function readable(L, C, h, step, least, on) {
  let hex = hexOf(L, C, h);
  for (let l = L; l > 0 && l < 1 && on.some((under) => contrast(hex, under) < least); l += step) hex = hexOf(l, C, h);
  return hex;
}

/**
 * The look of one colour: each name of the kit's tokens it sets, by day then by night. The colour given is the accent by day,
 * darkened when it could not be read. Texts keep 4.5 to 1 or more on what is under them, the edge of a field 3 to 1.
 * @param {string} colour #rrggbb @returns {Record<string, [string, string]>}
 */
export function lookOf(colour) {
  if (!/^#[0-9a-f]{6}$/i.test(colour)) throw new LookRefused(`« ${colour} » n'est pas une couleur de la forme #b4532a`);
  const [L, given, h] = oklch(colour);
  if (given < 0.03) throw new LookRefused(`${colour} est un gris : donne une couleur qui vient du sujet de l'app`);
  const C = Math.min(given, 0.19), tint = Math.min(1, C / 0.1);
  /** @param {number} l @param {number} c */
  const at = (l, c) => hexOf(l, c * tint, h);
  // A margin over the thresholds: a rounded colour, or a hover that mixes one, stays above them.
  const TEXT = 4.8, EDGE = 3.2;
  const day = { bg: at(0.968, 0.014), panel: at(0.992, 0.005) }, night = { bg: at(0.19, 0.026), panel: at(0.238, 0.032) };
  const under = [day.bg, day.panel], over = [night.bg, night.panel];
  const reads = [...under, "#ffffff"].every((on) => contrast(colour, on) >= 4.5);
  const accent = reads ? colour.toLowerCase() : readable(Math.min(L, 0.56), C, h, -0.005, 4.6, [...under, "#ffffff"]);
  const lit = readable(0.79, Math.min(C, 0.125), h, 0.005, 6, over);
  const onLit = hexOf(0.19, 0.026 * tint, h), onBar = at(0.975, 0.012);
  const bar = readable(0.42, Math.min(C, 0.11), h, -0.005, 7, [onBar]), barNight = hexOf(0.31, Math.min(C, 0.07), h);
  return {
    "--ui-bg": [day.bg, night.bg],
    "--ui-panel": [day.panel, night.panel],
    "--ui-ink": [at(0.24, 0.03), at(0.945, 0.012)],
    "--ui-mute": [readable(0.5, 0.032 * tint, h, -0.005, TEXT, under), readable(0.73, 0.03 * tint, h, 0.005, TEXT, over)],
    "--ui-line": [at(0.9, 0.022), at(0.345, 0.036)],
    "--ui-rule": [readable(0.63, 0.04 * tint, h, -0.005, EDGE, under), readable(0.55, 0.04 * tint, h, 0.005, EDGE, over)],
    "--ui-accent": [accent, lit],
    "--ui-on-accent": ["#ffffff", onLit],
    "--ui-bar": [bar, barNight],
    "--ui-bar-deep": [hexOf(oklch(bar)[0] - 0.07, Math.min(C, 0.1), h), hexOf(0.25, Math.min(C, 0.06), h)],
    "--ui-on-bar": [onBar, onBar],
  };
}

/** A colour for an app nobody chose one for: the same id gives the same one. @param {string} id */
export function drawnFrom(id) {
  let n = 2166136261; // FNV-1a: enough to spread names over a dozen hues
  for (const c of id) n = Math.imul(n ^ (c.codePointAt(0) ?? 0), 16777619) >>> 0;
  return hexOf(0.52, 0.13, HUES[(n >>> 8) % HUES.length] ?? 30);
}

// ---------------------------------------------------------------- an app's files

/** @param {string} css */
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** The values a stylesheet gives to one name. @param {string} css @param {string} name */
const valuesOf = (css, name) => [...bare(css).matchAll(new RegExp(`(?<![\\w-])${name}\\s*:\\s*([^;}]+)`, "g"))].map((m) => (m[1] ?? "").trim());
/** @param {string} value */
const isKits = (value) => { const all = value.toLowerCase().match(/#[0-9a-f]{3,8}\b/g) ?? []; return all.length > 0 && all.every((hex) => KIT_ACCENT.includes(hex)); };

/**
 * What an app's own styles say of its look. `own`: an accent that is not the kit's; `ground`: a page, a panel or a top bar
 * of its own, not the kit's greys; `drawn`: colours still those its id gave.
 * @param {string} css
 */
export const wears = (css) => ({
  own: valuesOf(css, "--ui-accent").some((v) => !isKits(v)),
  ground: ["--ui-bg", "--ui-panel", "--ui-bar"].some((name) => valuesOf(css, name).length > 0),
  drawn: css.includes(DRAWN),
});

/** @param {string} name @param {string} colour @param {boolean} drawn */
const styleOf = (name, colour, drawn) => `/* ${name}'s look: its colours, written here and nowhere else. Loaded after the kit's ui/*.css, under the kit's own names
   (/ui/tokens.css lists them), each by day then by night.
   ${drawn ? `${DRAWN} (${colour}). Give it one from its subject: pnpm look --colour "#rrggbb"` : `${GIVEN} ${colour}. To change it: pnpm look --colour "#rrggbb"`}
   Edited by hand, take the « look: » line out: pnpm look then leaves this file alone.
   To add a palette: a rule here, [data-palette="<id>"], with every name of the first, and its line in look.json. */
:root, [data-palette="base"] {
${Object.entries(lookOf(colour)).map(([token, [day, night]]) => `  ${token}: light-dark(${day}, ${night});`).join("\n")}
}
`;

/**
 * Writes an app's look. `auto`: from its id, and only while it wears the kit's own colours. Answers the colour and the files
 * written, none when `auto` found a look there.
 * @param {string} root @param {{ colour?: string, auto?: boolean, replace?: boolean }} [how]
 */
export function dress(root, { colour, auto = false, replace = false } = {}) {
  const web = join(root, "web"), sheet = join(web, "look.css"), list = join(web, "look.json");
  if (!existsSync(sheet) || !existsSync(list)) throw new LookRefused(`${web} n'a pas look.css et look.json : ce n'est pas une app du kit avec une page`);
  const css = readFileSync(sheet, "utf8"), look = JSON.parse(readFileSync(list, "utf8"));
  const now = wears(css);
  if (auto && (now.own || now.ground)) return { colour: null, written: [] };
  const made = css.includes(DRAWN) || css.includes(GIVEN);
  if ((now.own || now.ground) && !made && !replace) throw new LookRefused("web/look.css a été écrit à la main : --replace le remplace, sinon change ses couleurs dedans");
  if ((look.palettes ?? []).length > 1 && !replace) throw new LookRefused("web/look.json a plusieurs palettes : --replace n'en garderait qu'une, sinon change leurs couleurs dans web/look.css");
  const chosen = (auto || !colour ? drawnFrom(String(look.id)) : colour).toLowerCase();
  const text = styleOf(String(look.name || look.id), chosen, auto || !colour);
  const bar = lookOf(chosen)["--ui-bar"]?.[0] ?? chosen;
  /** @type {[string, string][]} */
  const files = [[sheet, text], [list, `${JSON.stringify({ ...look, palettes: [{ id: "base", name: "Base" }] }, null, 2)}\n`]];
  /** @param {string} name @param {RegExp} where */
  const recolour = (name, where) => {
    const path = join(web, name);
    if (existsSync(path)) files.push([path, readFileSync(path, "utf8").replace(where, (_, before, after) => `${before}${bar}${after}`)]);
  };
  for (const page of ["index.html", "offline.html"]) recolour(page, /(<meta name="theme-color" content=")[^"]*(")/);
  recolour("manifest.webmanifest", /("theme_color"\s*:\s*")[^"]*(")/);
  for (const [path, body] of files) writeFileSync(path, body);
  return { colour: chosen, written: files.map(([path]) => path) };
}

/** The command: its exit code. @param {string[]} args @param {(line: string) => void} [say] */
export function main(args, say = console.log) {
  try {
    let folder = ".", colour = "", auto = false, replace = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i] ?? "";
      if (a === "--colour" || a === "--color") { colour = args[++i] ?? ""; if (!colour) throw new LookRefused('--colour attend une couleur : --colour "#b4532a"'); }
      else if (a === "--auto") auto = true;
      else if (a === "--replace") replace = true;
      else if (a.startsWith("--")) throw new LookRefused(`${a} n'est pas connu : --colour "#b4532a", --auto ou --replace`);
      else folder = a;
    }
    if (auto && colour) throw new LookRefused("--auto ou --colour, pas les deux");
    const root = resolve(folder);
    if (!auto && !colour) {
      const sheet = join(root, "web", "look.css"), now = wears(existsSync(sheet) ? readFileSync(sheet, "utf8") : "");
      say(!now.own ? "L'app porte le bleu et le gris du kit." : now.drawn ? "Les couleurs viennent du nom de l'app : personne ne les a choisies." : "L'app a ses couleurs.");
      if (!now.own || now.drawn) say('Donne-lui une couleur de son sujet : pnpm look --colour "#b4532a"');
      return 0;
    }
    const { written, colour: chosen } = dress(root, { colour, auto, replace });
    if (!written.length) { say("L'app a déjà ses couleurs : rien n'est écrit."); return 0; }
    say(`${chosen} : les couleurs sont écrites dans web/look.css.`);
    if (!auto) say("Ensuite : pnpm icons redessine les icônes de cette couleur, et monte VERSION dans web/sw.js.");
    return 0;
  } catch (e) {
    if (!(e instanceof LookRefused)) throw e;
    say(e.message);
    return 2;
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
