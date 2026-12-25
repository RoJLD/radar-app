// Lieux: the places the hub's apps share (hub-apps ADR-2026-12-25-lieux-place-format; the format itself is brain's
// ADR of the same day, lieux/v1). A place is one JSON document: rooms, free walls, windows, doors and items. Here: its
// check, its geometry, its 3D model as data (three.js draws it, lieux-view.js), and its converters from and to Maison,
// which all this was taken out of. A browser module, plain JavaScript with its types in JSDoc, served as it is at /kit;
// Node runs it too, so an app's server checks a place with the code its page draws it with.
//
// Metres; x to the right, y DOWN the plan, z up from the floor. Angles are degrees, clockwise seen from above; at 0 an
// item's front faces the bottom of the plan. In the 3D scene the plan's y is z, and y is up.
import { bbox, isSimple, signedArea } from "./lieux-polygon.js";

export const FORMAT = "lieux/v1";

/** A window's sill and an opening's lintel, a wall's thickness, the ceiling's height, when the place gives none. */
export const SILL = 0.9;
export const LINTEL = 2.1;
export const WALL = 0.1;
export const CEILING = 2.5;
/** How far apart two rooms' walls may run and still be the two faces of one wall, which an opening cuts through. */
export const PARTY_WALL = 0.35;
/** An item with no height (a drawing's rectangle) is drawn as a mark on the floor. */
export const FLAT = 0.02;
/** An outline's vertices at most, and Maison's own limit. */
export const MAX_VERTICES = 200;
export const MAISON_VERTICES = 40;

export const SIDES = /** @type {const} */ (["n", "e", "s", "w"]);
const MAISON_USES = ["salon", "cuisine", "chambre", "bureau", "sdb", "entree", "autre"];

/**
 * @typedef {import("./lieux-polygon.js").Pt} Pt
 * @typedef {"n" | "e" | "s" | "w"} Side
 * @typedef {{ x: number, y: number, w: number, h: number, forme?: Pt[] | null }} Shape a rectangle (h runs along y), or
 *   the outline `forme`, whose box is then x, y, w, h
 * @typedef {Shape & { id: string, nom: string, usage?: string, hauteur?: number | null, murs?: boolean }} Room
 *   `murs: false`: a floor without walls of its own, a stage
 * @typedef {{ id: string, a: Pt, b: Pt, hauteur: number, epaisseur?: number | null }} FreeWall
 * @typedef {{ id: string, roomId?: string | null, wallId?: string | null, mur?: Side | null, arete?: number | null,
 *   pos: number, largeur: number, bas?: number | null, haut?: number | null }} Opening
 * @typedef {Opening & { kind: "porte" | "ouverture", nom?: string }} Door
 * @typedef {{ id: string, roomId?: string | null, nom: string, categorie: string, x: number, y: number, z?: number,
 *   w: number, d: number, h: number, angle: number }} Item its centre x, y; w across, d deep, h high
 * @typedef {{ format: string, id: string, nom: string, hauteur?: number | null, nord?: number | null,
 *   latitude?: number | null, public?: Side[] | null, rooms: Room[], walls: FreeWall[], windows: Opening[],
 *   doors: Door[], items: Item[], ext?: Record<string, unknown> }} Place
 */

// --- the check ---

/** A document that is not a place this kit reads: `code` is "version" for another version, else "shape". */
export class PlaceError extends Error {
  /** @param {string} message @param {"version" | "shape"} [code] */
  constructor(message, code = "shape") {
    super(message);
    this.name = "PlaceError";
    this.code = code;
  }
}

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {v is number} */
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

/** @param {boolean} ok @param {string} where @param {string} what */
function must(ok, where, what) {
  if (!ok) throw new PlaceError(`${where}: ${what}`);
}

