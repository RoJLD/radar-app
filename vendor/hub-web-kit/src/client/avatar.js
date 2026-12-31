// An avatar: a body, what it wears, and the outfits one likes. Pure: no screen, no storage, no import, so the page and the
// server read it with this same file. How it is drawn, and which hair or gestures exist, is characters-core.js's.
//
// avatar/v0, a TRIAL format (« v0 »: it may still change):
//   { format, corps, tenue, tenues: [{ id, nom, tenue }] }
//   corps: { taille, corpulence, hanches, peau, cheveux: { forme, couleur }, aide, porte, traits? }    the person: stays when the outfit changes
//   traits: { age, genre, muscle, gras, yeux, visage: { "nez-large": -1 to 1, … } }, each one optional: the body of person.js (characters-core.js)
//   tenue: { haut, bas: { forme, couleur }, chaussures, porte }                                what is put on and taken off
// corps + tenue is a whole look, as `lookOf` gives it: `allureOf` and `apart` go from one to the other, nothing is lost.
// It belongs to the person. Not to a scene, a show or a world: going back to an old version of one does not change one's clothes.
// What is refused is said in French, as a person may read it.

/** @typedef {any} Any */
/** @typedef {{ forme: string, couleur: string }} Formed */
/** @typedef {{ age?: number, genre?: number, muscle?: number, gras?: number, yeux?: string, visage?: Record<string, number> }} Traits */
/** @typedef {{ taille: number, corpulence: number, hanches: number, peau: string, cheveux: Formed, aide: string | null, porte: string[], traits?: Traits }} Corps */
/** @typedef {{ haut: string, bas: Formed, chaussures: string, porte: string[] }} Tenue */
/** @typedef {{ id: string, nom: string, tenue: Tenue }} Kept */
/** @typedef {{ format: string, corps: Corps, tenue: Tenue, tenues: Kept[] }} Avatar */

export const FORMAT = "avatar/v0";
export const MAX_TENUES = 40;
/** What is worn but is the person's own; the rest of `porte` (a hat) goes with the outfit. */
const OWN = ["lunettes", "barbe", "moustache"];
/** The eyes' height for one metre of person: 1.62 m for a person of 1.72 m. Seated in a wheelchair: a share of it. */
const EYES = 1.62 / 1.72, SEATED = 0.76;

export class AvatarError extends Error {
  /** @param {string} message */
  constructor(message) { super(message); this.name = "AvatarError"; }
}
/** @type {(ok: boolean, where: string, what: string) => void} */
const must = (ok, where, what) => { if (!ok) throw new AvatarError(`${where} : ${what}`); };
const isObject = (/** @type {Any} */ v) => typeof v === "object" && v !== null && !Array.isArray(v), isText = (/** @type {Any} */ v, /** @type {number} */ max) => typeof v === "string" && v.trim() !== "" && v.length <= max;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/, RGB = /^#[0-9a-f]{6}$/i;
/** @typedef {(v: Any, at: string) => Any} Reader */
/** @type {Reader} */
const colour = (v, at) => { must(typeof v === "string" && RGB.test(v), at, "une couleur est attendue"); return v.toLowerCase(); };
/** @type {Reader} */
const word = (v, at) => { must(typeof v === "string" && NAME.test(v), at, "un nom est attendu"); return v; };
/** @type {(v: Any, lo: number, hi: number, at: string) => number} */
const number = (v, lo, hi, at) => { must(typeof v === "number" && v >= lo && v <= hi, at, `entre ${lo} et ${hi}`); return v; };
/** @type {Reader} */
const words = (v, at) => { must(Array.isArray(v) && v.length <= 12, at, "une liste est attendue"); return v.map((/** @type {Any} */ x) => word(x, at)); };
/** @type {Reader} */
const formed = (v, at) => { must(isObject(v), at, "manque"); return { forme: word(v.forme, `${at}.forme`), couleur: colour(v.couleur, `${at}.couleur`) }; };

