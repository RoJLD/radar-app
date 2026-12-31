#!/usr/bin/env node
// Finds, in an app's pages and messages, what reads as machine-made and unread: a variable's name, « 3 tâche(s) », « tu »
// then « vous ». docs/textes-et-ecrans.md of the kit's repository says why, with a before and an after for each rule. No
// dependency; it reads files and changes none.
//
//   pnpm texts                                               # the script of an app made from the web template
//   node vendor/hub-web-kit/src/slop/slop.mjs [folder] [--all] [--json]
//
// The folder is the app's (the current one by default).
//
// Two lists. « À corriger »: rules that are rarely wrong; one finding makes the command fail (exit code 1; 2 when it could
// not read), so a CI can run it. « À relire » (shown with --all): signs that are often right as they are; they never fail.
// An exception goes in the app's slop.json, with its reason: { "allowed": { "a piece of the text": "why it stays" } }
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { wears } from "../look/look.mjs";

/** @typedef {{ at: number, text: string }} Text */
/** @typedef {{ rule: string, sure: boolean, line: number, text: string, says: string }} Finding */

// ---------------------------------------------------------------- the texts of a source

const ATTRS = /\b(?:title|alt|placeholder|aria-label|aria-description|content|label)\s*=\s*("([^"]*)"|'([^']*)')/gi;
/** @param {string} s */
const decode = (s) => s.replace(/&nbsp;/g, " ").replace(/&mdash;/g, "—").replace(/&ndash;/g, "–").replace(/&hellip;/g, "…")
  .replace(/&rsquo;/g, "’").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(?:39|x27);/gi, "'").replace(/&amp;/g, "&");
/** @param {string} s */
const blank = (s) => s.replace(/[^\n]/g, " ");
const INLINE = /^<\/?(?:a|abbr|b|bdi|bdo|cite|code|em|i|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)\b/i;

/**
 * The texts of a piece of HTML, each with its offset. An inline tag leaves the sentence whole; a block tag ends it.
 * @param {string} src
 */
export function fromHtml(src) {
  /** @type {Text[]} */
  const out = [];
  const clean = src.replace(/<!--[\s\S]*?-->/g, blank).replace(/<(script|style|pre)\b[\s\S]*?<\/\1\s*>/gi, blank)
    // What the page shows to its developer alone (the kit's data-dev-only).
    .replace(/<([a-z]\w*)\b[^>]*\bdata-dev-only\b[^>]*>[\s\S]*?<\/\1\s*>/gi, blank);
  for (const tag of clean.matchAll(/<[a-zA-Z][^>]*>/g)) {
    // Of the <meta> tags, only a description is read by people.
    if (/^<meta/i.test(tag[0]) && !/description|title/i.test(tag[0])) continue;
    for (const a of tag[0].matchAll(ATTRS)) out.push({ at: tag.index + a.index, text: decode(a[2] ?? a[3] ?? "") });
  }
  const flat = clean.replace(/<[/!a-zA-Z][^>]*>/g, (t) => (INLINE.test(t) ? "\u0001" : "\u0002").padEnd(t.length, "\u0001"));
  for (const m of flat.matchAll(/[^\u0002]+/g)) {
    const text = decode(m[0].replace(/\u0001/g, "")).replace(/\s+/g, " ").trim();
    if (text) out.push({ at: m.index + m[0].search(/[^\s\u0001]/), text });
  }
  return out;
}

