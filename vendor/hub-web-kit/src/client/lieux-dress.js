// Lieux dressed, the part without a screen (hub-apps ADR-2026-12-25-lieux-dressed-view), taken from Coulisses' La Générale
// (web/rendu-core.js): the side walls and the curtains of a stage that says nothing, which walls the audience looks
// through, what the walls and the floor are painted, the light of each mood and which things give light. Nothing here is
// written in the place: it is only how it is drawn. Served as it is at /kit.
import { bbox } from "./lieux-polygon.js";
import { CEILING, isPolygon, openingCenter, outline, PARTY_WALL, walls } from "./lieux.js";

/**
 * How one place is drawn, given by the app, each field alone (Coulisses keeps its own under `ext.coulisses`):
 *   `mur`, `porte`: the walls' and the doors' colour, "#rrggbb"; `sol`: a floor of FLOORS, `teinte`: its colour; `nu`: no
 *   side wall and no curtain; `dehors`: outdoors, the ground goes on around and no skirting; `ronde`: a round stage;
 *   `cotes`: the sides seen from when the place's `public` says nothing; `points`: where an opening on a floor without
 *   walls really stands, by its id, when it is not on its edge (a wing set back), in the plan's metres.
 * @typedef {{ mur?: string, sol?: string, teinte?: string, porte?: string, nu?: boolean, dehors?: boolean, ronde?: boolean,
 *   cotes?: import("./lieux.js").Side[], points?: Record<string, { x: number, y: number }> }} Dress
 * @typedef {{ sky: string, ground: string, amb: number, sun: string, power: number, from: [number, number, number],
 *   lampe?: number, back: string, wall: string, floor: string }} Light the sky's and the ground's light and how strong, the
 *   sun's or the front lamps' and where they come from, the set's own lamps, what is behind, the walls and the floor
 * @typedef {{ x: number, y: number }} At
 * @typedef {{ id: string, a: At, b: At, h: number, t: number, normal?: number }} StageWall `normal`: a room's wall's, outward, as in walls()
 * @typedef {{ id: string, kind: "porte" | "ouverture" | "fenetre", x: number, y: number, largeur: number, sill: number,
 *   top: number, wall: string | null, behind: string[] }} StageOpening `behind`: the other faces of the wall it goes through
 * @typedef {{ w: number, d: number, origin: At, sides: string[], walls: StageWall[], openings: StageOpening[] }} Stage
 */

/** The floors, each with its usual colour; the first one follows the light alone, as when nobody chose. @type {Record<string, string | null>} */
export const FLOORS = { parquet: null, carrelage: "#c9c1b4", moquette: "#6b3346", noir: "#2b2730", pave: "#6f7079", herbe: "#6f9552", terre: "#6a5140" };
/** What a door is painted when nobody said. */
export const DOOR = "#2f5546";

/** @type {Record<"service" | "jour" | "soir" | "nuit" | "noir", Light>} */
export const LIGHTS = {
  service: { sky: "#ffeeda", ground: "#6e5a58", amb: 1.25, sun: "#ffe9c8", power: 2.1, from: [-3, 7, 5], lampe: 7, back: "#1b2a4a", wall: "#c4a79c", floor: "#94694a" },
  jour: { sky: "#eaf3ff", ground: "#8f7a6a", amb: 1.5, sun: "#fff1d2", power: 2.7, from: [-4, 7, 5], lampe: 3, back: "#3d5c86", wall: "#d9c3b2", floor: "#a67a52" },
  soir: { sky: "#a9b4dd", ground: "#3a2c40", amb: 1.15, sun: "#ffc48c", power: 1.7, from: [4, 5, 4], lampe: 16, back: "#16203a", wall: "#a48a90", floor: "#74503c" },
  nuit: { sky: "#7f9be0", ground: "#141a34", amb: 0.8, sun: "#8fb0ff", power: 1.2, from: [2, 6, 4], lampe: 9, back: "#0f1a38", wall: "#66749a", floor: "#454355" },
  noir: { sky: "#39405a", ground: "#0a0a10", amb: 0.12, sun: "#8fb2ff", power: 0, from: [2, 6, 4], lampe: 0, back: "#04060d", wall: "#6c7690", floor: "#4a3f42" },
};

