// Lieux dressed: the furniture, as numbers (hub-apps ADR-2026-12-25-lieux-dressed-view), taken from Coulisses' library
// (web/objets-core.js): each object is simple shapes computed for the size it is given. Pure: no screen, no storage, no
// file. An app with shapes of its own gives them to createThings (lieux-things.js). Served as it is at /kit.
//
// A LOOK is how an item is drawn, never where it stands or how big it is:
//   { de, modele?, teintes?: { material: "#rrggbb" }, finis?: { material: "mat" | "satine" | "brillant" | "metal" } }
// `de` names an object. Where a look is kept is the app's affair (Coulisses: `ext.coulisses.look`).

/** @typedef {any} Any */
/** @typedef {{ de: string, modele?: string, teintes?: Record<string, string>, finis?: Record<string, string> }} Look */
/**
 * `p` its centre, `s` its size, both in metres: x to the right, y up, z towards the audience. `soft`: a box with rounded edges, of `r` metres;
 * `cone`: as wide as `s` at its foot, `r` times that at its top.
 * @typedef {{ f: "box" | "cyl" | "soft" | "cone" | "ball", p: [number, number, number], s: [number, number, number], c: string, turn?: [number, number, number], r?: number }} Part
 */

/** Metal and roughness of each finish. @type {Record<string, [number, number]>} */
export const FINISHES = { mat: [0, 0.95], satine: [0, 0.45], brillant: [0, 0.12], metal: [0.9, 0.28] };

const B = (/** @type {string} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz, /** @type {Any} */ turn = undefined) => /** @type {Part} */ ({ f: "box", c, p: [x, y, z], s: [sx, sy, sz], ...(turn ? { turn } : {}) });
const C = (/** @type {string} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz) => /** @type {Part} */ ({ f: "cyl", c, p: [x, y, z], s: [sx, sy, sz] });
const S = (/** @type {string} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz, /** @type {number} */ r, /** @type {Any} */ turn = undefined) => /** @type {Part} */ ({ f: "soft", c, p: [x, y, z], s: [sx, sy, sz], r, ...(turn ? { turn } : {}) });
const K = (/** @type {string} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz, /** @type {number} */ r) => /** @type {Part} */ ({ f: "cone", c, p: [x, y, z], s: [sx, sy, sz], r });
const O = (/** @type {string} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz, /** @type {Any} */ turn = undefined) => /** @type {Part} */ ({ f: "ball", c, p: [x, y, z], s: [sx, sy, sz], ...(turn ? { turn } : {}) });
/** Always the same number between 0 and 1 for the same two. */
const odd = (/** @type {number} */ i, /** @type {number} */ j) => { const v = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453; return v - Math.floor(v); };
/** Four legs under a top. A leg is never thicker than a quarter of what it holds. */
const legs = (/** @type {string} */ c, /** @type {number} */ w, /** @type {number} */ d, /** @type {number} */ h, /** @type {number} */ thick) => {
  const t = Math.min(thick, w / 4, d / 4);
  return [-1, 1].flatMap((i) => [-1, 1].map((j) => B(c, i * (w / 2 - t / 2), h / 2, j * (d / 2 - t / 2), t, h, t)));
};
const seq = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);
const many = (/** @type {number} */ size, /** @type {number} */ each, /** @type {number} */ min, /** @type {number} */ max) => Math.max(min, Math.min(max, Math.round(size / each)));

const BOIS = "#a3764a", SOMBRE = "#5b3d28", METAL = "#5a5d63", TISSU = "#7a3b44", BLANC = "#e8e3d8";
/** Shelves and what stands on them: `put(x, y, room above, width of a place, shelf, place)`. */
const shelves = (/** @type {number} */ w, /** @type {number} */ d, /** @type {number} */ h, /** @type {number} */ each, /** @type {(x: number, y: number, up: number, n: number, i: number, j: number) => Part[]} */ put) => {
  const n = many(h, each, 1, 5), on = many(w, 0.065, 3, 18), u = (w - 0.09) / on, high = (h - 0.03) / n;
  return [B("bois", -w / 2 + 0.0175, h / 2, 0, 0.035, h, d), B("bois", w / 2 - 0.0175, h / 2, 0, 0.035, h, d), B("fond", 0, h / 2, -d / 2 + 0.01, w - 0.06, h - 0.02, 0.012), ...seq(n + 1).map((i) => B("bois", 0, 0.015 + high * i, 0, w - 0.06, 0.03, d)),
    ...seq(n).flatMap((i) => seq(on).flatMap((j) => put(-w / 2 + 0.045 + u * (j + 0.5), 0.03 + high * i, high - 0.05, u, i, j)))];
};
/**
 * The simple furniture: drawn for the size it is given, so that a longer table keeps the thickness of its legs. `teintes`:
 * each material's colour, metal and roughness, 1 when it gives light, and its opacity.
 * @type {{ id: string, famille: string, w: number, d: number, h: number, solid?: boolean, prop?: boolean, rond?: boolean, teintes: Record<string, number[] | Any[]>, parts: (w: number, d: number, h: number) => Part[] }[]}
 */
