// Lieux dressed: the items in 3D (hub-apps ADR-2026-12-25-lieux-dressed-view), taken from Coulisses' La Générale
// (web/objets-3d.js). three.js is given. The simple furniture is computed here (lieux-objects.js); a shape of the app's own,
// read from a file, comes through `shapeOf`. No loader, no network here. Served as it is at /kit.
import { createSurfaces, joined, sized, soft } from "./lieux-matter.js";
import { materialOf, objectOf as usualObject } from "./lieux-objects.js";

/** @typedef {any} Any */
/** @typedef {import("./lieux-objects.js").Look} Look */
/** @typedef {{ id: string, w: number, d: number, h: number }} Thing its size in metres: across, deep, high */
/**
 * A shape read by the app: its box in metres [across, high, deep], x and z around its middle and y from the floor.
 * @typedef {{ box: number[], parts: { mat: string, tint?: Any[], positions: Float32Array, indices: Uint16Array | Uint32Array }[] }} Shape
 * @typedef {{ key: string, tints?: Record<string, Any[]> | null, load: () => Promise<Shape> }} Source `key`: the same
 *   for two looks that have the same shape; `tints`: its usual materials, over the file's
 */

/** What a material is drawn with up close, by its name: wood has its grain, cloth its weave. */
const WOOD = /bois|plateau|noyer|tiroirs|portes|pieds|dessus|cadre|carton|meuble/, CLOTH = /tissu|velours|toile|couverture|drap|assise|bord|centre|cuir/;

/** One piece of a simple object, where it stands. @param {Any} THREE @param {import("./lieux-objects.js").Part} p @param {boolean} wood */
function pieceOf(THREE, p, wood) {
  const [w, h, d] = /** @type {[number, number, number]} */ (p.s.map((v) => Math.max(0.001, v))), round = p.f === "cyl" || p.f === "cone";
  const g = p.f === "soft" ? soft(THREE, w, h, d, p.r ?? 0.03) : p.f === "ball" ? new THREE.SphereGeometry(0.5, 14, 10).scale(w, h, d)
    : round ? new THREE.CylinderGeometry(0.5, 0.5, 1, w < 0.05 ? 10 : 24) : sized(THREE, w, h, d, wood);
  if (p.f === "cone") { const q = g.attributes.position, up = p.r ?? 0.6; for (let i = 0; i < q.count; i++) if (q.getY(i) > 0) q.setXYZ(i, q.getX(i) * up, q.getY(i), q.getZ(i) * up); }
  if (round) { const uv = g.attributes.uv; g.scale(w, h, d); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI * w, uv.getY(i) * h); if (p.f === "cone") g.computeVertexNormals(); }
  if (p.turn) g.rotateX(p.turn[0]).rotateY(p.turn[1]).rotateZ(p.turn[2]);
  return g.translate(...p.p);
}

/**
 * `ready()` is told when a shape that was awaited has come: draw again. `objectOf(id)`: the app's own simple objects before
 * the kit's. `shapeOf(look)`: where a look's shape is read from, or null.
 *   object(o, look) → a group standing at its middle on the floor, at the size of `o`; the same one as long as its look and
 *   its size do not change. `forget(id)` and `dispose()` free what they hold.
 * @param {Any} THREE
 * @param {{ ready?: () => void, surfaces?: ReturnType<typeof createSurfaces> | null,
 *   objectOf?: (id: string) => { teintes: Record<string, Any[]>, parts?: ((w: number, d: number, h: number) => import("./lieux-objects.js").Part[]) | null } | null,
 *   shapeOf?: (look: Look) => Source | null }} [options]
 */
