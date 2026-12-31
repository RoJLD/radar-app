// Corps: the 3D human body the hub's apps share (ADR-2026-12-30-corps-common-body, corps/v1). One layer of one body
// (the muscles, the bones, the nerves…) is one JSON document: its pieces named, and their geometry packed in one base64
// string. Here: its check, its decoding into the arrays three.js takes (corps-view.js draws them), the index beside the
// layers (couches.json) and, from it, the credits a page must show and the gaps it must own up to. A browser module,
// plain JavaScript with its types in JSDoc, served as it is at /kit; Node runs it too, so an app's server checks a
// layer with the code its page draws it with.
//
// The layers' files are NOT in the kit: they are given on a condition (CC BY-SA 4.0) and weigh 13 MB, so they stay
// their own source and an app serves the ones it draws.
//
// Metres. x NEGATIVE is the body's right, y is up, z is forward. A file holds one half of anything symmetrical: a
// piece whose `r` is 1 is the right half, and its left half is that half mirrored in x.

export const FORMAT = "corps/v1";

/** Thrown by readBody and readIndex: what is wrong, in one sentence, with where it is. */
export class BodyError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "BodyError";
  }
}

/**
 * @typedef {{ n: string, en: string, v: number, f: number, r?: 1, g?: string, k?: string, d?: number, s?: string }} Part
 *   `n` the French name shown, `en` the stable id a rule is written on, `v` its points and `f` its triangle indices,
 *   `r: 1` the right half of a symmetrical piece, `g` its group, `k` the app's own key, `d` its depth (1 at the
 *   surface), `s` its source when it is not the layer's
 * @typedef {{ format?: string, unit: number, parts: Part[], data: string }} Body a layer's file: positions as int16
 *   over `unit`, then triangles as uint16, piece after piece, all base64
 * @typedef {{ source: string, licence: string, url?: string }} Credit
 * @typedef {{ couche: string, nom: string, corps: string, fichier: string, pieces: number, credits: Credit[],
 *   pieces_fichier?: number, manque?: Record<string, string[]>, note?: string }} Layer one layer of one body, as the
 *   index names it. `pieces` is what it draws as meant; `pieces_fichier`, where it differs, what the file really holds
 *   (an organ drawn whole beside its own segments, which an app draws one or the other of), and `note` says why
 * @typedef {{ version: string, format?: string, couches: Layer[] }} Index couches.json, beside the layers
 * @typedef {{ en: string, n: string, group: string | null, key: string | null, depth: number | null,
 *   source: string | null, mirrored: boolean, positions: Float32Array, index: Uint16Array }} Piece a piece decoded,
 *   ready for three.js: `positions` in metres, `index` its triangles, `mirrored` that its left half is this one
 *   mirrored in x
 */