/** @param {Record<string, any>} o @param {string} where @param {string[]} keys @param {(n: number) => boolean} [ok] @param {string} [what] */
function numbers(o, where, keys, ok = () => true, what = "a number") {
  for (const k of keys) must(isNumber(o[k]) && ok(o[k]), `${where}.${k}`, `not ${what}`);
}

/** The same for fields that may be left out, or null. @param {Record<string, any>} o @param {string} where @param {string[]} keys @param {(n: number) => boolean} [ok] @param {string} [what] */
function optional(o, where, keys, ok, what) {
  numbers(o, where, keys.filter((k) => o[k] !== undefined && o[k] !== null), ok, what);
}

/** @param {number} n */
const positive = (n) => n > 0;
/** @param {number} n */
const notNegative = (n) => n >= 0;

/** @param {unknown} p @returns {p is Pt} */
const isPoint = (p) => Array.isArray(p) && p.length === 2 && isNumber(p[0]) && isNumber(p[1]);

/**
 * A document read as a place, or a PlaceError that says where it is wrong. Nothing is dropped: a field this kit does not
 * know stays, on the place and on each of its objects; a list left out comes back empty. The document is not changed.
 * @param {unknown} doc
 * @returns {Place}
 */
export function readPlace(doc) {
  if (!isObject(doc)) throw new PlaceError("place: not an object");
  if (doc.format !== FORMAT) throw new PlaceError(`place.format: ${JSON.stringify(doc.format)}, this kit reads ${FORMAT}`, "version");
  must(typeof doc.id === "string" && doc.id !== "", "place.id", "not a text");
  must(typeof doc.nom === "string", "place.nom", "not a text");
  optional(doc, "place", ["hauteur"], positive, "a height above 0");
  optional(doc, "place", ["nord", "latitude"]);
  if (doc.public !== undefined && doc.public !== null)
    must(Array.isArray(doc.public) && doc.public.every((s) => SIDES.includes(s)), "place.public", "not a list of n, e, s, w");
  if (doc.ext !== undefined) must(isObject(doc.ext), "place.ext", "not an object");

  /** @param {string} key @param {(o: Record<string, any>, where: string) => void} check */
  const list = (key, check) => {
    const rows = doc[key] ?? [];
    must(Array.isArray(rows), `place.${key}`, "not a list");
    const ids = new Map();
    rows.forEach((/** @type {unknown} */ o, /** @type {number} */ i) => {
      const where = `place.${key}[${i}]`;
      if (!isObject(o)) throw new PlaceError(`${where}: not an object`);
      must(typeof o.id === "string" && o.id !== "", `${where}.id`, "not a text");
      must(!ids.has(o.id), `${where}.id`, `${o.id} is taken twice`);
      ids.set(o.id, o);
      check(o, where);
    });
    return { rows: [...rows], ids };
  };

  const rooms = list("rooms", (r, where) => {
    must(typeof r.nom === "string", `${where}.nom`, "not a text");
    if (r.usage !== undefined) must(typeof r.usage === "string", `${where}.usage`, "not a text");
    numbers(r, where, ["x", "y"]);
    numbers(r, where, ["w", "h"], positive, "a length above 0");
    optional(r, where, ["hauteur"], positive, "a height above 0");
    if (r.murs !== undefined) must(typeof r.murs === "boolean", `${where}.murs`, "not true or false");
    if (r.forme === undefined || r.forme === null) return;
    must(Array.isArray(r.forme) && r.forme.every(isPoint), `${where}.forme`, "not a list of [x, y]");
    must(r.forme.length >= 3 && r.forme.length <= MAX_VERTICES, `${where}.forme`, `not 3 to ${MAX_VERTICES} points`);
    must(isSimple(r.forme), `${where}.forme`, "an outline that crosses or repeats itself");
    const box = bbox(r.forme);
    must(/** @type {const} */ (["x", "y", "w", "h"]).every((k) => Math.abs(box[k] - r[k]) < 0.01), where, "x, y, w, h are not the box of its outline");
  });
  const walls = list("walls", (w, where) => {
    must(isPoint(w.a) && isPoint(w.b), where, "a and b are not [x, y]");
    must(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > 0, where, "a wall with no length");
    numbers(w, where, ["hauteur"], positive, "a height above 0");
    optional(w, where, ["epaisseur"], positive, "a thickness above 0");
  });
  /** @param {Record<string, any>} o @param {string} where @param {number} floor the bottom when the opening gives none */
  const opening = (o, where, floor) => {
    const room = rooms.ids.get(o.roomId), wall = walls.ids.get(o.wallId);
    must(!!room !== !!wall && (o.roomId ?? null) === (room?.id ?? null) && (o.wallId ?? null) === (wall?.id ?? null), where, "not on one room or one free wall of the place");
    if (room) must(SIDES.includes(o.mur), `${where}.mur`, "not n, e, s or w");
    optional(o, where, ["arete"], (n) => Number.isInteger(n) && n >= 0 && (!room || !isPolygon(room) || n < room.forme.length), "an edge of its room");
    numbers(o, where, ["pos"], (n) => n >= 0 && n <= 1, "between 0 and 1");
    numbers(o, where, ["largeur"], positive, "a width above 0");
    optional(o, where, ["bas", "haut"], notNegative, "a height from the floor");
    must((o.haut ?? LINTEL) > (o.bas ?? floor), where, "its top is not above its bottom");
  };
  const windows = list("windows", (w, where) => opening(w, where, SILL));
  const doors = list("doors", (d, where) => {
    opening(d, where, 0);
    must(d.kind === "porte" || d.kind === "ouverture", `${where}.kind`, "not porte or ouverture");
  });
  const items = list("items", (o, where) => {
    must(typeof o.nom === "string" && typeof o.categorie === "string", where, "nom and categorie are not texts");
    if (o.roomId !== undefined && o.roomId !== null) must(rooms.ids.has(o.roomId), `${where}.roomId`, "not a room of the place");
    numbers(o, where, ["x", "y", "angle"]);
    optional(o, where, ["z"]);
    numbers(o, where, ["w", "d"], positive, "a length above 0");
    numbers(o, where, ["h"], notNegative, "a height");
  });
  return /** @type {Place} */ (/** @type {unknown} */ ({ ...doc, rooms: rooms.rows, walls: walls.rows, windows: windows.rows, doors: doors.rows, items: items.rows }));
}