// A slash after one of these opens a regex; after a `)` or a `]` it divides.
const REGEX_AFTER = /(?:^|[=(,:;!&|?{}[+\-*%~^<>]|\b(?:return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield))\s*$/;
/** @type {Record<string, string>} */
const ESC = { n: "\n", t: "\t", r: "", b: "", f: "", v: "", 0: "" };

/**
 * The string literals of a JS or TS source. In a template, a ${value} reads as the neutral mark \uFFFC.
 * @param {string} src
 */
export function strings(src) {
  /** @type {Text[]} */
  const out = [];
  let i = 0, code = "";
  const escape = () => {
    const c = src[++i];
    if (c === "u") {
      const m = /^u(?:\{([0-9a-f]+)\}|([0-9a-f]{4}))/i.exec(src.slice(i, i + 12));
      if (m) {
        i += m[0].length;
        const point = parseInt(m[1] ?? m[2] ?? "", 16);
        return point <= 0x10ffff ? String.fromCodePoint(point) : "";
      }
    }
    if (c === "x") { const h = src.slice(i + 1, i + 3); i += 3; return String.fromCharCode(parseInt(h, 16) || 32); }
    i++;
    return c === undefined || c === "\n" ? "" : ESC[c] ?? c;
  };
  /** @param {string} q */
  const quoted = (q) => {
    const at = i++;
    let text = "";
    while (i < src.length && src[i] !== q && src[i] !== "\n") text += src[i] === "\\" ? escape() : src[i++];
    i++;
    out.push({ at, text });
  };
  const template = () => {
    const at = i++;
    let text = "";
    const slot = out.push({ at, text: "" }) - 1; // before those of its values
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "$" && src[i + 1] === "{") { i += 2; run("}"); i++; text += "\uFFFC"; }
      else text += src[i] === "\\" ? escape() : src[i++];
    }
    i++;
    out[slot] = { at, text };
  };
  /** @param {string} [end] */
  function run(end) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i], two = src.slice(i, i + 2);
      if (end && c === end && depth === 0) return;
      if (two === "//") { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
      if (two === "/*") { const n = src.indexOf("*/", i + 2); i = n < 0 ? src.length : n + 2; continue; }
      if (c === '"' || c === "'") { quoted(c); code = "s"; continue; }
      if (c === "`") { template(); code = "s"; continue; }
      if (c === "/" && REGEX_AFTER.test(code)) {
        const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/.exec(src.slice(i, i + 2000));
        if (m) { i += m[0].length; code = "s"; continue; }
      }
      if (c === "{") depth++;
      if (c === "}") depth--;
      code = (code + c).slice(-24);
      i++;
    }
  }
  run();
  return out;
}