export const OBJECTS = [
  { id: "chaise", famille: "assises", w: 0.45, d: 0.48, h: 0.9, teintes: { bois: [BOIS, 0, 0.7], assise: ["#c9a26b", 0, 0.9] }, parts: (w, d, h) => {
    const s = h * 0.5, t = Math.min(0.04, w / 5);
    return [B("assise", 0, s - 0.02, 0, w, 0.04, d), ...legs("bois", w, d, s - 0.04, t), B("bois", -w / 2 + t / 2, (s + h) / 2, -d / 2 + t / 2, t, h - s, t), B("bois", w / 2 - t / 2, (s + h) / 2, -d / 2 + t / 2, t, h - s, t),
      B("bois", 0, h - h * 0.08, -d / 2 + t / 2, w - 2 * t, h * 0.14, t * 0.6), B("bois", 0, s + (h - s) * 0.4, -d / 2 + t / 2, w - 2 * t, h * 0.06, t * 0.6)];
  } },
  { id: "tabouret", famille: "assises", w: 0.36, d: 0.36, h: 0.65, rond: true, teintes: { bois: [BOIS, 0, 0.7] }, parts: (w, d, h) => [C("bois", 0, h - 0.02, 0, w, 0.04, d), ...legs("bois", w * 0.72, d * 0.72, h - 0.04, 0.035)] },
  { id: "fauteuil", famille: "assises", w: 0.85, d: 0.85, h: 0.9, teintes: { tissu: [TISSU, 0, 0.95], pieds: [SOMBRE, 0, 0.6] }, parts: (w, d, h) => {
    const a = w * 0.19, e = Math.min(w, d, h) * 0.07;
    return [...legs("pieds", w * 0.9, d * 0.9, h * 0.13, 0.05), S("tissu", 0, h * 0.24, 0, w * 0.96, h * 0.24, d * 0.94, e), S("tissu", 0, h * 0.43, d * 0.09, w - 2 * a + 0.01, h * 0.17, d * 0.8, e), S("tissu", 0, h * 0.67, -d * 0.36, w * 0.9, h * 0.66, d * 0.26, e * 1.6),
      S("tissu", 0, h * 0.68, -d * 0.22, w - 2 * a - 0.01, h * 0.42, d * 0.16, e * 1.2), S("tissu", -w / 2 + a / 2, h * 0.44, 0.01, a, h * 0.38, d * 0.94, e * 1.5), S("tissu", w / 2 - a / 2, h * 0.44, 0.01, a, h * 0.38, d * 0.94, e * 1.5)];
  } },
  { id: "banc-simple", famille: "assises", w: 1.6, d: 0.35, h: 0.45, teintes: { bois: [BOIS, 0, 0.75] }, parts: (w, d, h) => [B("bois", 0, h - 0.025, 0, w, 0.05, d), B("bois", -w * 0.4, (h - 0.05) / 2, 0, 0.05, h - 0.05, d * 0.85), B("bois", w * 0.4, (h - 0.05) / 2, 0, 0.05, h - 0.05, d * 0.85), B("bois", 0, h * 0.35, 0, w * 0.8, 0.07, 0.03)] },
  { id: "pouf", famille: "assises", w: 0.5, d: 0.5, h: 0.4, rond: true, teintes: { tissu: ["#b9863d", 0, 0.95] }, parts: (w, d, h) => [S("tissu", 0, h / 2, 0, w, h, d, Math.min(w, d, h) * 0.38)] },
  { id: "table", famille: "meubles", w: 1.4, d: 0.8, h: 0.75, teintes: { plateau: [BOIS, 0, 0.55], pieds: [SOMBRE, 0, 0.7] }, parts: (w, d, h) => [B("plateau", 0, h - 0.02, 0, w, 0.04, d), ...legs("pieds", w * 0.94, d * 0.9, h - 0.04, 0.06), B("pieds", 0, h - 0.08, d * 0.42, w * 0.88, 0.08, 0.02), B("pieds", 0, h - 0.08, -d * 0.42, w * 0.88, 0.08, 0.02)] },
  { id: "table-ronde", famille: "meubles", w: 1, d: 1, h: 0.75, rond: true, teintes: { plateau: [BOIS, 0, 0.55], pieds: [SOMBRE, 0, 0.7] }, parts: (w, d, h) => [C("plateau", 0, h - 0.02, 0, w, 0.04, d), C("pieds", 0, h / 2, 0, 0.09, h - 0.06, 0.09), C("pieds", 0, 0.02, 0, w * 0.5, 0.04, d * 0.5)] },
  { id: "table-basse", famille: "meubles", w: 1, d: 0.55, h: 0.4, teintes: { plateau: [BOIS, 0, 0.55], pieds: [METAL, 0.7, 0.4] }, parts: (w, d, h) => [B("plateau", 0, h - 0.02, 0, w, 0.04, d), ...legs("pieds", w * 0.95, d * 0.92, h - 0.04, 0.035), B("plateau", 0, h * 0.35, 0, w * 0.9, 0.02, d * 0.85)] },
  { id: "bureau", famille: "meubles", w: 1.3, d: 0.65, h: 0.75, teintes: { bois: [SOMBRE, 0, 0.55], boutons: ["#c79942", 0.9, 0.35] }, parts: (w, d, h) => {
    const c = Math.min(0.4, w * 0.32);
    return [B("bois", 0, h - 0.02, 0, w, 0.04, d), B("bois", w / 2 - c / 2 - 0.02, (h - 0.04) / 2, 0, c, h - 0.04, d * 0.92), ...[-1, 1].map((j) => B("bois", -w / 2 + 0.05, (h - 0.04) / 2, j * (d / 2 - 0.06), 0.05, h - 0.04, 0.05)),
      ...seq(3).flatMap((i) => [B("bois", w / 2 - c / 2 - 0.02, h * (0.2 + 0.27 * i), d * 0.46 + 0.006, c * 0.88, h * 0.23, 0.012), C("boutons", w / 2 - c / 2 - 0.02, h * (0.2 + 0.27 * i), d * 0.46 + 0.02, 0.03, 0.03, 0.03)])];
  } },
  { id: "lit", famille: "meubles", w: 0.95, d: 2, h: 0.95, teintes: { bois: [SOMBRE, 0, 0.6], drap: [BLANC, 0, 0.95], couverture: ["#41586f", 0, 0.95] }, parts: (w, d, h) => [...legs("bois", w, d, h * 0.3, 0.06), B("bois", 0, h * 0.3, 0, w, h * 0.12, d), B("bois", 0, h / 2, -d / 2 + 0.025, w, h, 0.05), B("bois", 0, h * 0.35, d / 2 - 0.025, w, h * 0.45, 0.05),
    S("drap", 0, h * 0.45, 0, w * 0.96, h * 0.19, d - 0.12, h * 0.06), S("couverture", 0, h * 0.47, d * 0.13, w * 0.99, h * 0.2, d * 0.68, h * 0.07), S("drap", 0, h * 0.6, -d / 2 + 0.28, w * 0.7, h * 0.14, 0.36, h * 0.07)] },
  { id: "etagere", famille: "meubles", w: 0.9, d: 0.3, h: 1.9, teintes: { bois: [BOIS, 0, 0.7], fond: [SOMBRE, 0, 0.85] }, parts: (w, d, h) => {
    const n = many(h, 0.38, 2, 9);
    return [B("bois", -w / 2 + 0.0125, h / 2, 0, 0.025, h, d), B("bois", w / 2 - 0.0125, h / 2, 0, 0.025, h, d), B("fond", 0, h / 2, -d / 2 + 0.005, w - 0.04, h - 0.02, 0.01), ...seq(n + 1).map((i) => B("bois", 0, 0.0125 + ((h - 0.025) * i) / n, 0, w - 0.05, 0.025, d))];
  } },
  { id: "commode", famille: "meubles", w: 1, d: 0.45, h: 0.85, teintes: { bois: [BOIS, 0, 0.6], tiroirs: ["#b98a58", 0, 0.55], boutons: ["#c79942", 0.9, 0.35] }, parts: (w, d, h) => {
    const n = many(h, 0.26, 2, 6), u = (h * 0.88) / n;
    return [B("bois", 0, h / 2, -0.008, w, h, d - 0.016), ...seq(n).flatMap((i) => [B("tiroirs", 0, h * 0.06 + u * (i + 0.5), d / 2 - 0.009, w * 0.92, u * 0.88, 0.018), ...[-1, 1].map((j) => C("boutons", j * w * 0.25, h * 0.06 + u * (i + 0.5), d / 2 + 0.008, 0.035, 0.035, 0.03))])];
  } },
  { id: "armoire", famille: "meubles", w: 1.1, d: 0.55, h: 2, teintes: { bois: [SOMBRE, 0, 0.6], portes: ["#6d4a31", 0, 0.55], boutons: ["#c79942", 0.9, 0.35] }, parts: (w, d, h) => [B("bois", 0, h / 2, -0.01, w * 0.97, h, d * 0.95), B("bois", 0, h - 0.03, 0, w, 0.06, d), B("bois", 0, 0.04, 0, w, 0.08, d),
    ...[-1, 1].flatMap((i) => [B("portes", i * w * 0.24, h * 0.51, d / 2 - 0.012, w * 0.46, h * 0.86, 0.02), C("boutons", i * 0.045, h * 0.5, d / 2 + 0.01, 0.03, 0.05, 0.03)])] },
  { id: "tapis", famille: "meubles", w: 2, d: 1.4, h: 0.02, solid: false, teintes: { bord: ["#6e2c2c", 0, 1], filet: ["#e3c99a", 0, 1], centre: ["#a5524a", 0, 1] }, parts: (w, d, h) => [[1, "bord", 0], [0.93, "filet", 0.24], [0.98, "centre", 0.36]].map(([k, c, off], i) => B(String(c), 0, (h * Number(k)) / 2 + i * 0.002, 0, Math.max(w * 0.5, w - Number(off)), h * Number(k), Math.max(d * 0.5, d - Number(off)))) },
  { id: "lampadaire", famille: "meubles", w: 0.4, d: 0.4, h: 1.6, rond: true, teintes: { pied: [METAL, 0.8, 0.35], abat_jour: ["#ffe2ac", 0, 0.8, 1] }, parts: (w, d, h) => [C("pied", 0, 0.015, 0, w * 0.75, 0.03, d * 0.75), C("pied", 0, h * 0.43, 0, 0.03, h * 0.82, 0.03), K("abat_jour", 0, h * 0.9, 0, w, h * 0.2, d, 0.55)] },
  { id: "praticable", famille: "murs", w: 2, d: 1, h: 0.4, teintes: { dessus: ["#2b2b2e", 0, 0.9], cadre: [METAL, 0.6, 0.45] }, parts: (w, d, h) => [B("dessus", 0, h - 0.02, 0, w, 0.04, d), B("cadre", 0, h - 0.07, d / 2 - 0.02, w, 0.06, 0.04), B("cadre", 0, h - 0.07, -d / 2 + 0.02, w, 0.06, 0.04), ...legs("cadre", w, d, Math.max(0.02, h - 0.1), 0.05)] },
  { id: "estrade", famille: "murs", w: 2, d: 1.5, h: 0.2, teintes: { bois: [BOIS, 0, 0.8], cote: [SOMBRE, 0, 0.85] }, parts: (w, d, h) => [B("cote", 0, (h - 0.02) / 2, 0, w, Math.max(0.01, h - 0.02), d), B("bois", 0, h - 0.01, 0, w, 0.02, d)] },
  { id: "panneau", famille: "murs", w: 2.5, d: 0.6, h: 2.5, teintes: { toile: ["#cdbfae", 0, 0.95], bois: [BOIS, 0, 0.85] }, parts: (w, d, h) => {
    const n = many(w, 1.2, 1, 12), foot = Math.max(0.05, d - 0.05);
    return [B("toile", 0, h / 2, d / 2 - 0.01, w, h, 0.02), ...seq(n + 1).flatMap((i) => { const x = -w / 2 + 0.02 + ((w - 0.04) * i) / n; return [B("bois", x, h / 2, d / 2 - 0.035, 0.04, h, 0.03), B("bois", x, 0.02, 0, 0.04, 0.04, foot)]; }), B("bois", 0, h - 0.02, d / 2 - 0.035, w, 0.04, 0.03), B("bois", 0, h / 2, d / 2 - 0.035, w, 0.04, 0.03)];
  } },
  { id: "paravent", famille: "murs", w: 1.6, d: 0.4, h: 1.7, teintes: { cadre: [SOMBRE, 0, 0.6], tissu: ["#d8c7a3", 0, 0.95] }, parts: (w, d, h) => {
    const n = 4, u = w / n, deep = Math.max(0.02, d - 0.03), len = Math.hypot(u, deep), a = Math.atan2(deep, u);
    return seq(n).flatMap((i) => { const x = -w / 2 + u * (i + 0.5), turn = [0, i % 2 ? a : -a, 0]; return [B("cadre", x, h / 2, 0, len, h, 0.025, turn), B("tissu", x, h * 0.53, 0, len * 0.86, h * 0.84, 0.03, turn)]; });
  } },
  { id: "rideau", famille: "murs", w: 2, d: 0.2, h: 2.8, solid: false, teintes: { tissu: ["#7d1f2a", 0, 0.95], tringle: [METAL, 0.8, 0.35] }, parts: (w, d, h) => {
    const n = many(w, 0.13, 4, 60), u = w / n;
    return [B("tringle", 0, h - 0.015, 0, w, 0.03, 0.03), ...seq(n).map((i) => C("tissu", -w / 2 + u * (i + 0.5), (h - 0.03) / 2, (i % 2 ? 1 : -1) * d * 0.12, u * 1.15, h - 0.03, d * 0.7))];
  } },
  { id: "poteau", famille: "murs", w: 0.4, d: 0.4, h: 2.5, rond: true, teintes: { bois: [BLANC, 0, 0.8] }, parts: (w, d, h) => [C("bois", 0, h / 2, 0, w * 0.82, h, d * 0.82), C("bois", 0, h * 0.02, 0, w, h * 0.04, d), C("bois", 0, h * 0.98, 0, w, h * 0.04, d)] },
  { id: "bloc", famille: "accessoires", w: 0.5, d: 0.5, h: 0.5, teintes: { matiere: ["#a3835f", 0, 0.85] }, parts: (w, d, h) => [B("matiere", 0, h / 2, 0, w, h, d)] },
  { id: "caisse", famille: "accessoires", w: 0.6, d: 0.45, h: 0.45, teintes: { bois: ["#b8905c", 0, 0.9], fond: [SOMBRE, 0, 0.95] }, parts: (w, d, h) => {
    const n = many(h, 0.14, 2, 10), u = h / n;
    return [B("fond", 0, h / 2, 0, w - 0.03, h - 0.01, d - 0.03), ...seq(n).flatMap((i) => [...[-1, 1].map((j) => B("bois", 0, u * (i + 0.5), j * (d / 2 - 0.0075), w, u * 0.88, 0.015)), ...[-1, 1].map((j) => B("bois", j * (w / 2 - 0.0075), u * (i + 0.5), 0, 0.015, u * 0.88, d))])];
  } },
  { id: "valise", famille: "accessoires", w: 0.6, d: 0.2, h: 0.45, solid: false, prop: true, teintes: { cuir: ["#a1362c", 0, 0.6], metal: ["#c79942", 0.9, 0.35] }, parts: (w, d, h) => [B("cuir", 0, h * 0.45, 0, w, h * 0.9, d), ...[-1, 1].map((i) => B("cuir", i * 0.07, h * 0.94, 0, 0.02, h * 0.1, 0.03)), B("cuir", 0, h * 0.985, 0, 0.16, h * 0.03, 0.03), ...[-1, 1].map((i) => B("metal", i * w * 0.3, h * 0.78, d / 2, 0.05, 0.04, 0.012)), B("metal", 0, h * 0.6, 0, w + 0.004, 0.01, d + 0.004)] },
  { id: "portant", famille: "accessoires", w: 1.4, d: 0.5, h: 1.6, teintes: { metal: [METAL, 0.8, 0.35] }, parts: (w, d, h) => [C("metal", -w / 2 + 0.02, h / 2, 0, 0.03, h, 0.03), C("metal", w / 2 - 0.02, h / 2, 0, 0.03, h, 0.03), B("metal", 0, h - 0.015, 0, w, 0.03, 0.03), B("metal", 0, 0.08, 0, w, 0.025, 0.025), ...[-1, 1].map((i) => B("metal", i * (w / 2 - 0.02), 0.03, 0, 0.03, 0.03, d))] },
  { id: "miroir", famille: "accessoires", w: 0.6, d: 0.4, h: 1.6, teintes: { cadre: ["#b58b3c", 0.6, 0.4], glace: ["#cfe0e6", 0.6, 0.08] }, parts: (w, d, h) => [B("cadre", 0, h / 2, 0, w, h, 0.03), B("glace", 0, h / 2, 0.012, w * 0.86, h * 0.92, 0.012), ...[-1, 1].map((i) => B("cadre", i * w * 0.4, 0.02, 0, 0.04, 0.04, d))] },
  // What the ready shows are dressed with, and any other set (Coulisses, SPEC §33).
  { id: "bibliotheque", famille: "meubles", w: 1.2, d: 0.35, h: 2, teintes: { bois: [SOMBRE, 0, 0.65], fond: ["#33231a", 0, 0.9], livres: ["#b3402e", 0, 0.8], livres_bleus: ["#2f5d73", 0, 0.8], livres_dores: ["#d6b25e", 0, 0.75], livres_verts: ["#7d8a5a", 0, 0.8] }, parts: (w, d, h) => shelves(w, d, h, 0.4, (x, y, up, n, i, j) => {
    const c = ["livres", "livres_bleus", "livres_dores", "livres_verts"][Math.floor(odd(i + 3, Math.floor(j / 3) + 1) * 4)] ?? "livres", tall = up * (0.62 + 0.28 * odd(i, j));
    return odd(j, i + 9) < 0.1 ? [] : [B(c, x, y + tall / 2, d * 0.02, n * (0.72 + 0.24 * odd(j, i)), tall, d * 0.68)];
  }) },
  { id: "flacons", famille: "meubles", w: 1.6, d: 0.3, h: 2.2, teintes: { bois: [SOMBRE, 0, 0.65], fond: ["#33231a", 0, 0.9], verre_vert: ["#4f8f6a", 0.1, 0.2], verre_ambre: ["#c07a2c", 0.1, 0.2], verre_bleu: ["#3f6fa0", 0.1, 0.2], etiquette: ["#efe3c8", 0, 0.9] }, parts: (w, d, h) => shelves(w, d, h, 0.42, (x, y, up, n, i, j) => {
    if (j % 2) return [];
    const c = ["verre_vert", "verre_ambre", "verre_bleu"][Math.floor(odd(i + 1, j + 4) * 3)] ?? "verre_ambre", tall = up * (0.4 + 0.3 * odd(i, j)), k = Math.min(n * 1.5, d * 0.6);
    return [C(c, x, y + tall / 2, 0, k, tall, k), C(c, x, y + tall * 1.1, 0, k * 0.4, tall * 0.24, k * 0.4), ...(odd(j, i) < 0.5 ? [B("etiquette", x, y + tall * 0.45, k * 0.47, k * 0.5, tall * 0.36, k * 0.1)] : [])];
  }) },
  { id: "plante", famille: "accessoires", w: 0.7, d: 0.7, h: 1.3, rond: true, teintes: { pot: ["#b5643c", 0, 0.8], terre: ["#3a2a20", 0, 1], feuilles: ["#3f7a4b", 0, 0.7], feuilles_claires: ["#6fa35a", 0, 0.7] }, parts: (w, d, h) => {
    const n = 15, foot = h * 0.24;
    return [K("pot", 0, foot / 2, 0, w * 0.36, foot, d * 0.36, 1.25), C("terre", 0, foot - 0.01, 0, w * 0.42, 0.02, d * 0.42), C("feuilles", 0, h * 0.4, 0, 0.03, h * 0.4, 0.03),
      ...seq(n).map((i) => { const a = i * 2.4, k = 0.35 + 0.6 * odd(i, 2), y = h * (0.36 + 0.5 * (i / n)), long = h * 0.3 * (1.2 - (i / n) * 0.5); return O(i % 3 ? "feuilles" : "feuilles_claires", Math.cos(a) * w * 0.23 * k, y, Math.sin(a) * d * 0.23 * k, long, 0.02, long * 0.34, [0, -a, 0.35 + 0.5 * odd(i, 5)]); })];
  } },
  { id: "bouquet", famille: "accessoires", w: 0.5, d: 0.5, h: 1.2, rond: true, teintes: { vase: ["#efe3c8", 0, 0.3], feuilles: ["#4f7d4a", 0, 0.8], fleurs: ["#e8715c", 0, 0.8], fleurs_claires: ["#ffd9c9", 0, 0.8] }, parts: (w, d, h) => {
    const n = 17, foot = h * 0.52;
    return [C("vase", 0, 0.015, 0, w * 0.44, 0.03, d * 0.44), K("vase", 0, foot / 2, 0, w * 0.26, foot, d * 0.26, 1.6), O("feuilles", 0, h * 0.63, 0, w * 0.82, h * 0.24, d * 0.82),
      ...seq(n).map((i) => { const a = i * 2.4, k = Math.sqrt((i + 0.5) / n), b = Math.min(w, d) * 0.23; return O(i % 3 ? "fleurs" : "fleurs_claires", Math.cos(a) * w * 0.36 * k, h * (0.9 - 0.2 * k * k), Math.sin(a) * d * 0.36 * k, b, b * 0.8, b); })];
  } },
  { id: "tableau", famille: "accessoires", w: 0.9, d: 0.06, h: 0.7, solid: false, teintes: { cadre: ["#b58b3c", 0.5, 0.45], toile: ["#2f4a5c", 0, 0.9], motif: ["#d9b37a", 0, 0.9], motif_sombre: ["#1d2c33", 0, 0.9] }, parts: (w, d, h) => {
    const t = Math.min(w, h) * 0.1;
    return [B("toile", 0, h / 2, 0, w - t, h - t, d * 0.5), B("cadre", 0, h - t / 2, 0, w, t, d), B("cadre", 0, t / 2, 0, w, t, d), B("cadre", -w / 2 + t / 2, h / 2, 0, t, h, d), B("cadre", w / 2 - t / 2, h / 2, 0, t, h, d),
      B("motif_sombre", 0, h * 0.27, d * 0.27, w - 2 * t, h * 0.34 - t, d * 0.06), O("motif", w * 0.14, h * 0.6, d * 0.27, Math.min(w, h) * 0.24, Math.min(w, h) * 0.24, d * 0.1), O("motif_sombre", -w * 0.18, h * 0.42, d * 0.28, w * 0.34, h * 0.3, d * 0.1)];
  } },
  { id: "portrait", famille: "accessoires", w: 0.8, d: 0.08, h: 1.05, solid: false, teintes: { cadre: ["#c99a3d", 0.6, 0.4], toile: ["#3a2a35", 0, 0.9], robe: ["#5d2740", 0, 0.9], peau: ["#d9b196", 0, 0.8], cheveux: ["#8d8580", 0, 0.9] }, parts: (w, d, h) => {
    const t = Math.min(w, h) * 0.12, k = Math.min(w, h);
    return [B("toile", 0, h / 2, 0, w - t, h - t, d * 0.4), ...[[0, h - t / 2, w, t], [0, t / 2, w, t], [-w / 2 + t / 2, h / 2, t, h], [w / 2 - t / 2, h / 2, t, h]].map(([x, y, a, b]) => S("cadre", Number(x), Number(y), 0, Number(a), Number(b), d, t * 0.3)),
      O("robe", 0, h * 0.26, d * 0.16, w * 0.62, h * 0.3, d * 0.3), B("robe", 0, h * 0.17, d * 0.2, w * 0.6, h * 0.12, d * 0.1), O("cheveux", 0, h * 0.62, d * 0.17, k * 0.38, k * 0.42, d * 0.26), O("peau", 0, h * 0.58, d * 0.24, k * 0.27, k * 0.35, d * 0.26), C("peau", 0, h * 0.42, d * 0.2, k * 0.12, h * 0.1, d * 0.2)];
  } },
  { id: "carton", famille: "accessoires", w: 0.6, d: 0.45, h: 0.45, teintes: { carton: ["#c49a63", 0, 0.95], ruban: ["#e6cd9c", 0, 0.4], encre: ["#5b4028", 0, 0.95] }, parts: (w, d, h) => [S("carton", 0, h / 2, 0, w, h * 0.99, d, 0.012), B("ruban", 0, h / 2, 0, 0.055, h + 0.004, d + 0.006), B("carton", 0, h * 0.985, 0, w * 0.99, h * 0.02, d * 0.99), B("encre", w * 0.29, h * 0.63, d / 2 + 0.001, w * 0.24, h * 0.05, 0.004), B("encre", w * 0.29, h * 0.53, d / 2 + 0.001, w * 0.16, h * 0.04, 0.004), B("encre", -w * 0.3, h * 0.24, d / 2 + 0.001, w * 0.1, h * 0.14, 0.004)] },
  { id: "refrigerateur", famille: "meubles", w: 0.7, d: 0.65, h: 1.8, teintes: { laque: ["#d9604c", 0.1, 0.3], poignees: ["#e8e3d8", 0.7, 0.3], joint: ["#3a2320", 0, 0.9] }, parts: (w, d, h) => [B("joint", 0, h * 0.5, -0.01, w * 0.95, h * 0.96, d * 0.86), S("laque", 0, h * 0.345, 0, w, h * 0.63, d * 0.96, 0.05), S("laque", 0, h * 0.835, 0, w, h * 0.33, d * 0.96, 0.05), C("joint", -w * 0.38, 0.03, 0, 0.05, 0.06, 0.05), C("joint", w * 0.38, 0.03, 0, 0.05, 0.06, 0.05), S("poignees", -w * 0.38, h * 0.5, d * 0.49, 0.035, h * 0.24, 0.035, 0.015), S("poignees", -w * 0.38, h * 0.76, d * 0.49, 0.035, h * 0.12, 0.035, 0.015)] },
  { id: "cuisine", famille: "meubles", w: 2.4, d: 0.6, h: 0.92, teintes: { meuble: ["#4a8f88", 0, 0.5], portes: ["#62aaa1", 0, 0.45], plan: ["#e3d3b8", 0, 0.4], metal: ["#c9ccd2", 0.9, 0.25], boutons: ["#d9a94a", 0.9, 0.35] }, parts: (w, d, h) => {
    const n = many(w, 0.6, 1, 14), u = w / n, base = h - 0.12;
    return [B("meuble", 0, 0.08 + base / 2, -0.01, w, base, d * 0.94), B("meuble", 0, 0.04, -d * 0.05, w * 0.97, 0.08, d * 0.8), S("plan", 0, h - 0.02, 0, w + 0.01, 0.04, d, 0.012),
      ...seq(n).flatMap((i) => { const x = -w / 2 + u * (i + 0.5); return [S("portes", x, 0.08 + base * 0.38, d * 0.46, u * 0.93, base * 0.7, 0.025, 0.01), S("portes", x, 0.08 + base * 0.86, d * 0.46, u * 0.93, base * 0.22, 0.025, 0.01), O("boutons", x, 0.08 + base * 0.86, d * 0.49, 0.03, 0.03, 0.03), O("boutons", x + u * 0.36, 0.08 + base * 0.62, d * 0.49, 0.03, 0.03, 0.03)]; }),
      B("metal", w * 0.2, h - 0.002, 0.02, Math.min(0.5, w * 0.3), 0.006, d * 0.6), B("meuble", w * 0.2, h + 0.0005, 0.02, Math.min(0.42, w * 0.25), 0.006, d * 0.48)];
  } },
  { id: "squelette", famille: "accessoires", w: 0.5, d: 0.35, h: 1.8, teintes: { os: ["#ece2c9", 0, 0.7], creux: ["#241a1c", 0, 1], socle: [METAL, 0.6, 0.45] }, parts: (w, d, h) => [C("socle", 0, 0.02, 0, w * 0.8, 0.04, d * 0.95), C("socle", 0, h * 0.42, -d * 0.16, 0.02, h * 0.8, 0.02), O("os", 0, h * 0.93, 0, w * 0.34, h * 0.12, d * 0.56), B("os", 0, h * 0.865, d * 0.08, w * 0.18, h * 0.045, d * 0.26), ...[-1, 1].map((i) => O("creux", i * w * 0.075, h * 0.93, d * 0.24, w * 0.09, h * 0.028, d * 0.1)), C("os", 0, h * 0.68, 0, w * 0.07, h * 0.36, w * 0.07),
    ...seq(6).map((i) => S("os", 0, h * (0.78 - i * 0.034), d * 0.04, w * (0.46 + 0.1 * Math.sin((i + 1) * 0.5)), h * 0.012, d * 0.52, 0.01)), S("os", 0, h * 0.815, 0, w * 0.74, h * 0.014, d * 0.1, 0.01), S("os", 0, h * 0.5, 0, w * 0.46, h * 0.05, d * 0.42, 0.04),
    ...[-1, 1].flatMap((i) => [C("os", i * w * 0.38, h * 0.72, 0, 0.026, h * 0.17, 0.026), C("os", i * w * 0.4, h * 0.54, 0, 0.022, h * 0.16, 0.022), O("os", i * w * 0.4, h * 0.44, 0, w * 0.1, h * 0.05, d * 0.12), C("os", i * w * 0.17, h * 0.37, 0, 0.034, h * 0.23, 0.034), O("os", i * w * 0.17, h * 0.255, 0, w * 0.11, h * 0.03, d * 0.14), C("os", i * w * 0.17, h * 0.145, 0, 0.028, h * 0.2, 0.028), S("os", i * w * 0.17, 0.055, d * 0.12, w * 0.12, 0.03, d * 0.42, 0.012)])] },
  { id: "bocal", famille: "accessoires", w: 0.28, d: 0.28, h: 0.28, solid: false, prop: true, rond: true, teintes: { verre: ["#d4ecf5", 0, 0.05, 0, 0.35], eau: ["#6fb8d6", 0, 0.1, 0, 0.55], poisson: ["#ff7a2e", 0, 0.5] }, parts: (w, d, h) => [O("eau", 0, h * 0.43, 0, w * 0.9, h * 0.76, d * 0.9), O("verre", 0, h * 0.48, 0, w, h * 0.94, d), C("verre", 0, h * 0.95, 0, w * 0.62, h * 0.06, d * 0.62), O("poisson", w * 0.04, h * 0.45, 0, w * 0.34, h * 0.2, d * 0.13), O("poisson", -w * 0.17, h * 0.46, 0, w * 0.14, h * 0.2, d * 0.04)] },
  { id: "projecteur", famille: "accessoires", w: 0.6, d: 0.6, h: 2, teintes: { metal: ["#23222a", 0.5, 0.45], lentille: ["#ffe2ac", 0, 0.4, 1] }, parts: (w, d, h) => [...seq(3).map((i) => { const a = (i * 2 * Math.PI) / 3 + 0.5; return B("metal", Math.cos(a) * w * 0.2, 0.02, Math.sin(a) * d * 0.2, w * 0.46, 0.03, 0.03, [0, -a, 0]); }), C("metal", 0, h * 0.42, 0, 0.04, h * 0.8, 0.04), B("metal", 0, h * 0.83, 0, w * 0.6, 0.03, 0.03), ...[-1, 1].map((i) => B("metal", i * w * 0.3, h * 0.88, 0, 0.02, h * 0.1, 0.04)), S("metal", 0, h * 0.9, 0, w * 0.52, h * 0.17, d * 0.62, 0.04), O("lentille", 0, h * 0.9, d * 0.3, w * 0.38, w * 0.38, d * 0.1), ...[-1, 1].map((i) => B("metal", i * w * 0.27, h * 0.9, d * 0.38, 0.01, h * 0.14, d * 0.18))] },
  { id: "guirlande", famille: "accessoires", w: 3.2, d: 0.26, h: 0.6, solid: false, teintes: { fil: ["#3a2c28", 0, 0.9], lampion: ["#ffb65c", 0, 0.7, 1], lampion_rouge: ["#ff7d5c", 0, 0.7, 1], lampion_clair: ["#ffe08a", 0, 0.7, 1] }, parts: (w, d, h) => {
    const n = many(w, 0.5, 3, 24), b = Math.min(d, w / n * 0.62, h * 0.6), low = (/** @type {number} */ k) => h - b / 2 - 0.02 - (h - b - 0.03) * (1 - (2 * k - 1) ** 2);
    return seq(n).flatMap((i) => { const k = (i + 0.5) / n, x = -w / 2 + w * k, y = low(k); return [O(["lampion", "lampion_rouge", "lampion_clair"][i % 3] ?? "lampion", x, y, 0, b, b * 0.92, b), B("fil", x, Math.min(h - 0.01, y + b / 2 + 0.004), 0, w / n, 0.01, 0.01, [0, 0, Math.atan2(low(Math.min(1, k + 0.02)) - low(Math.max(0, k - 0.02)), w * 0.04)])]; });
  } },
  { id: "balustrade", famille: "murs", w: 2, d: 0.14, h: 0.95, teintes: { bois: [BOIS, 0, 0.55] }, parts: (w, d, h) => {
    const n = many(w, 0.17, 2, 40), u = w / n;
    return [S("bois", 0, h - 0.035, 0, w, 0.07, d, 0.02), B("bois", 0, 0.04, 0, w, 0.08, d * 0.8), ...seq(n).flatMap((i) => { const x = -w / 2 + u * (i + 0.5); return [C("bois", x, h * 0.5, 0, d * 0.26, h - 0.12, d * 0.26), O("bois", x, h * 0.36, 0, d * 0.56, h * 0.34, d * 0.56)]; })];
  } },
  { id: "haie", famille: "dehors", w: 1.6, d: 0.5, h: 1.1, teintes: { feuillage: ["#2f5b3c", 0, 1], feuillage_clair: ["#477a48", 0, 1] }, parts: (w, d, h) => {
    const n = many(w, 0.3, 2, 24), u = w / n;
    return [S("feuillage", 0, h * 0.45, 0, w * 0.96, h * 0.88, d * 0.86, Math.min(d, h) * 0.2), ...seq(n).flatMap((i) => seq(3).map((j) => { const b = Math.min(u * 1.2, d * 0.7, h * 0.4); return O((i + j) % 2 ? "feuillage" : "feuillage_clair", -w / 2 + b / 2 + (w - b) * ((i + 0.5) / n + (odd(i, j) - 0.5) * 0.02), b / 2 + (h - b) * (0.12 + 0.44 * j), (d / 2 - b / 2) * (j === 2 ? odd(i, 7) - 0.4 : 0.9), b, b * 0.9, b * 0.8); }))];
  } },
  { id: "arret", famille: "dehors", w: 0.5, d: 0.14, h: 2.5, teintes: { poteau: [METAL, 0.7, 0.4], panneau: ["#d9a02b", 0, 0.45], bord: ["#f4ead2", 0, 0.5], horaires: ["#efe9dc", 0, 0.8] }, parts: (w, d, h) => [C("poteau", 0, h / 2, 0, 0.06, h, 0.06), S("bord", 0, h * 0.89, 0.02, w, h * 0.2, d * 0.3, 0.02), S("panneau", 0, h * 0.89, 0.03, w * 0.88, h * 0.17, d * 0.32, 0.02), B("bord", 0, h * 0.89, 0.056, w * 0.5, 0.05, 0.006), B("poteau", 0, h * 0.56, 0.03, w * 0.62, h * 0.24, 0.03), B("horaires", 0, h * 0.56, 0.048, w * 0.54, h * 0.21, 0.006), ...seq(5).map((i) => B("poteau", 0, h * (0.5 + 0.03 * i), 0.052, w * 0.42, 0.008, 0.004))] },
  { id: "abribus", famille: "dehors", w: 3, d: 1.3, h: 2.5, solid: false, teintes: { metal: ["#2f3b45", 0.6, 0.4], verre: ["#a9c9d9", 0, 0.05, 0, 0.3], toit: ["#d9a02b", 0, 0.5], affiche: ["#c8542f", 0, 0.8], neon: ["#fff1cf", 0, 0.5, 1] }, parts: (w, d, h) => {
    const n = many(w, 1, 1, 12);
    return [S("toit", 0, h - 0.05, 0, w, 0.1, d, 0.03), B("neon", 0, h - 0.11, -d * 0.1, w * 0.7, 0.03, 0.08), ...seq(n + 1).map((i) => B("metal", -w / 2 + 0.05 + ((w - 0.1) * i) / n, h / 2 - 0.05, -d / 2 + 0.06, 0.06, h - 0.1, 0.06)), B("verre", 0, h * 0.5, -d / 2 + 0.06, w - 0.12, h * 0.8, 0.015), B("metal", 0, h * 0.1, -d / 2 + 0.06, w - 0.1, 0.04, 0.04),
      B("metal", w / 2 - 0.05, h / 2 - 0.05, d * 0.2, 0.06, h - 0.1, 0.06), B("affiche", w / 2 - 0.05, h * 0.5, -d * 0.13, 0.04, h * 0.66, d * 0.52), B("metal", w / 2 - 0.05, h * 0.14, -d * 0.13, 0.06, 0.05, d * 0.6)];
  } },
  // A home's own, for a scan's categories and Maison's drawings: the sofa of Coulisses comes from a file, this one does not.
  { id: "canape", famille: "assises", w: 2.1, d: 0.92, h: 0.85, teintes: { tissu: ["#5f7480", 0, 0.95], pieds: [SOMBRE, 0, 0.6] }, parts: (w, d, h) => {
    const a = Math.min(0.2, w * 0.19), e = Math.min(w, d, h) * 0.07, n = many(w - 2 * a, 0.65, 1, 6), u = (w - 2 * a) / n;
    return [...legs("pieds", w * 0.95, d * 0.9, h * 0.13, 0.05), S("tissu", 0, h * 0.24, 0, w * 0.98, h * 0.24, d * 0.94, e), S("tissu", 0, h * 0.62, -d * 0.37, w * 0.97, h * 0.74, d * 0.24, e * 1.6), S("tissu", -w / 2 + a / 2, h * 0.42, 0.01, a, h * 0.42, d * 0.94, e * 1.4), S("tissu", w / 2 - a / 2, h * 0.42, 0.01, a, h * 0.42, d * 0.94, e * 1.4),
      ...seq(n).flatMap((i) => { const x = -w / 2 + a + u * (i + 0.5); return [S("tissu", x, h * 0.44, d * 0.1, u - 0.012, h * 0.18, d * 0.76, e), S("tissu", x, h * 0.7, -d * 0.2, u - 0.02, h * 0.42, d * 0.17, e * 1.2)]; })];
  } },
  { id: "television", famille: "meubles", w: 1.2, d: 0.08, h: 0.7, solid: false, teintes: { ecran: ["#101216", 0.2, 0.15], bord: ["#26282d", 0.3, 0.5] }, parts: (w, d, h) => [S("bord", 0, h / 2, 0, w, h, d * 0.9, 0.01), B("ecran", 0, h / 2, d * 0.45, w * 0.97, h * 0.95, d * 0.08)] },
  { id: "baignoire", famille: "meubles", w: 1.7, d: 0.78, h: 0.58, teintes: { email: ["#edede8", 0, 0.15], fond: ["#cfd6d8", 0, 0.2], metal: ["#c9ccd2", 0.9, 0.25] }, parts: (w, d, h) => {
    const t = Math.min(0.08, w / 6, d / 6);
    return [B("fond", 0, h * 0.2, 0, w - t, h * 0.4, d - t), S("email", 0, h / 2, d / 2 - t / 2, w, h, t, 0.03), S("email", 0, h / 2, -d / 2 + t / 2, w, h, t, 0.03), S("email", -w / 2 + t / 2, h / 2, 0, t, h, d, 0.03), S("email", w / 2 - t / 2, h / 2, 0, t, h, d, 0.03), C("metal", -w / 2 + t * 1.6, h + 0.05, 0, 0.03, 0.14, 0.03)];
  } },
  { id: "toilettes", famille: "meubles", w: 0.38, d: 0.68, h: 0.8, teintes: { email: ["#f1f1ec", 0, 0.15] }, parts: (w, d, h) => [S("email", 0, h * 0.72, -d * 0.38, w, h * 0.54, d * 0.24, 0.03), S("email", 0, h * 0.2, -d * 0.02, w * 0.6, h * 0.4, d * 0.6, 0.06), S("email", 0, h * 0.47, d * 0.1, w * 0.94, h * 0.12, d * 0.78, 0.05)] },
  { id: "machine", famille: "meubles", w: 0.6, d: 0.6, h: 0.85, teintes: { laque: ["#e9e9e6", 0.05, 0.35], porte: ["#3a4047", 0.3, 0.2], metal: ["#b9bdc4", 0.8, 0.3] }, parts: (w, d, h) => [S("laque", 0, h / 2, 0, w, h, d * 0.97, 0.02), B("metal", 0, h * 0.92, d * 0.485, w * 0.9, h * 0.08, 0.012), S("porte", 0, h * 0.46, d * 0.485, w * 0.72, h * 0.56, 0.02, 0.01), B("metal", 0, h * 0.8, d * 0.5, w * 0.6, 0.02, 0.03)] },
];
/** @type {Map<string, typeof OBJECTS[number]>} */
const BY_ID = new Map(OBJECTS.map((o) => [o.id, o]));
/** An object of this list, or null. @param {string} id */
export const objectOf = (id) => BY_ID.get(id) ?? null;