// --- the geometry of a room's walls ---

/** Whether a room is drawn from an outline. @param {Shape} r */
export const isPolygon = (r) => Array.isArray(r.forme) && r.forme.length >= 3;

/**
 * A room's outline: its polygon, or its rectangle's corners from the top left, clockwise on the screen.
 * @param {Shape} r
 * @returns {Pt[]}
 */
export function outline(r) {
  if (isPolygon(r)) return /** @type {Pt[]} */ (r.forme);
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
}

/**
 * A plan vector's bearing in the plan's frame: up (−y) is 0°, right (+x) 90°.
 * @param {number} vx
 * @param {number} vy
 */
export const bearingOf = (vx, vy) => ((Math.atan2(vx, -vy) * 180) / Math.PI + 360) % 360;

/**
 * The side nearest a bearing in the plan's frame.
 * @param {number} bearing
 * @returns {Side}
 */
export const wallNear = (bearing) => /** @type {Side} */ (SIDES[Math.round((((bearing % 360) + 360) % 360) / 90) % 4]);

/**
 * @typedef {{ i: number, a: Pt, b: Pt, len: number, normal: number, mur: Side }} Wall a room's wall: its index, its ends,
 *   its length, its outward normal as a bearing in the plan's frame (its top is 0°) and its nearest side
 */

/**
 * A room's walls. A rectangle has four, `n`, `e`, `s`, `w`, each running left to right or top to bottom, which an
 * opening's `pos` counts along; a polygon has one per edge, edge i from vertex i to vertex i + 1.
 * @param {Shape} r
 * @returns {Wall[]}
 */