// What the console says is for whoever runs the app.
const CONSOLE = /\bconsole\.\w+\([^;\n]*$/;

/**
 * The texts of a file, one by one. HTML written inside a JS string is read as HTML, and a page's own scripts as scripts.
 * @param {string} file @param {string} src @returns {Text[]}
 */
export function texts(file, src) {
  if (/\.html?$/.test(file)) {
    const inside = [...src.matchAll(/(<script\b([^>]*)>)([\s\S]*?)<\/script\s*>/gi)]
      .filter(([, , attributes = ""]) => !/\btype\s*=\s*(?!["']?(?:module|text\/javascript))/i.test(attributes))
      .flatMap((m) => texts("page.js", m[3] ?? "").map((t) => ({ at: m.index + (m[1] ?? "").length + t.at, text: t.text })));
    return [...fromHtml(src), ...inside];
  }
  return strings(src).filter((s) => !CONSOLE.test(src.slice(Math.max(0, s.at - 200), s.at))).flatMap((s) => (/<[a-z/][^>]*>/i.test(s.text)
    ? fromHtml(s.text).map((t) => ({ at: s.at, text: t.text }))
    : [{ at: s.at, text: s.text.replace(/\s+/g, " ").trim() }]));
}

// ---------------------------------------------------------------- the rules

const FRENCH = /[éèêàçùîôœ]|\b(?:le|la|les|un|une|des|du|de|et|est|pas|tu|ton|ta|tes|vous|votre|vos|pour|dans|sur|ce|cette|aucune?)\b/i;
const NOT_PROSE = /\b(?:CREATE (?:TABLE|INDEX)|ALTER TABLE|SELECT\b.*\bFROM|INSERT INTO|UPDATE\b.*\bSET)\b|#(?:ifndef|define|include)\b/;
// A table of words (for a search, a sort) is no sentence: many words, and not one mark between them.
/** @param {string} t */
const isProse = (t) => !NOT_PROSE.test(t) && !(t.length > 120 && !/[.,;:!?]/.test(t));
// « rendez-vous » is a noun, and « entre vous » or « vous ferez » speak to several people: only these say « vous » to one,
// and an order that opens a sentence (« Ouvrez l'app »).
const NAMES = "Alvarez|Cortez|Fernandez|Gimenez|Gomez|Gonzalez|Hernandez|Jimenez|Lopez|Martinez|Perez|Ramirez|Rodriguez|Sanchez|Suarez|Vasquez";
const VOUS = new RegExp(String.raw`(?<!\p{L})(?:[Vv]otre|[Vv]os|[Vv]euillez|[Vv]ous (?:êtes|avez|pouvez|devez|allez))(?!\p{L})|(?:^|[.!?:] )(?!(?:Chez|Assez|Rez|Rendez-vous|${NAMES})(?!\p{L}))\p{Lu}\p{Ll}+ez(?!\p{L})`, "u");
// « un ton » is a shade.
const TU = /(?<!\p{L})(?:tu|(?<!(?:un|le|du|ce|au|de) )ton|ta|tes|toi)(?!\p{L})/iu;
const HOLLOW = new RegExp([
  "n'hésite[sz]? pas", "en quelques clics", "en un (?:seul )?clic", "en toute simplicité", "sans (?:aucun )?effort", "tout-en-un",
  "(?:boostez?|libére[rz]?|révolutionne[rz]?|sublime[rz]?|dynamise[rz]?) (?:votre|ton|ta|vos|tes|le|la|les)",
  "plein potentiel", "passe[rz]? au niveau supérieur", "expérience (?:fluide|unique|inégalée|immersive)", "nouvelle génération",
  "il est important de (?:noter|souligner)", "il convient de noter", "joue un rôle (?:clé|crucial|essentiel|central)",
  "que (?:vous soyez|tu sois) .{3,60} ou ", "bienvenue dans (?:votre|ton)", "plonge[rz]? (?:dans|au cœur)", "à portée de main(?! d)",
  "seamless(?:ly)?", "supercharge", "unleash", "elevate your", "effortless(?:ly)?", "feel free to", "game.chang(?:er|ing)", "cutting.edge",
].map((s) => `(?<!\\p{L})(?:${s})`).join("|"), "iu");

/** @typedef {{ id: string, sure: boolean, server?: boolean, says: string, test: (t: string) => boolean }} TextRule */
/** @typedef {{ id: string, sure: boolean, says: string, find: RegExp, only?: (css: string) => boolean }} StyleRule */
// Each rule: sure (true: « à corriger »), server (true: for the server's messages too), what it says, and a test of one text.
/** @type {TextRule[]} */
export const TEXT_RULES = [
  { id: "pluriel", sure: true, server: true, says: "Accorde avec le nombre (hubui.count), sans « (s) ».",
    // « 3 produit(s) », a count and its noun alone, has no word that says it is French.
    test: (t) => (FRENCH.test(t) && /\p{L}{3}\((?:s|x|e|es|nt)\)/u.test(t)) || /^[^\p{L}]*[\uFFFC\d] \p{L}{3,}\((?:s|x)\)[^\p{L}]*$/u.test(t) },
  { id: "technique", sure: true, server: true, says: "Nom de variable, commande ou README montré à l'écran : dis quoi faire, ou qui peut le faire.",
    test: (t) => FRENCH.test(t) && / /.test(t) && (/\b[A-Z][A-Z0-9]+_[A-Z0-9_]{2,}\b/.test(t) || /\bREADME\b|\b(?:npm|pnpm) (?:run|install|start)\b|(?:^|\s)\/api\//.test(t)) },
  { id: "erreur-vague", sure: true, server: true, says: "Dis ce qui n'a pas marché et ce qu'on peut faire.",
    test: (t) => /une erreur (?:inattendue |inconnue )?(?:est survenue|s'est produite)|quelque chose s'est mal passé|something went wrong/i.test(t) },
  { id: "formule", sure: true, says: "Formule creuse : dis ce que l'app fait.", test: (t) => HOLLOW.test(t) },
  { id: "enthousiasme", sure: true, says: "Dis le résultat, sans féliciter.",
    test: (t) => /^(?:super|parfait|génial|félicitations|bravo|et voilà|c'est parti|awesome|great)(?: ?!|, .{0,60}!)/iu.test(t) },
  { id: "emoji", sure: true, says: "Un emoji ne remplace ni un mot ni une icône.", test: (t) => /[\u{1F300}-\u{1FAFF}\u2705\u2728\u274C]/u.test(t) },
  { id: "tiret", sure: true, says: "Tiret long au milieu d'une phrase : une virgule, un deux-points ou un point.",
    // A short « Page — App » is a title's separator, « 2019 — 2021 » a range, « — » alone an empty cell.
    test: (t) => FRENCH.test(t) && t.split(" ").length >= 8 && /[^\s\d]\s*—\s*[^\s\d]/.test(t.replace(/\uFFFC/g, "0")) },
  { id: "pas-seulement", sure: false, says: "« Pas seulement X, mais Y » : garde Y.",
    test: (t) => /\bpas (?:juste|seulement|simplement|qu['e]).{2,80}(?:, c'est|, mais| : c'est)/i.test(t) },
  { id: "contraste", sure: false, says: "« X, pas Y » : utile si on risque vraiment de confondre, sinon garde X.",
    test: (t) => FRENCH.test(t) && /, (?:et )?(?:pas|non) (?:une?|de|des|à|le|la|les|du|ton|ta) /i.test(t) },
  { id: "long", sure: false, says: "Plus de 240 signes d'un bloc : garde ce qui sert à cet endroit.", test: (t) => FRENCH.test(t) && / /.test(t) && t.length > 240 },
  { id: "phrase", sure: false, says: "Phrase de plus de 35 mots : coupe-la.",
    test: (t) => FRENCH.test(t) && t.split(/(?<=[.!?…])\s+/).some((s) => (s.match(/[\p{L}\d]+(?:['-]\p{L}+)*/gu) ?? []).length > 35) },
];

/** A colour's hue between indigo and violet, the default of generated pages. @param {string} css */
function violet(css) {
  const named = /\b(?:indigo|violet|purple|blueviolet|rebeccapurple)\b/i.test(css);
  return named || [...css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)].some(([, h = ""]) => {
    const [r = 0, g = 0, b = 0] = (h.length === 3 ? [...h].map((c) => c + c) : h.match(/../g) ?? []).map((x) => parseInt(x, 16));
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (max !== b || d < 60 || r === g) return false; // as much red as green: a plain blue
    const hue = 240 + (60 * (r - g)) / d;
    return hue >= 235 && hue <= 290;
  });
}

/** @type {StyleRule[]} */
export const STYLE_RULES = [
  { id: "titre-degrade", sure: true, says: "Texte en dégradé : une couleur du kit.", find: /background-clip:\s*text/gi },
  { id: "degrade-violet", sure: true, says: "Dégradé indigo ou violet : une couleur du kit.", find: /(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\)/gi, only: violet },
  { id: "verre", sure: false, says: "Flou derrière un panneau : utile sur une image, sinon un fond plein.", find: /(?<![\w-])backdrop-filter:\s*(?!none)/gi },
  { id: "surtitre", sure: false, says: "Petites capitales espacées : garde-les si elles classent, enlève-les si elles décorent.",
    find: /\{[^{}]*text-transform:\s*uppercase[^{}]*\}/gi, only: (s) => /letter-spacing/i.test(s) },
];

// ---------------------------------------------------------------- one file, then an app

/** @param {string} s */
const straight = (s) => s.replace(/[’ʼ]/g, "'").replace(/[\u00a0\u202f]/g, " ");

/**
 * What the rules find in one file.
 * @param {string} file its name, for its kind @param {string} src @param {boolean} [server] a server's file: its rules alone
 */
export function check(file, src, server = false) {
  /** @type {Finding[]} */
  const out = [];
  /** @param {TextRule | StyleRule} r @param {number} at @param {string} text */
  const add = (r, at, text) => out.push({ rule: r.id, sure: r.sure, line: src.slice(0, at).split("\n").length, text: text.replace(/\uFFFC/g, "…"), says: r.says });
  if (/\.(?:html?|js|mjs|ts)$/.test(file)) {
    for (const { at, text } of texts(file, src)) {
      if (!text || !isProse(text)) continue;
      const t = straight(text);
      for (const r of TEXT_RULES) if ((!server || r.server) && r.test(t)) add(r, at, text);
    }
  }
  if (/\.(?:html?|css)$/.test(file)) {
    const css = src.replace(/\/\*[\s\S]*?\*\//g, blank);
    for (const r of STYLE_RULES) for (const m of css.matchAll(r.find)) if (!r.only || r.only(m[0])) add(r, m.index, m[0].replace(/\s+/g, " ").slice(0, 120));
  }
  return out;
}

const SKIP = /^(?:node_modules|vendor|dist|coverage|tests?|fixtures|\..*)$/;
const KIT = /^(?:ui|devkit|bus)$/; // the kit's folders, at the app's root
/** @param {string} dir @param {boolean} [top] @returns {Generator<string>} */
function* walk(dir, top = false) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.test(e.name) && !(top && KIT.test(e.name))) yield* walk(join(dir, e.name)); }
    else if (/\.(?:html?|css|js|mjs|ts)$/.test(e.name) && !/\.(?:min\.js|d\.ts|test\.\w+)$/.test(e.name) && statSync(join(dir, e.name), { throwIfNoEntry: false })?.isFile()) yield join(dir, e.name);
  }
}

/**
 * A page on the kit's colours (it loads ui/tokens.css) that gave itself none: it looks like every other new app, grey and
 * blue, black by night. Read in the app's own styles, wherever they are.
 * @param {string} root @param {string[]} tops @returns {(Finding & { file: string })[]}
 */
function lookFaults(root, tops) {
  let page = null, css = "";
  for (const top of tops.length ? tops.filter((t) => t !== "src") : ["."]) {
    for (const path of walk(join(root, top), top === ".")) {
      if (!/\.(?:html?|css)$/.test(path)) continue;
      const src = readFileSync(path, "utf8");
      css += `${src}\n`;
      /** @type {RegExpExecArray | null} */
      const link = page ? null : /<link\b[^>]*\bui\/tokens\.css[^>]*>/i.exec(src.replace(/<!--[\s\S]*?-->/g, blank));
      if (link) page = { file: relative(root, path).replaceAll("\\", "/"), line: src.slice(0, link.index).split("\n").length, text: link[0] };
    }
  }
  if (!page) return [];
  const now = wears(css);
  if (!now.own) return [{ ...page, rule: "sans-couleur", sure: true, says: "L'app porte le bleu et le gris du kit, comme toute app neuve : donne-lui une couleur de son sujet (pnpm look --colour \"#b4532a\")." }];
  if (now.drawn) return [{ ...page, rule: "couleur-tiree", sure: false, says: "Les couleurs viennent du nom de l'app : choisis-en une de son sujet (pnpm look --colour \"#b4532a\")." }];
  if (!now.ground) return [{ ...page, rule: "fond-du-kit", sure: false, says: "Seul l'accent est à l'app : le fond, les panneaux et la barre sont les gris du kit, noirs la nuit." }];
  return [];
}

/**
 * The whole app: the pages (web/ or public/) by every rule; the server (src/) by the three about its messages,
 * which reach the screen too: its long texts are mostly instructions to an AI.
 * @param {string} root
 */
export function checkApp(root) {
  const setting = join(root, "slop.json");
  /** @type {Record<string, unknown>} */
  let given = {};
  if (existsSync(setting)) {
    try { given = JSON.parse(readFileSync(setting, "utf8").replace(/^\uFEFF/, ""))?.allowed; } catch { throw new Error("slop.json n'est pas du JSON lisible"); }
    if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error('slop.json : il attend { "allowed": { "un bout du texte": "la raison" } }');
  }
  for (const [k, why] of Object.entries(given)) {
    if (!k.trim()) throw new Error("slop.json : une exception vide couvrirait tout");
    if (typeof why !== "string" || !why.trim()) throw new Error(`slop.json : « ${k} » n'a pas de raison`);
  }
  const allowed = Object.keys(given).map(straight);
  /** @type {(Finding & { file: string })[]} */
  const found = [];
  /** @type {{ file: string, line: number, text: string }[]} */
  const tu = [], vous = [];
  const tops = ["web", "public", "src"].filter((d) => existsSync(join(root, d)));
  // A site without these folders keeps its pages at its root.
  for (const top of tops.length ? tops : ["."]) {
    for (const path of walk(join(root, top), top === ".")) {
      const file = relative(root, path).replaceAll("\\", "/"), src = readFileSync(path, "utf8");
      for (const f of check(file, src, top === "src")) found.push({ file, ...f });
      if (top === "src" || /\.css$/.test(file)) continue;
      for (const { at, text } of texts(file, src)) {
        const t = straight(text), row = { file, line: src.slice(0, at).split("\n").length, text: text.replace(/\uFFFC/g, "…") };
        if (!/ /.test(t) || !isProse(t)) continue;
        if (VOUS.test(t)) vous.push(row); else if (TU.test(t)) tu.push(row);
      }
    }
  }
  // One app, one way to address people: the rarer of the two is what to change.
  if (tu.length && vous.length) {
    const few = vous.length <= tu.length ? vous : tu, other = few === vous ? "tu" : "vous";
    for (const r of few) found.push({ ...r, rule: "tu-vous", sure: true, says: `Le reste de l'app dit « ${other} ».` });
  }
  found.push(...lookFaults(root, tops));
  const seen = new Set();
  return found.filter((f) => {
    const key = [f.rule, f.file, f.line, f.text].join("\n");
    return !seen.has(key) && seen.add(key) && !allowed.some((k) => straight(f.text).includes(k));
  });
}

/** The command: its exit code. @param {string[]} args @param {(line: string) => void} [say] */
export function main(args, say = console.log) {
  const root = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
  /** @type {ReturnType<typeof checkApp>} */
  let found;
  try {
    if (!existsSync(root)) throw new Error(`Aucun dossier à cette adresse : ${root}`);
    found = checkApp(root);
  } catch (e) {
    say(/** @type {Error} */ (e).message);
    return 2;
  }
  const sure = found.filter((f) => f.sure), rest = found.filter((f) => !f.sure);
  if (args.includes("--json")) say(JSON.stringify(found, null, 2));
  else {
    /** @param {string} title @param {typeof found} list */
    const show = (title, list) => {
      say(`${title} : ${list.length}`);
      for (const id of new Set(list.map((f) => f.rule))) {
        const of = list.filter((f) => f.rule === id);
        say(`\n  ${id} (${of.length}) ${of[0]?.says}`);
        for (const f of of) say(`    ${f.file}:${f.line}  ${f.text.length > 160 ? f.text.slice(0, 159) + "…" : f.text}`);
      }
      say("");
    };
    show("À corriger", sure);
    if (args.includes("--all")) show("À relire", rest);
    else if (rest.length) say(`À relire : ${rest.length} (--all les montre)`);
  }
  return sure.length ? 1 : 0;
}

// Run as a command, by its own path or through a link.
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