/** What an item's category is drawn as: the names a RoomPlan scan gives, and the apps' own. @type {Record<string, string>} */
export const USUAL = {
  chair: "chaise", sofa: "canape", bed: "lit", refrigerator: "refrigerateur", stove: "machine", oven: "machine", dishwasher: "machine", washerDryer: "machine",
  sink: "cuisine", toilet: "toilettes", bathtub: "baignoire", tableronde: "table-ronde", banc: "banc-simple", paroi: "panneau",
};
/**
 * How an item is drawn when nobody chose: by its category, else null, a plain box. A drawing without a height stays a mark on
 * the floor, and a low storage is a chest rather than a wardrobe.
 * @param {{ categorie?: string, h?: number }} o @returns {Look | null}
 */
export const usualLook = (o) => {
  const c = o.categorie ?? "", h = o.h ?? 0;
  if (c !== "tapis" && h < 0.05) return null;
  if (c === "storage") return { de: h < 1.2 ? "commode" : "armoire" };
  const id = USUAL[c] ?? c;
  return BY_ID.has(id) ? { de: id } : null;
};
/** What a material is drawn with. @param {Look} look @param {string} material @param {Any[] | undefined} usual [colour, metal, roughness, lit?, opacity?] */
export const materialOf = (look, material, usual = ["#a39a8f", 0, 0.85]) => {
  const finish = FINISHES[look.finis?.[material] ?? ""];
  return { color: look.teintes?.[material] ?? usual[0], metalness: finish ? finish[0] : usual[1], roughness: finish ? finish[1] : usual[2], lit: !!usual[3], opacity: usual[4] ?? 1 };
};