export function walls(r) {
  /** @param {number} i @param {Pt} a @param {Pt} b @param {number} normal @returns {Wall} */
  const wall = (i, a, b, normal) => ({ i, a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]), normal, mur: wallNear(normal) });
  if (!isPolygon(r)) {
    const x1 = r.x + r.w, y1 = r.y + r.h;
    return [wall(0, [r.x, r.y], [x1, r.y], 0), wall(1, [x1, r.y], [x1, y1], 90), wall(2, [r.x, y1], [x1, y1], 180), wall(3, [r.x, r.y], [r.x, y1], 270)];
  }
  const pts = /** @type {Pt[]} */ (r.forme), cw = signedArea(pts) > 0;
  return pts.map((a, i) => {
    const b = /** @type {Pt} */ (pts[(i + 1) % pts.length]), dx = b[0] - a[0], dy = b[1] - a[1];
    // clockwise on the screen, the outside lies to the left of the way: (dy, −dx)
    return wall(i, a, b, cw ? bearingOf(dy, -dx) : bearingOf(-dy, dx));
  });
}

/**
 * The wall an opening stands on: its edge in a polygon room (edge 0 when it names none), its `mur` in a rectangle.
 * @param {Shape} r
 * @param {{ mur?: Side | null, arete?: number | null }} o
 * @returns {Wall}
 */
export function wallOf(r, o) {
  const ws = walls(r);
  if (isPolygon(r)) return /** @type {Wall} */ (ws[o.arete ?? 0] ?? ws[0]);
  return /** @type {Wall} */ (ws[SIDES.indexOf(/** @type {Side} */ (o.mur))] ?? ws[1]);
}

/**
 * An opening's middle on its room's wall: `pos` of the way along it.
 * @param {Shape} r
 * @param {{ mur?: Side | null, arete?: number | null, pos: number }} o
 * @returns {{ x: number, y: number }}
 */
export function openingCenter(r, o) {
  const { a, b } = wallOf(r, o);
  return { x: a[0] + (b[0] - a[0]) * o.pos, y: a[1] + (b[1] - a[1]) * o.pos };
}

// --- the 3D model, as data ---

/**
 * @typedef {{ from: number, to: number, bas: number, haut: number, fill: "glass" | "door" | null }} Gap a hole in a wall,
 *   from and to in metres along it; `fill` is what stands in it, null for nothing
 * @typedef {{ kind: "wall" | "glass" | "door", x: number, y: number, z: number, sx: number, sy: number, sz: number,
 *   ry: number, roomId: string | null, wallId: string | null, mur: Side | null, arete: number | null }} Box `ry` turns the
 *   box about the vertical (radians, three.js' rotation.y): 0 along x or z, the wall's angle for a slanted one
 * @typedef {{ roomId: string, usage: string, x: number, z: number, sx: number, sz: number, points: Pt[] | null,
 *   height: number, walled: boolean }} Floor a polygon's floor has its outline in `points` (x, z)
 * @typedef {{ itemId: string, categorie: string, nom: string, x: number, y: number, z: number, sx: number, sy: number,
 *   sz: number, ry: number }} ItemBox
 */

/**
 * The boxes of one wall from `a` to `b`: full height between the holes; at each hole what is left of the wall under and
 * over it, and what fills it. Holes are clipped to the wall, and two that overlap are one hole.
 * @param {{ a: Pt, b: Pt }} wall
 * @param {Gap[]} gaps
 * @param {number} H the wall's height
 * @param {{ roomId?: string | null, wallId?: string | null, mur?: Side | null, arete?: number | null, thickness?: number }} [of]
 * @returns {Box[]}
 */