const rgb = (/** @type {string} */ c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** The colour `k` of the way from a to b, both "#rrggbb". @param {string} a @param {string} b @param {number} k */
export const blend = (a, b, k) => { const y = rgb(b); return `#${rgb(a).map((v, i) => Math.round(v + (Number(y[i]) - v) * k).toString(16).padStart(2, "0")).join("")}`; };

/** A floor's colour in this light. @param {Pick<Dress, "sol" | "teinte">} s @param {Pick<Light, "floor">} L */
export function floorPaint(s, L) {
  const own = s.teinte ?? FLOORS[s.sol ?? "parquet"];
  return own ? blend(own, L.floor, 0.22) : L.floor;
}
/** The colours of the walls, the floor and what goes round them, in this light. @param {Dress} s @param {Pick<Light, "wall" | "floor" | "back">} L */
export function paints(s, L) {
  const wall = s.mur ? blend(s.mur, L.wall, 0.14) : L.wall, floor = floorPaint(s, L);
  return { wall, floor, panel: blend(wall, "#1a1016", 0.2), trim: blend(wall, "#fff6e8", 0.45), side: blend(floor, "#0c0709", 0.45), door: blend(s.porte ?? DOOR, L.wall, 0.12), ground: s.dehors ? blend(floor, L.back, 0.35) : blend("#4a2b3a", L.back, 0.4) };
}

/**
 * A place seen from the stage: all its rooms together, x = 0 in its middle, y = 0 at the bottom edge of the plan and y
 * growing upstage. The walls on the sides the audience looks from are left out (`public`, else the dress's `cotes`).
 * `origin` is that 0, 0 on the plan.
 * @param {import("./lieux.js").Place} place @param {Dress} [dress] @returns {Stage}
 */
export function stageOf(place, dress = {}) {
  const pts = place.rooms.length ? place.rooms.flatMap(outline) : place.walls.flatMap((m) => [m.a, m.b]);
  const b = pts.length ? bbox(pts) : { x: 0, y: 0, w: 8, h: 6 }, { w, h: d } = b;
  const origin = { x: b.x + w / 2, y: b.y + d }, sides = place.public ?? dress.cotes ?? [], H = place.hauteur ?? CEILING;
  const P = (/** @type {readonly number[]} */ p) => ({ x: Number(p[0]) - origin.x, y: origin.y - Number(p[1]) });
  /** @type {StageWall[]} */
  const all = [
    ...place.rooms.filter((r) => r.murs !== false).flatMap((r) => walls(r).map((m) => ({ id: `${r.id}:${isPolygon(r) ? m.i : m.mur}`, a: P(m.a), b: P(m.b), h: r.hauteur ?? H, t: 0.1, normal: m.normal }))),
    ...place.walls.map((m) => ({ id: m.id, a: P(m.a), b: P(m.b), h: m.hauteur, t: m.epaisseur ?? 0.1 })),
  ];
  /** @type {Record<string, (p: At) => boolean>} */
  const on = { s: (p) => p.y < 0.05, n: (p) => p.y > d - 0.05, w: (p) => p.x < 0.05 - w / 2, e: (p) => p.x > w / 2 - 0.05 };
  const kept = all.filter((m) => !sides.some((k) => on[k]?.(m.a) && on[k]?.(m.b)));
  /** The faces of one wall: along it, and no further than two rooms' walls stand apart. @param {At} p @param {string} own */
  const facesAt = (p, own) => {
    const me = all.find((m) => m.id === own);
    if (!me) return [];
    const ux = me.b.x - me.a.x, uy = me.b.y - me.a.y, L = Math.hypot(ux, uy) || 1;
    return kept.filter((m) => {
      const vx = m.b.x - m.a.x, vy = m.b.y - m.a.y, M = Math.hypot(vx, vy) || 1, at = ((p.x - m.a.x) * vx + (p.y - m.a.y) * vy) / M;
      return m !== me && Math.abs(ux * vy - uy * vx) / (L * M) < 0.02 && at > 0 && at < M && Math.abs((p.x - m.a.x) * vy - (p.y - m.a.y) * vx) / M <= PARTY_WALL;
    }).map((m) => m.id);
  };
  /** @param {import("./lieux.js").Opening} o @param {StageOpening["kind"]} kind @returns {StageOpening[]} */
  const open = (o, kind) => {
    const room = place.rooms.find((r) => r.id === o.roomId), id = o.wallId ?? (room ? `${room.id}:${isPolygon(room) ? (o.arete ?? 0) : o.mur}` : ""), wall = all.find((m) => m.id === id);
    if (wall && !kept.includes(wall)) return [];
    const own = wall ? undefined : dress.points?.[o.id];
    if (!wall && !room) return [];
    const c = own ? P([own.x, own.y]) : wall ? { x: wall.a.x + (wall.b.x - wall.a.x) * o.pos, y: wall.a.y + (wall.b.y - wall.a.y) * o.pos }
      : (() => { const q = openingCenter(/** @type {import("./lieux.js").Room} */ (room), o); return P([q.x, q.y]); })();
    return [{ id: o.id, kind, ...c, largeur: o.largeur, sill: o.bas ?? (kind === "fenetre" ? 0.9 : 0), top: o.haut ?? 2.1, wall: wall?.id ?? null, behind: wall ? facesAt(c, wall.id) : [] }];
  };
  return { w, d, origin, sides, walls: kept, openings: [...place.windows.flatMap((o) => open(o, "fenetre")), ...place.doors.flatMap((o) => open(o, o.kind))] };
}

/** Whether only the front looks at the stage: elsewhere, a side wall would stand before someone. @param {Stage} stage @param {Dress} s */
const frontal = (stage, s) => !s.ronde && stage.sides.length > 0 && stage.sides.every((k) => k === "s");

/**
 * The side walls of a stage that only has the one at the back, as flats that come down to the middle of it: one still comes
 * in from the wings in front of them. None on a side that has a wall, or a way in.
 * @param {Stage} stage @param {Dress} [s] @returns {StageWall[]}
 */
export function sideWalls(stage, s = {}) {
  if (s.nu || s.dehors || !frontal(stage, s)) return [];
  const back = stage.walls.find((m) => Math.abs(m.a.x - m.b.x) > stage.w * 0.7 && Math.abs(m.a.y - m.b.y) < 0.4 && Math.min(m.a.y, m.b.y) > stage.d * 0.45);
  if (!back) return [];
  return [-1, 1].flatMap((side) => {
    const top = (side < 0) === (back.a.x < back.b.x) ? back.a : back.b, end = { x: top.x, y: Math.round(top.y * 45) / 100 };
    const taken = stage.walls.some((m) => m !== back && [m.a, m.b].some((p) => Math.hypot(p.x - top.x, p.y - top.y) < 0.4));
    const way = stage.openings.some((o) => !o.wall && Math.abs(o.x - top.x) < 0.6 && o.y > end.y - 0.3);
    return taken || way ? [] : [{ id: `cote:${side}`, a: top, b: end, h: back.h, t: back.t }];
  });
}
/**
 * The curtains of a stage without any wall: one at the back, and narrow ones on the sides, between which one comes in.
 * Each: its middle, its width, its height.
 * @param {Stage} stage @param {Dress} [s] @returns {{ x: number, y: number, w: number, h: number }[]}
 */
export function curtains(stage, s = {}) {
  if (s.nu || s.dehors || stage.walls.length || !frontal(stage, s)) return [];
  const { w, d } = stage, h = Math.max(3.6, Math.min(5, w * 0.48));
  return [{ x: 0, y: d + 0.15, w: w + 1.6, h }, ...[0.3, 0.68].flatMap((k) => [-1, 1].map((side) => ({ x: side * (w / 2 + 0.55), y: d * k, w: 1.1, h })))];
}

/** The things that give light, by what they look like: how high in them, how strongly, and its colour. @type {Record<string, [number, number, string]>} */
export const SHINE = { lampadaire: [0.88, 1, "#ffc98a"], lampe: [0.75, 0.7, "#ffc98a"], lustre: [0.35, 0.8, "#ffcf8f"], guirlande: [0.3, 0.8, "#ffb878"], reverbere: [0.85, 1.3, "#ffd79a"], cheminee: [0.3, 0.8, "#ff9a4d"], projecteur: [0.9, 1.1, "#ffe0b0"], abribus: [0.88, 0.8, "#fff0cf"] };
/**
 * Where the lights of the set are now, the strongest first.
 * @param {{ x: number, y: number, z?: number, h?: number }[]} items @param {number} most
 * @param {(o: any) => { de: string } | null} lookOf @returns {{ x: number, y: number, z: number, k: number, color: string }[]}
 */
export const shining = (items, most, lookOf) => items.flatMap((o) => {
  const of = SHINE[lookOf(o)?.de ?? ""];
  return of ? [{ x: o.x, y: o.y, z: (o.z || 0) + (o.h || 0) * of[0], k: of[1], color: of[2] }] : [];
}).sort((a, b) => b.k - a.k).slice(0, most);