const isObject = (/** @type {unknown} */ v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isName = (/** @type {unknown} */ v) => typeof v === "string" && v.trim() !== "";
const isCount = (/** @type {unknown} */ v) => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * A layer's file, checked. It keeps the fields it does not know, so a layer may gain one without this module moving.
 * @param {unknown} doc
 * @returns {Body}
 */
export function readBody(doc) {
  if (!isObject(doc)) throw new BodyError("a layer is a JSON object");
  const body = /** @type {Record<string, unknown>} */ (doc);
  if (body.format !== undefined && body.format !== FORMAT) throw new BodyError(`a layer's format is ${FORMAT}, not ${String(body.format)}`);
  if (typeof body.unit !== "number" || !(body.unit > 0)) throw new BodyError("unit is the number the int16 positions are divided by, above zero");
  if (typeof body.data !== "string") throw new BodyError("data is the pieces' geometry, base64");
  if (!Array.isArray(body.parts) || body.parts.length === 0) throw new BodyError("parts names at least one piece");
  body.parts.forEach((p, i) => {
    const where = `parts[${i}]`;
    if (!isObject(p)) throw new BodyError(`${where} is an object`);
    if (!isName(p.n)) throw new BodyError(`${where}.n is the piece's French name`);
    if (!isName(p.en)) throw new BodyError(`${where}.en is the piece's stable id`);
    if (!isCount(p.v) || p.v === 0) throw new BodyError(`${where}.v is its points, above zero`);
    if (!isCount(p.f) || p.f === 0 || p.f % 3 !== 0) throw new BodyError(`${where}.f is its triangle indices, a multiple of three`);
    if (p.r !== undefined && p.r !== 1) throw new BodyError(`${where}.r is 1 or absent`);
  });
  return /** @type {Body} */ (doc);
}

/** How many bytes a layer's pieces take: six per point, two per index. */
export const bytesOf = (/** @type {Body} */ body) => body.parts.reduce((n, p) => n + p.v * 6 + p.f * 2, 0);

/**
 * The parts of each id, in the layer's order. An id names a piece, and a layer may hold that piece in more than one
 * part (a ligament drawn in two), so a rule written on an id reaches every part of it.
 * @param {{ en: string }[]} parts
 * @returns {Map<string, { en: string }[]>}
 */
export function byId(parts) {
  /** @type {Map<string, { en: string }[]>} */
  const ids = new Map();
  for (const part of parts) {
    const kept = ids.get(part.en);
    if (kept) kept.push(part); else ids.set(part.en, [part]);
  }
  return ids;
}

/** How many pieces a layer draws: its parts, and once more each one whose left half is a mirror. */
export const piecesOf = (/** @type {Body} */ body) => body.parts.length + body.parts.filter((p) => p.r === 1).length;

const BASE64 = typeof atob === "function" ? (/** @type {string} */ s) => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  : (/** @type {string} */ s) => new Uint8Array(/** @type {{ from(s: string, e: string): Uint8Array }} */ (/** @type {unknown} */ (globalThis.Buffer)).from(s, "base64"));

/**
 * A layer's pieces, in the arrays three.js takes. The whole layer at once: its bytes are the size of a picture, and a
 * page that draws it draws all of it.
 * @param {Body} doc a layer, read or not: it is read here
 * @returns {{ unit: number, pieces: Piece[] }}
 */
export function decode(doc) {
  const body = readBody(doc);
  const bytes = BASE64(body.data);
  const want = bytesOf(body);
  if (bytes.length !== want) throw new BodyError(`data holds ${bytes.length} bytes, its pieces want ${want}: the file is cut or is not this one's`);
  const pieces = [];
  let at = 0;
  for (const p of body.parts) {
    const positions = new Float32Array(p.v * 3);
    const points = new Int16Array(bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + p.v * 6));
    for (let i = 0; i < positions.length; i++) positions[i] = (points[i] ?? 0) / body.unit;
    at += p.v * 6;
    const index = new Uint16Array(bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + p.f * 2));
    at += p.f * 2;
    for (const i of index) if (i >= p.v) throw new BodyError(`${p.en} points at a point it has not got: the file is not this one's`);
    pieces.push({ en: p.en, n: p.n, group: p.g ?? null, key: p.k ?? null, depth: p.d ?? null, source: p.s ?? null, mirrored: p.r === 1, positions, index });
  }
  return { unit: body.unit, pieces };
}

/**
 * The other half of a piece whose `mirrored` is true: x negated, and each triangle turned the other way so that it
 * still faces outward.
 * @param {Piece} piece
 * @returns {{ positions: Float32Array, index: Uint16Array }}
 */
export function mirrorX(piece) {
  const positions = Float32Array.from(piece.positions);
  for (let i = 0; i < positions.length; i += 3) positions[i] = -(positions[i] ?? 0);
  const index = Uint16Array.from(piece.index);
  for (let i = 0; i < index.length; i += 3) { const a = index[i] ?? 0; index[i] = index[i + 2] ?? 0; index[i + 2] = a; }
  return { positions, index };
}

// --- the index beside the layers ---

/**
 * couches.json, checked.
 * @param {unknown} doc
 * @returns {Index}
 */