export function wallBoxes(wall, gaps, H, of = {}) {
  const [ax, az] = wall.a, dx = wall.b[0] - ax, dz = wall.b[1] - az, L = Math.hypot(dx, dz);
  const alongX = Math.abs(dz) < 1e-9, alongZ = Math.abs(dx) < 1e-9, thick = of.thickness ?? WALL;
  const holes = gaps
    .map((g) => ({ ...g, from: Math.max(0, g.from), to: Math.min(L, g.to), bas: Math.max(0, g.bas), haut: Math.min(H, g.haut) }))
    .filter((g) => g.to - g.from >= 0.01 && g.haut - g.bas >= 0.01);
  /** @type {Box[]} */
  const out = [];
  /** @param {number} a @param {number} c @param {number} y0 @param {number} y1 @param {Box["kind"]} kind */
  const add = (a, c, y0, y1, kind) => {
    if (c - a < 0.01 || y1 - y0 < 0.01) return;
    const t = (a + c) / 2 / L, len = c - a, deep = kind === "door" ? thick / 2 : thick;
    const at = { kind, x: ax + dx * t, y: (y0 + y1) / 2, z: az + dz * t, sy: y1 - y0 };
    const from = { roomId: of.roomId ?? null, wallId: of.wallId ?? null, mur: of.mur ?? null, arete: of.arete ?? null };
    if (alongZ) out.push({ ...at, sx: deep, sz: len, ry: 0, ...from });
    else out.push({ ...at, sx: len, sz: deep, ry: alongX ? 0 : -Math.atan2(dz, dx), ...from });
  };
  const cuts = [...new Set([0, L, ...holes.flatMap((g) => [g.from, g.to])])].sort((p, q) => p - q);
  let solid = 0; // where the wall at full height, not drawn yet, starts
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = /** @type {number} */ (cuts[i]), c = /** @type {number} */ (cuts[i + 1]);
    const here = holes.filter((g) => g.from < c && g.to > a).sort((p, q) => p.bas - q.bas);
    if (!here.length) continue;
    add(solid, a, 0, H, "wall");
    solid = c;
    let y = 0;
    for (const g of here) { add(a, c, y, g.bas, "wall"); y = Math.max(y, g.haut); }
    add(a, c, y, H, "wall");
    let filled = 0;
    for (const g of here) { if (g.fill) { add(a, c, Math.max(filled, g.bas), g.haut, g.fill); filled = Math.max(filled, g.haut); } }
  }
  add(solid, L, 0, H, "wall");
  return out;
}

/** An opening as a hole in its wall. @param {Opening} o @param {number} len @param {"glass" | "door" | null} fill @returns {Gap} */
function gapOf(o, len, fill) {
  const at = o.pos * len;
  return { from: at - o.largeur / 2, to: at + o.largeur / 2, bas: o.bas ?? (fill === "glass" ? SILL : 0), haut: o.haut ?? LINTEL, fill };
}

/**
 * A hole of one wall seen from the wall of the room behind it: the same place along the other wall, with nothing in it
 * (its own wall draws the door), or null when the two are not the faces of one wall.
 * @param {{ a: Pt, b: Pt, len: number }} wall the hole's
 * @param {Gap} g
 * @param {{ a: Pt, b: Pt, len: number }} other
 * @returns {Gap | null}
 */
function through(wall, g, other) {
  const ux = (other.b[0] - other.a[0]) / other.len, uy = (other.b[1] - other.a[1]) / other.len;
  const vx = (wall.b[0] - wall.a[0]) / wall.len, vy = (wall.b[1] - wall.a[1]) / wall.len;
  if (Math.abs(ux * vy - uy * vx) > 0.02) return null;
  const mid = (g.from + g.to) / 2, px = wall.a[0] + vx * mid - other.a[0], py = wall.a[1] + vy * mid - other.a[1];
  if (Math.abs(px * uy - py * ux) > PARTY_WALL) return null;
  const at = px * ux + py * uy, half = (g.to - g.from) / 2;
  return at + half <= 0 || at - half >= other.len ? null : { ...g, from: at - half, to: at + half, fill: null };
}