/** The traits that are said, each in its bounds. A detail of the face has a name and a number; one this kit does not know is kept. @param {Any} t @returns {Traits} */
function readTraits(t) {
  must(isObject(t), "corps.traits", "n'est pas un objet");
  /** @type {Traits} */
  const out = {}, said = (/** @type {string} */ k) => t[k] !== undefined;
  if (said("age")) out.age = number(t.age, 10, 80, "corps.traits.age");
  if (said("genre")) out.genre = number(t.genre, 0, 1, "corps.traits.genre");
  if (said("muscle")) out.muscle = number(t.muscle, 0, 1, "corps.traits.muscle");
  if (said("gras")) out.gras = number(t.gras, 0, 1, "corps.traits.gras");
  if (said("yeux")) out.yeux = colour(t.yeux, "corps.traits.yeux");
  if (said("visage")) {
    must(isObject(t.visage) && Object.keys(t.visage).length <= 60, "corps.traits.visage", "60 détails au plus");
    out.visage = Object.fromEntries(Object.entries(t.visage).map(([k, v]) => [word(k, "corps.traits.visage"), number(v, -1, 1, `corps.traits.visage.${k}`)]));
  }
  return out;
}
/** @param {Any} c @returns {Corps} */
function readCorps(c) {
  must(isObject(c), "corps", "manque");
  return { taille: number(c.taille, 0.9, 2.1, "corps.taille"), corpulence: number(c.corpulence, 0, 1, "corps.corpulence"), hanches: number(c.hanches, 0, 1, "corps.hanches"), peau: colour(c.peau, "corps.peau"),
    cheveux: formed(c.cheveux, "corps.cheveux"), aide: c.aide === null || c.aide === undefined ? null : word(c.aide, "corps.aide"), porte: words(c.porte, "corps.porte"),
    ...(c.traits === undefined || c.traits === null ? {} : { traits: readTraits(c.traits) }) };
}
/** @param {Any} t @param {string} at @returns {Tenue} */
function readTenue(t, at) {
  must(isObject(t), at, "manque");
  return { haut: colour(t.haut, `${at}.haut`), bas: formed(t.bas, `${at}.bas`), chaussures: colour(t.chaussures, `${at}.chaussures`), porte: words(t.porte, `${at}.porte`) };
}
/** A document read as an avatar, or an AvatarError that says where it is wrong. @param {Any} doc @returns {Avatar} */
export function readAvatar(doc) {
  must(isObject(doc), "avatar", "n'est pas un objet"); must(doc.format === FORMAT, "avatar.format", `${JSON.stringify(doc.format)}, attendu ${FORMAT}`);
  must(Array.isArray(doc.tenues) && doc.tenues.length <= MAX_TENUES, "avatar.tenues", `une liste de ${MAX_TENUES} au plus`);
  const seen = new Set();
  const tenues = doc.tenues.map((/** @type {Any} */ x, /** @type {number} */ i) => {
    const at = `tenues[${i}]`; must(isObject(x), at, "n'est pas un objet"); const id = word(x.id, `${at}.id`);
    must(!seen.has(id), `${at}.id`, `${id} est pris deux fois`); seen.add(id); must(isText(x.nom, 60), `${at}.nom`, "un nom de 60 lettres au plus est attendu");
    return { id, nom: x.nom.trim(), tenue: readTenue(x.tenue, `${at}.tenue`) };
  });
  return { format: FORMAT, corps: readCorps(doc.corps), tenue: readTenue(doc.tenue, "tenue"), tenues };
}

/** A whole look (`lookOf`), cut in two: the person, and what they wear. @param {Any} look @returns {{ corps: Corps, tenue: Tenue }} */
export function apart(look) {
  const { haut, bas, chaussures, porte, ...rest } = look;
  return { corps: { ...rest, cheveux: { ...rest.cheveux }, porte: porte.filter((/** @type {string} */ x) => OWN.includes(x)) }, tenue: { haut, bas: { ...bas }, chaussures, porte: porte.filter((/** @type {string} */ x) => !OWN.includes(x)) } };
}
/** The same look, whole again. @param {{ corps: Corps, tenue: Tenue }} avatar @returns {Any} */
export function allureOf({ corps, tenue }) {
  const { aide, ...own } = corps;
  return { ...own, cheveux: { ...corps.cheveux }, ...tenue, bas: { ...tenue.bas }, porte: [...corps.porte, ...tenue.porte], ...(aide ? { aide } : {}) };
}
/** @type {(a: Tenue, b: Tenue) => boolean} */
const same = (a, b) => a.haut === b.haut && a.chaussures === b.chaussures && a.bas.forme === b.bas.forme && a.bas.couleur === b.bas.couleur && [...a.porte].sort().join() === [...b.porte].sort().join();
/** The favourite that is being worn, or null. @param {Avatar} avatar */
export const wornOf = (avatar) => avatar.tenues.find((x) => same(x.tenue, avatar.tenue)) ?? null;
/** What is worn, kept under a name; the same name again replaces it. @param {Avatar} avatar @param {unknown} nom */
export function keepTenue(avatar, nom) {
  const name = String(nom ?? "").trim(); must(isText(name, 60), "tenue", "donne-lui un nom, de 60 lettres au plus");
  const old = avatar.tenues.find((x) => x.nom.toLowerCase() === name.toLowerCase());
  if (old) return readAvatar({ ...avatar, tenues: avatar.tenues.map((x) => (x === old ? { ...x, nom: name, tenue: avatar.tenue } : x)) });
  let n = 1; while (avatar.tenues.some((x) => x.id === `tenue-${n}`)) n += 1;
  return readAvatar({ ...avatar, tenues: [...avatar.tenues, { id: `tenue-${n}`, nom: name, tenue: avatar.tenue }] });
}
/** @param {Avatar} avatar @param {string} id @returns {Avatar} */
export const wearTenue = (avatar, id) => { const x = avatar.tenues.find((t) => t.id === id); return x ? { ...avatar, tenue: structuredClone(x.tenue) } : avatar; };
/** @param {Avatar} avatar @param {string} id @returns {Avatar} */
export const dropTenue = (avatar, id) => ({ ...avatar, tenues: avatar.tenues.filter((x) => x.id !== id) });
/** Where one's eyes are, in metres above the ground. @param {Pick<Corps, "taille" | "aide">} corps */
export const eyesOf = (corps) => corps.taille * EYES * (corps.aide === "fauteuil" ? SEATED : 1);