export function createThings(THREE, { ready = () => undefined, surfaces = null, objectOf = usualObject, shapeOf = () => null } = {}) {
  const box = new THREE.BoxGeometry(1, 1, 1), looks = surfaces || createSurfaces(THREE);
  /** The materials that give light, and how much they do now. @type {Set<Any>} */
  const lit = new Set();
  let shine = 0.7;
  /**
   * What is drawn for one look at one size: the items that have the same share it, so that three hundred chairs are one
   * chair's shapes. `scale` and `up`: a shape of 1 m, or a file's, brought to its size and its floor.
   * @typedef {{ geometry: Any, material: Any, scale?: number[], up?: number }} Piece
   * @typedef {{ users: Set<Any>, pieces: Piece[], own: Any[] }} Model `own`: the geometries made for it
   * @type {Map<string, Model>}
   */
  const models = new Map();
  /** The geometries of the app's shapes, by their key, kept until the end. @type {Map<string, { size: number[], parts: { mat: string, tint?: Any[], g: Any }[] }>} */
  const shapes = new Map();
  /** @type {Map<string, Any>} */
  const made = new Map();
  let alive = true;

  /** @param {Look} look @param {string} name @param {Any[] | undefined} usual @param {boolean} [drawn] */
  const material = (look, name, usual, drawn = false) => {
    const m = materialOf(look, name, usual), out = new THREE.MeshStandardMaterial({ color: m.color, metalness: m.metalness, roughness: m.roughness });
    if (m.lit) { out.emissive.set(m.color); out.emissiveIntensity = shine; lit.add(out); }
    else if (drawn && m.metalness < 0.4) out.map = WOOD.test(name) ? looks.of("bois") : CLOTH.test(name) ? looks.of("tissu") : null;
    if (m.opacity < 1) { out.transparent = true; out.opacity = m.opacity; }
    return out;
  };
  /** @param {Source} source */
  const geometriesOf = async (source) => {
    const { box: size, parts } = await source.load();
    const known = shapes.get(source.key);
    if (known) return known;
    const now = { size, parts: parts.map((p) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p.positions, 3));
      g.setIndex(new THREE.BufferAttribute(p.indices, 1));
      g.computeVertexNormals();
      return { mat: p.mat, tint: p.tint, g };
    }) };
    shapes.set(source.key, now);
    return now;
  };
  /** The model in a group that uses it. @param {Any} group @param {Model} model */
  const show = (group, model) => {
    group.clear();
    for (const { geometry, material: mat, scale, up = 0 } of model.pieces) {
      const m = new THREE.Mesh(geometry, mat);
      if (scale) m.scale.set(...scale);
      m.position.y = up; m.castShadow = !mat.transparent; m.receiveShadow = true;
      group.add(m);
    }
  };
  /** @param {Model} model */
  const free = (model) => { for (const p of model.pieces) { lit.delete(p.material); p.material.dispose(); } for (const g of model.own) g.dispose(); model.pieces = []; model.own = []; };
  /** @param {Model} model @param {Thing} o @param {string} color */
  const plain = (model, o, color) => {
    const high = Math.max(0.01, o.h || 0);
    model.pieces = [{ geometry: box, material: new THREE.MeshStandardMaterial({ color, roughness: 0.85 }), scale: [o.w, high, o.d], up: high / 2 }];
  };
  /** Its shape comes from the app: a plain box takes its place if it never comes. @param {string} key @param {Model} model @param {Thing} o @param {Look} look @param {Source} source */
  const awaited = (key, model, o, look, source) => {
    const come = () => { for (const g of model.users) show(g, model); ready(); }, here = () => alive && models.get(key) === model;
    geometriesOf(source).then((s) => {
      if (!here()) return;
      const mats = new Map(), [w = 1, h = 1, d = 1] = s.size, scale = [o.w / w, Math.max(0.01, o.h || 0) / h, o.d / d];
      for (const p of s.parts) if (!mats.has(p.mat)) mats.set(p.mat, material(look, p.mat, source.tints?.[p.mat] ?? p.tint));
      model.pieces = s.parts.map((p) => ({ geometry: p.g, material: mats.get(p.mat), scale }));
      come();
    }).catch(() => { if (here()) { plain(model, o, Object.values(look.teintes ?? {})[0] ?? "#a39a8f"); come(); } });
  };
  /** @param {string} key @param {Thing} o @param {Look} look @returns {Model} */
  const modelOf = (key, o, look) => {
    const was = models.get(key);
    if (was) return was;
    const model = /** @type {Model} */ ({ users: new Set(), pieces: [], own: [] }), source = shapeOf(look), known = source ? null : objectOf(look.de) ?? usualObject(look.de);
    models.set(key, model);
    if (source) awaited(key, model, o, look, source);
    else if (known?.parts) {
      const by = new Map();
      for (const p of known.parts(o.w, o.d, Math.max(0.02, o.h || 0))) by.set(p.c, [...(by.get(p.c) || []), pieceOf(THREE, p, WOOD.test(p.c))]);
      for (const [name, pieces] of by) { const geometry = joined(THREE, pieces); model.own.push(geometry); model.pieces.push({ geometry, material: material(look, name, known.teintes[name], true) }); }
    } else plain(model, o, "#a39a8f");
    return model;
  };
  /** A group no longer drawn with its model; the model goes with its last one. @param {Any} group */
  const leave = (group) => {
    const model = models.get(group.userData.key);
    group.clear();
    if (!model) return;
    model.users.delete(group);
    if (!model.users.size) { models.delete(group.userData.key); free(model); }
  };
  /** @param {string} id */
  const forget = (id) => {
    const g = made.get(id);
    if (!g) return;
    made.delete(id);
    leave(g);
    g.userData.key = "";
    g.removeFromParent();
  };
  return {
    /** @param {Thing} o @param {Look} look */
    object(o, look) {
      const key = JSON.stringify([look, o.w, o.d, o.h]);
      let g = made.get(o.id);
      if (!g) { g = new THREE.Group(); made.set(o.id, g); }
      if (g.userData.key !== key) { const model = modelOf(key, o, look); leave(g); g.userData.key = key; model.users.add(g); show(g, model); }
      return g;
    },
    forget,
    /** How strongly what gives light shines: a lamp goes out with the light of the scene. @param {number} k */
    shine(k) { if (k === shine) return; shine = k; for (const m of lit) m.emissiveIntensity = k; },
    ids: () => [...made.keys()],
    dispose() {
      alive = false;
      for (const id of [...made.keys()]) forget(id);
      for (const s of shapes.values()) for (const p of s.parts) p.g.dispose();
      shapes.clear();
      box.dispose();
      if (!surfaces) looks.dispose();
    },
  };
}