/**
 * The box around what a place holds, or null when it is empty.
 * @param {Pick<Place, "rooms" | "walls" | "items">} place
 * @returns {{ x0: number, y0: number, x1: number, y1: number } | null}
 */
export function placeBounds(place) {
  /** @type {Pt[]} */
  const pts = [];
  for (const r of place.rooms) pts.push([r.x, r.y], [r.x + r.w, r.y + r.h]);
  for (const w of place.walls) pts.push(w.a, w.b);
  for (const o of place.items) { const half = Math.hypot(o.w, o.d) / 2; pts.push([o.x - half, o.y - half], [o.x + half, o.y + half]); }
  if (!pts.length) return null;
  const b = bbox(pts);
  return { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
}

/**
 * A place's 3D model as data, tested without WebGL: its floors, its walls cut by their openings (an opening between two
 * rooms goes through the wall of each), its items as boxes at their own size, its centre and its extent.
 * @param {Place} place
 */
export function buildModel(place) {
  const ceiling = place.hauteur ?? CEILING;
  /** @type {Floor[]} */
  const floors = place.rooms.map((r) => ({ roomId: r.id, usage: r.usage ?? "autre", x: r.x + r.w / 2, z: r.y + r.h / 2, sx: r.w, sz: r.h,
    points: isPolygon(r) ? outline(r).map((p) => /** @type {Pt} */ ([p[0], p[1]])) : null, height: r.hauteur ?? ceiling, walled: r.murs !== false }));
  const faces = place.rooms.flatMap((r) => (r.murs === false ? [] : walls(r).map((wall) => ({ r, wall, gaps: /** @type {Gap[]} */ ([]) }))));
  const free = place.walls.map((w) => ({ w, len: Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), gaps: /** @type {Gap[]} */ ([]) }));
  /** @param {Opening} o @param {"glass" | "door" | null} fill */
  const open = (o, fill) => {
    const flat = free.find((f) => f.w.id === o.wallId);
    if (flat) { flat.gaps.push(gapOf(o, flat.len, fill)); return; }
    const room = place.rooms.find((r) => r.id === o.roomId);
    const own = room && faces.find((f) => f.r === room && f.wall.i === wallOf(room, o).i);
    if (!own) return; // a way in on a floor without walls
    const g = gapOf(o, own.wall.len, fill);
    own.gaps.push(g);
    for (const f of faces) {
      const behind = f.r === room ? null : through(own.wall, g, f.wall);
      if (behind) f.gaps.push(behind);
    }
  };
  for (const w of place.windows) open(w, "glass");
  for (const d of place.doors) open(d, d.kind === "porte" ? "door" : null);
  const boxes = [
    ...faces.flatMap(({ r, wall, gaps }) => wallBoxes(wall, gaps, r.hauteur ?? ceiling, { roomId: r.id, mur: wall.mur, arete: isPolygon(r) ? wall.i : null })),
    ...free.flatMap(({ w, gaps }) => wallBoxes(w, gaps, w.hauteur, { wallId: w.id, thickness: w.epaisseur ?? WALL })),
  ];
  /** @type {ItemBox[]} */
  const items = place.items.map((o) => {
    const sy = Math.max(FLAT, o.h);
    return { itemId: o.id, categorie: o.categorie, nom: o.nom, x: o.x, y: (o.z ?? 0) + sy / 2, z: o.y, sx: o.w, sy, sz: o.d, ry: o.angle ? (-o.angle * Math.PI) / 180 : 0 };
  });
  const b = placeBounds(place) ?? { x0: 0, y0: 0, x1: 8, y1: 6 };
  return { floors, boxes, items, height: ceiling, center: { x: (b.x0 + b.x1) / 2, z: (b.y0 + b.y1) / 2 }, size: Math.max(b.x1 - b.x0, b.y1 - b.y0) };
}

// --- Maison, there and back ---

/** Some fields of an object, those it has. @param {Record<string, any>} o @param {string[]} keys @returns {any} */
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