export function readIndex(doc) {
  if (!isObject(doc)) throw new BodyError("the index is a JSON object");
  const index = /** @type {Record<string, unknown>} */ (doc);
  if (!isName(index.version)) throw new BodyError("version is the day the layers were made");
  if (!Array.isArray(index.couches) || index.couches.length === 0) throw new BodyError("couches names at least one layer");
  index.couches.forEach((l, i) => {
    const where = `couches[${i}]`;
    if (!isObject(l)) throw new BodyError(`${where} is an object`);
    for (const field of ["couche", "nom", "corps", "fichier"]) if (!isName(l[field])) throw new BodyError(`${where}.${field} is a name`);
    if (!isCount(l.pieces)) throw new BodyError(`${where}.pieces counts what it draws`);
    if (!Array.isArray(l.credits) || l.credits.length === 0) throw new BodyError(`${where}.credits names who made it: a page shows them, so a layer without them is not drawn`);
    l.credits.forEach((/** @type {unknown} */ credit, /** @type {number} */ j) => {
      const c = /** @type {Record<string, unknown>} */ (credit);
      if (!isObject(credit) || !isName(c.source) || !isName(c.licence)) throw new BodyError(`${where}.credits[${j}] has a source and a licence`);
    });
  });
  const files = new Set(index.couches.map((l) => l.fichier));
  if (files.size !== index.couches.length) throw new BodyError("two layers share one file");
  return /** @type {Index} */ (doc);
}

/** @typedef {string | { couche: string, corps: string }} LayerRef a layer's file, or its layer and body */
const refers = (/** @type {Layer} */ l, /** @type {LayerRef} */ ref) => (typeof ref === "string" ? l.fichier === ref : l.couche === ref.couche && l.corps === ref.corps);

/**
 * The layers the index has of one body, in its own order.
 * @param {Index} index
 * @param {string} corps
 * @returns {Layer[]}
 */
export const layersOf = (index, corps) => index.couches.filter((l) => l.corps === corps);

/** The bodies the index has, in its own order. */
export const bodiesOf = (/** @type {Index} */ index) => [...new Set(index.couches.map((l) => l.corps))];

/**
 * The layers named, each once, in the index's order. A name the index has not got is refused: a page that drew a layer
 * the index does not name would show no credit for it.
 * @param {Index} index
 * @param {LayerRef[]} loaded
 * @returns {Layer[]}
 */
export function found(index, loaded) {
  for (const ref of loaded) {
    if (!index.couches.some((l) => refers(l, ref))) throw new BodyError(`the index does not name the layer ${typeof ref === "string" ? ref : `${ref.couche} (${ref.corps})`}`);
  }
  return index.couches.filter((l) => loaded.some((ref) => refers(l, ref)));
}

/**
 * The credits of the layers a page has loaded, each once, in the index's order: what the licences ask it to show, and
 * nothing for a layer it did not draw.
 * @param {Index} index
 * @param {LayerRef[]} loaded
 * @returns {Credit[]}
 */
export function creditsOf(index, loaded) {
  /** @type {Map<string, Credit>} */
  const credits = new Map();
  for (const layer of found(index, loaded)) {
    for (const c of layer.credits) if (!credits.has(c.source)) credits.set(c.source, c);
  }
  return [...credits.values()];
}

/**
 * The licences the layers a page has loaded are given under, each once. CC BY-SA 4.0 among them holds the model: an
 * app published with such a layer keeps that licence for the model and says so.
 * @param {Index} index
 * @param {LayerRef[]} loaded
 * @returns {string[]}
 */
export const licencesOf = (index, loaded) => [...new Set(creditsOf(index, loaded).map((c) => c.licence))];

/**
 * What the layers a page has loaded are missing, by group, each name once: a page says it rather than letting a reader
 * believe a body is whole.
 * @param {Index} index
 * @param {LayerRef[]} loaded
 * @returns {Record<string, string[]>}
 */
export function missingOf(index, loaded) {
  /** @type {Record<string, string[]>} */
  const missing = {};
  for (const layer of found(index, loaded)) {
    for (const [group, names] of Object.entries(layer.manque ?? {})) {
      const kept = missing[group] ?? (missing[group] = []);
      for (const name of names) if (!kept.includes(name)) kept.push(name);
    }
  }
  return missing;
}