const ROOM = ["id", "nom", "usage", "x", "y", "w", "h", "forme"];
const OPENING = ["id", "roomId", "mur", "arete", "pos", "largeur"];
const ITEM = ["id", "roomId", "nom", "categorie", "x", "y", "w", "d", "h", "angle"];

/**
 * @typedef {{ rooms: Record<string, any>[], windows: Record<string, any>[], doors?: Record<string, any>[],
 *   furniture?: Record<string, any>[] }} MaisonPlan
 */

/**
 * Maison's plan as a place. Its zones, its appliances and its windows' obstacles stay in Maison.
 * @param {MaisonPlan} plan
 * @param {{ hauteur?: number | null, nord?: number | null, latitude?: number | null }} home
 * @param {{ id: string, nom: string }} as
 * @returns {Place}
 */
export function fromMaison(plan, home, { id, nom }) {
  return {
    format: FORMAT, id, nom,
    hauteur: home.hauteur && home.hauteur > 0 ? home.hauteur : CEILING,
    ...pick(home, ["nord", "latitude"]),
    rooms: plan.rooms.map((r) => pick(r, ROOM)),
    walls: [],
    windows: plan.windows.map((w) => pick(w, OPENING)),
    doors: (plan.doors ?? []).map((d) => pick(d, [...OPENING, "kind"])),
    items: (plan.furniture ?? []).map((f) => pick(f, ITEM)),
  };
}

/**
 * A place as Maison's plan, and `lost`: each thing Maison has no room for, named rather than dropped in silence (`field`
 * null: the whole object). The page shows it before anything is saved.
 * @param {Place} place
 * @returns {{ plan: { rooms: any[], windows: any[], doors: any[], furniture: any[] }, home: Record<string, number>,
 *   lost: { list: string, id: string, field: string | null }[] }}
 */
export function toMaison(place) {
  /** @type {{ list: string, id: string, field: string | null }[]} */
  const lost = [];
  /** Every field given that Maison does not keep. @param {string} list @param {Record<string, any>} o @param {string[]} kept */
  const leave = (list, o, kept) => {
    for (const k of Object.keys(o)) if (!kept.includes(k) && o[k] !== undefined && o[k] !== null) lost.push({ list, id: o.id, field: k });
  };
  leave("place", place, ["format", "id", "nom", "hauteur", "nord", "latitude", "rooms", "walls", "windows", "doors", "items"]);

  const rooms = place.rooms.flatMap((r) => {
    if (isPolygon(r) && /** @type {Pt[]} */ (r.forme).length > MAISON_VERTICES) { lost.push({ list: "rooms", id: r.id, field: null }); return []; }
    leave("rooms", r, r.murs === true ? [...ROOM, "murs"] : ROOM);
    const known = MAISON_USES.includes(r.usage ?? "autre");
    if (!known) lost.push({ list: "rooms", id: r.id, field: "usage" });
    return [{ ...pick(r, ROOM), usage: known ? (r.usage ?? "autre") : "autre" }];
  });
  const kept = new Set(rooms.map((r) => r.id));
  for (const w of place.walls) lost.push({ list: "walls", id: w.id, field: null });
  /** @param {string} list @param {Record<string, any>[]} rows @param {string[]} fields */
  const inRooms = (list, rows, fields) => rows.flatMap((o) => {
    if (!kept.has(o.roomId)) { lost.push({ list, id: o.id, field: null }); return []; }
    leave(list, o, o.z === 0 ? [...fields, "z"] : fields);
    return [pick(o, fields)];
  });
  return {
    plan: {
      rooms,
      windows: inRooms("windows", place.windows, OPENING),
      doors: inRooms("doors", place.doors, [...OPENING, "kind"]),
      furniture: inRooms("items", place.items, ITEM),
    },
    home: pick(place, ["hauteur", "nord", "latitude"].filter((k) => /** @type {any} */ (place)[k] !== null)),
    lost,
  };
}
