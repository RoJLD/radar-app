// Lieux dressed: a place that looks like one (hub-apps ADR-2026-12-25-lieux-dressed-view), taken from Coulisses' La Générale
// (web/generale-lieu.js, and the light of web/generale-3d.js). Its floors and its walls cut by their openings are the
// place's model (lieux.js); here: a floor with its thickness, a round one, skirting, lower panels and cornices, framed
// windows, doors ajar, the walls left out where the audience looks from, side walls and curtains for a stage, items that
// move with the scene, colours that follow the light, lamps that light. three.js is given; no camera and no renderer here
// (lieux-view.js has both, an app may have its own). Served as it is at /kit.
//
// The scene is the plan: X = x, Z = y down the plan, Y up, metres. An app that counts otherwise moves `group`.
import { blend, curtains, floorPaint, paints, shining, sideWalls, stageOf } from "./lieux-dress.js";
import { createSky, createSurfaces, fading, joined, sized } from "./lieux-matter.js";
import { usualLook } from "./lieux-objects.js";
import { createThings } from "./lieux-things.js";
import { buildModel } from "./lieux.js";

/** @typedef {any} Any */
/** @typedef {import("./lieux-dress.js").Dress} Dress */
/** @typedef {import("./lieux-dress.js").Light} Light */
/** @typedef {import("./lieux-dress.js").StageOpening} StageOpening */
/** @typedef {[number, number, number, number, number, number]} Block x, y, z, w, h, d */
/** @typedef {import("./lieux.js").Item & { color?: string }} StageItem */

/** A door left ajar, in radians. */
const AJAR = 1.3;
const rad = (/** @type {number} */ d) => (d * Math.PI) / 180;

/**
 * `small`: a small device, for lighter drawings. `lookOf(item)`: how an item is drawn, null for a plain box, by its category
 * when not given. `colorOf(item)`: a plain box's colour. `floorOf(floor)`: what one room's floor is made of, null: as the
 * dress says. The rest as in createThings.
 * @param {Any} THREE
 * @param {{ small?: boolean, lookOf?: (item: Any) => import("./lieux-objects.js").Look | null, colorOf?: (item: Any) => string,
 *   floorOf?: (floor: import("./lieux.js").Floor) => Pick<Dress, "sol" | "teinte"> | null }
 *   & Omit<NonNullable<Parameters<typeof createThings>[1]>, "surfaces">} [options]
 */
export function createStage(THREE, { small = false, lookOf = usualLook, colorOf = () => "#a3835f", floorOf = () => null, ...things } = {}) {
  const surfaces = createSurfaces(THREE, small);
  const group = new THREE.Group(), fixed = new THREE.Group(), marks = new THREE.Group(), moving = new THREE.Group(), objects = createThings(THREE, { ...things, surfaces });
  group.add(fixed, marks, moving);
  const box = new THREE.BoxGeometry(1, 1, 1), ring = new THREE.RingGeometry(0.2, 0.26, 32).rotateX(-Math.PI / 2);
  const mat = (/** @type {string} */ color, more = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...more });
  const wall = mat("#cdbfae", { side: THREE.DoubleSide, map: surfaces.of("mur") }), panel = mat("#b09a8c", { map: surfaces.of("mur"), roughness: 0.7 }), trim = mat("#efe6d6", { roughness: 0.6 });
  const side = mat("#3a2418"), leaf = mat("#2f5546", { roughness: 0.5 }), inset = mat("#2f5546", { roughness: 0.5 }), brass = mat("#d0a040", { metalness: 0.85, roughness: 0.3 });
  const glass = mat("#bfe0ff", { roughness: 0.15, emissive: "#8fb6d8", emissiveIntensity: 0.4 }), velvet = mat("#4a1c33", { side: THREE.DoubleSide, roughness: 0.95 });
  const mark = new THREE.MeshBasicMaterial({ color: "#f3e6cf" });
  /** Drawn nowhere, but it casts its shadow: a roof, and a wall one looks through while the sun is out. */
  const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  /** The floors' materials, by what they are made of. @type {Map<string, { s: Pick<Dress, "sol" | "teinte">, m: Any }>} */
  const floors = new Map();
  /** The items drawn as plain boxes, those that have no look. @type {Map<string, Any>} */
  const plain = new Map();
  /** @type {Dress} */
  let own = {};
  /** Each wall, a point of it and the way to the inside, on the plan: one is not drawn from behind. @type {Map<string, { x: number, y: number, nx: number, ny: number, shown: boolean }>} */
  let flats = new Map();
  /** What hangs on walls, drawn while one of them is. @type {{ g: Any, on: string[] }[]} */
  let hung = [];
  /** @type {Any[]} */
  let roofs = [];
  /** The doors' leaves, by their opening's id. @type {Map<string, Any>} */
  const leaves = new Map();
  /** The item put forward, and what it is drawn with meanwhile. @type {{ id: string | null, lent: Map<Any, Any> }} */
  const light = { id: null, lent: new Map() };

  const drop = (/** @type {string} */ id) => { const m = plain.get(id); if (m) { m.material.dispose(); m.removeFromParent(); plain.delete(id); } };
  const clear = () => {
    fixed.traverse((/** @type {Any} */ x) => { if (x.userData.own) x.geometry.dispose(); });
    fixed.clear(); marks.clear(); leaves.clear(); flats = new Map(); hung = []; roofs = [];
    for (const { m } of floors.values()) m.dispose();
    floors.clear();
  };
  /** Boxes of one material, as one. @param {Any} to @param {Block[]} list @param {Any} material @param {boolean} [cast] */
  const put = (to, list, material, cast = true) => {
    if (!list.length) return;
    // The drawing runs on from one box to the next.
    const one = (/** @type {Block} */ [x, y, z, w, h, d]) => { const g = sized(THREE, w, h, d), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + x - w / 2, uv.getY(i) + y - h / 2); return g.translate(x, y, z); };
    const m = new THREE.Mesh(joined(THREE, list.map(one)), material);
    m.userData.own = true; m.castShadow = cast; m.receiveShadow = true; to.add(m);
  };

  /** @param {StageOpening} o */
  function doorOf(o) {
    // A door stands ajar: who passes is seen. Its frame stays.
    const g = new THREE.Group(), wide = o.largeur, high = o.top, w = wide - 0.04, h = high - 0.03, hinge = new THREE.Group();
    put(g, [[-wide / 2 - 0.045, high / 2, 0, 0.09, high, 0.17], [wide / 2 + 0.045, high / 2, 0, 0.09, high, 0.17], [0, high + 0.05, 0, wide + 0.24, 0.1, 0.19]], trim);
    hinge.position.x = -wide / 2; hinge.rotation.y = AJAR; leaves.set(o.id, hinge);
    put(hinge, [[wide / 2, h / 2 + 0.01, 0, w, h, 0.045]], leaf);
    const col = w * 0.36, rows = /** @type {[number, number][]} */ ([[0.17, 0.26], [0.49, 0.28], [0.82, 0.24]]);
    put(hinge, [-1, 1].flatMap((s) => rows.map(([at, k]) => /** @type {Block} */ ([wide / 2 + s * w * 0.22, h * at, 0, col, h * k, 0.062]))), inset);
    put(hinge, [[wide - 0.09, h * 0.47, 0, 0.035, 0.16, 0.075], [wide - 0.09, h * 0.47, 0, 0.05, 0.05, 0.14]], brass);
    g.add(hinge);
    return g;
  }
  /** @param {StageOpening} o */
  function windowOf(o) {
    const g = new THREE.Group(), w = o.largeur, low = o.sill, h = Math.max(0.2, o.top - low), mid = low + h / 2, n = Math.max(1, Math.round(w / 0.55)), rows = Math.max(1, Math.round(h / 0.6));
    put(g, [[-w / 2 - 0.04, mid, 0, 0.08, h + 0.08, 0.14], [w / 2 + 0.04, mid, 0, 0.08, h + 0.08, 0.14], [0, o.top + 0.04, 0, w + 0.16, 0.08, 0.14], [0, low - 0.03, 0, w + 0.26, 0.06, 0.26],
      ...Array.from({ length: n - 1 }, (_, i) => /** @type {Block} */ ([-w / 2 + (w * (i + 1)) / n, mid, 0, 0.035, h, 0.06])), ...Array.from({ length: rows - 1 }, (_, i) => /** @type {Block} */ ([0, low + (h * (i + 1)) / rows, 0, w, 0.03, 0.055]))], trim);
    return g;
  }
  /** @param {{ x: number, y: number, w: number, h: number }} c on the stage @param {Any} to */
  function curtain({ x, y, w, h }, to) {
    const n = Math.max(12, Math.round(w * 14)), g = new THREE.PlaneGeometry(w, h, n, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const at = p.getX(i); p.setZ(i, Math.sin(at * 17) * 0.055 + Math.sin(at * 7.3 + 1) * 0.04); }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, velvet);
    m.position.set(x, h / 2 - 0.3, -y); m.receiveShadow = true; m.userData.own = true; to.add(m);
  }

  /** @param {import("./lieux.js").Floor} f */
  const floorOn = (f) => {
    const s = floorOf(f) ?? { sol: own.sol, teinte: own.teinte }, key = JSON.stringify([s.sol, s.teinte]), was = floors.get(key);
    if (was) return was.m;
    const m = mat("#8d6845", { roughness: 0.62, map: surfaces.of(s.sol || "parquet") });
    floors.set(key, { s, m });
    return m;
  };

  /** Draws a place (lieux/v1, read by readPlace), dressed as said. Answers its model. @param {import("./lieux.js").Place} place @param {Dress} [dress] */
  function build(place, dress = {}) {
    clear();
    own = dress;
    // On the stage, y grows upstage and 0, 0 is the middle of its front edge; `kit` holds what the plan counts.
    const stage = stageOf(place, dress), sides = sideWalls(stage, dress), all = [...stage.walls, ...sides], O = stage.origin, open = new Set(stage.openings.map((o) => o.id));
    const kit = new THREE.Group(), here = new THREE.Group();
    here.position.set(O.x, 0, O.y); fixed.add(kit, here);
    const model = buildModel({ ...place, windows: place.windows.filter((o) => open.has(o.id)), doors: place.doors.filter((o) => open.has(o.id)),
      walls: [...place.walls, ...sides.map((m) => ({ id: m.id, a: /** @type {[number, number]} */ ([m.a.x + O.x, O.y - m.a.y]), b: /** @type {[number, number]} */ ([m.b.x + O.x, O.y - m.b.y]), hauteur: m.h, epaisseur: m.t }))] });
    for (const f of model.floors) {
      const { x, z, sx, sz } = f, corners = f.points ?? [[x - sx / 2, z - sz / 2], [x + sx / 2, z - sz / 2], [x + sx / 2, z + sz / 2], [x - sx / 2, z + sz / 2]];
      const outline = dress.ronde && !f.points && model.floors.length === 1
        ? new THREE.Shape().absellipse(x, -z, sx / 2, sz / 2, 0, Math.PI * 2) : new THREE.Shape(corners.map((c) => new THREE.Vector2(c[0], -Number(c[1]))));
      const g = new THREE.ExtrudeGeometry(outline, { depth: 0.3, bevelEnabled: false, curveSegments: 40 }).rotateX(-Math.PI / 2), m = new THREE.Mesh(g, [floorOn(f), side]);
      m.position.y = -0.3; m.receiveShadow = true; Object.assign(m.userData, { own: true, part: "floor", roomId: f.roomId }); kit.add(m);
      if (!f.walled) continue;
      // A roof nobody sees: the sun comes in through the openings only. A wall's thickness wider, against leaks.
      const kx = (sx + 0.1) / sx, kz = (sz + 0.1) / sz, lid = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(corners.map((c) => new THREE.Vector2(x + (Number(c[0]) - x) * kx, -(z + (Number(c[1]) - z) * kz))))).rotateX(-Math.PI / 2), ghost);
      lid.position.y = f.height; lid.castShadow = true; lid.visible = false; Object.assign(lid.userData, { own: true, part: "ceiling", roomId: f.roomId }); roofs.push(lid); kit.add(lid);
    }
    // Each wall apart, with its skirting, its lower panel and its cornice.
    const on = new Map(all.map((w) => {
      const g = new THREE.Group(), dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, len = Math.hypot(dx, dy) || 1, mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
      // The inside: away from a room's outer normal; for a flat, towards the stage's middle, a little nearer the front.
      const s = Math.sign(-dy * (0 - w.a.x) + dx * (stage.d * 0.4 - w.a.y)) || 1, out = w.normal === undefined ? null : rad(w.normal);
      g.userData.part = "wall"; g.position.set(mid.x, 0, -mid.y); g.rotation.y = Math.atan2(dy, dx); here.add(g);
      flats.set(w.id, { x: w.a.x + O.x, y: O.y - w.a.y, nx: out === null ? (-dy / len) * s : -Math.sin(out), ny: out === null ? (-dx / len) * s : Math.cos(out), shown: true }); hung.push({ g, on: [w.id] });
      return [w.id, { g, w, wall: /** @type {Block[]} */ ([]), panel: /** @type {Block[]} */ ([]), trim: /** @type {Block[]} */ ([]), glass: /** @type {Block[]} */ ([]), turn: Math.atan2(dy, dx), mid }];
    }));
    for (const b of model.boxes) {
      const w = on.get(b.wallId ?? `${b.roomId}:${b.arete ?? b.mur}`);
      if (b.kind === "door" || !w) continue;
      // Along its wall: how far from its middle.
      const X = b.x - O.x, Y = O.y - b.z, c = Math.cos(w.turn), s = Math.sin(w.turn), at = (X - w.mid.x) * c + (Y - w.mid.y) * s, long = Math.max(b.sx, b.sz), thick = Math.min(b.sx, b.sz);
      if (b.kind === "glass") { w.glass.push([at, b.y, 0, long, b.sy, 0.02]); continue; }
      w.wall.push([at, b.y, 0, long + 0.012, b.sy, thick]);
      if (dress.dehors) continue;
      const foot = b.y - b.sy / 2 < 0.02, top = b.y + b.sy / 2 > w.w.h - 0.02, high = Math.min(0.92, b.sy);
      if (foot) { w.trim.push([at, 0.06, 0, long, 0.12, thick + 0.05]); if (w.w.h > 2 && b.sy > 0.5) { w.panel.push([at, high / 2, 0, long, high, thick + 0.02]); if (b.sy > 1) w.trim.push([at, 0.94, 0, long, 0.05, thick + 0.05]); } }
      if (top && w.w.h > 2) w.trim.push([at, w.w.h - 0.05, 0, long + 0.02, 0.1, thick + 0.08]);
    }
    for (const w of on.values()) { put(w.g, w.wall, wall); put(w.g, w.panel, panel, false); put(w.g, w.trim, trim, false); put(w.g, w.glass, glass, false); }
    for (const o of stage.openings) {
      const w = o.wall ? on.get(o.wall) : null;
      if (o.kind === "ouverture" && w) continue;
      if (!w) {
        // An opening without a wall is a mark on the floor.
        if (o.kind !== "fenetre") { const m = new THREE.Mesh(ring, mark); m.position.set(o.x + O.x, 0.02, O.y - o.y); Object.assign(m.userData, { part: "mark", doorId: o.id }); marks.add(m); }
        continue;
      }
      const g = o.kind === "porte" ? doorOf(o) : windowOf(o);
      g.userData.part = o.kind === "porte" ? "door" : "window"; g.position.set(o.x, 0, -o.y); g.rotation.y = w.turn; here.add(g); hung.push({ g, on: [w.w.id, ...o.behind] });
    }
    for (const c of curtains(stage, dress)) curtain(c, here);
    return model;
  }
  /** The items where they are now: a light call, for each image. On the plan's metres. @param {StageItem[]} list */
  function items(list) {
    const seen = new Set(), put = light.id;
    highlight(null);
    for (const o of list) {
      seen.add(o.id);
      const look = lookOf(o);
      let g = look ? objects.object(o, look) : plain.get(o.id);
      if (look) drop(o.id);
      else {
        objects.forget(o.id);
        if (!g) { g = new THREE.Mesh(box, mat("#fff")); g.castShadow = g.receiveShadow = true; plain.set(o.id, g); }
        g.material.color.set(o.color || colorOf(o));
        g.scale.set(o.w, Math.max(0.01, o.h || 0), o.d);
      }
      if (g.parent !== moving) { moving.add(g); g.userData.part = "item"; g.userData.itemId = o.id; }
      g.position.set(o.x, (o.z || 0) + (look ? 0 : g.scale.y / 2), o.y); g.rotation.y = -rad(o.angle || 0);
    }
    for (const id of objects.ids()) if (!seen.has(id)) objects.forget(id);
    for (const id of [...plain.keys()]) if (!seen.has(id)) drop(id);
    highlight(put);
  }
  /**
   * Opens a door to this angle, in degrees: 0 closed, 90 square to its wall. It holds until the next `build`, which leaves every
   * door ajar. false: no such door is drawn (an opening without a leaf, a door without its wall).
   * @param {string} id the door's, in the place @param {number} angle @returns {boolean}
   */
  function door(id, angle) {
    const hinge = leaves.get(id);
    if (!hinge || !Number.isFinite(angle)) return false;
    hinge.rotation.y = rad(Math.min(175, Math.max(0, angle)));
    return true;
  }
  /**
   * Puts an item forward, or none: it glows. It stays so while the items move, until another one is or it leaves.
   * @param {string | null} id
   */
  function highlight(id) {
    for (const [m, was] of light.lent) { m.material.dispose(); m.material = was; }
    light.lent.clear(); light.id = id;
    const it = id === null ? null : moving.children.find((/** @type {Any} */ g) => g.userData.itemId === id);
    it?.traverse((/** @type {Any} */ m) => {
      if (!m.isMesh) return;
      const glow = m.material.clone();
      glow.emissive.set("#ffb347"); glow.emissiveIntensity = 0.45;
      light.lent.set(m, m.material); m.material = glow;
    });
  }
  /**
   * The item under a finger: the first thing this ray meets, null when it is not one. What is not drawn stops nothing.
   * @param {Any} ray a THREE.Raycaster, set from the app's camera
   * @returns {string | null}
   */
  function at(ray) {
    group.updateMatrixWorld(true);
    /** @param {Any} o @returns {boolean} */
    const seen = (o) => !o || (o.visible && seen(o.parent));
    const hit = ray.intersectObjects([fixed, moving], true).find((/** @type {Any} */ h) => h.object.material !== ghost && seen(h.object));
    for (let o = hit?.object; o; o = o.parent) if (o.userData.itemId !== undefined) return o.userData.itemId;
    return null;
  }
  return {
    group, marks, build, items, door, at, highlight,
    /** Everything in this light; answers the colours of what is around. @param {Light} L */
    colours(L) {
      const c = paints(own, L);
      for (const { s, m } of floors.values()) m.color.set(floorPaint(s, L));
      wall.color.set(c.wall); panel.color.set(c.panel); trim.color.set(c.trim); side.color.set(c.side); leaf.color.set(c.door); inset.color.set(blend(c.door, "#ffffff", 0.08));
      glass.color.set(blend(L.back, L.sky, 0.35)); glass.emissive.set(blend(L.back, L.sky, 0.45)); glass.emissiveIntensity = Math.min(0.75, L.amb * 0.4);
      objects.shine(Math.min(1.15, (L.lampe ?? 7) / 11));
      return c;
    },
    /**
     * What stands between this eye and the inside is not drawn: a room is looked into. null: everything is. `shade`: it
     * still casts its shadow, for a sun that comes in through the openings; the roofs then cast theirs.
     * @param {{ x: number, z: number } | null} eye @param {boolean} [shade]
     */
    facing(eye, shade = false) {
      for (const f of flats.values()) f.shown = !eye || (eye.x - f.x) * f.nx + (eye.z - f.y) * f.ny > -0.06;
      for (const { g, on } of hung) {
        const shown = on.some((id) => flats.get(id)?.shown);
        g.visible = shown || shade;
        g.traverse((/** @type {Any} */ m) => { if (!m.isMesh) return; m.userData.drawn ??= m.material; m.material = shown ? m.userData.drawn : ghost; });
      }
      for (const r of roofs) r.visible = shade;
    },
    dispose() { items([]); objects.dispose(); clear(); surfaces.dispose(); for (const x of [box, ring, wall, panel, trim, side, leaf, inset, brass, glass, velvet, mark, ghost]) x.dispose(); },
  };
}

/**
 * The light around a stage: the sky behind, the ground that fades, the sun or the front lamps with their shadows, a rim from
 * behind, and the set's own lamps (three at most, two on a small device).
 * @param {Any} THREE
 * @param {{ small?: boolean, lookOf?: (item: Any) => { de: string } | null }} [options]
 */
export function createLighting(THREE, { small = false, lookOf = usualLook } = {}) {
  const group = new THREE.Group(), sky = createSky(THREE), haze = fading(THREE);
  const hemi = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight(), rim = new THREE.DirectionalLight("#9db8ff");
  /** Always as many, so that nothing is prepared again when one comes. */
  const bulbs = Array.from({ length: small ? 2 : 3 }, () => new THREE.PointLight("#ffc98a", 0, 9, 1.7));
  // Its light comes from where it stands, seen from 0, 0, 0: far up, so that moving the group does not tilt the sky.
  hemi.position.set(0, 1e6, 0);
  sun.castShadow = true; sun.shadow.mapSize.setScalar(small ? 1024 : 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(24, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ roughness: 0.95, transparent: true, alphaMap: haze, depthWrite: false }));
  ground.receiveShadow = true;
  group.add(hemi, sun, sun.target, rim, rim.target, ...bulbs, ground);
  return {
    group, hemi, sun, rim, bulbs, ground,
    /** How far the shadows reach: call it when the place changes. @param {{ w: number, d: number }} size */
    reach({ w, d }) {
      const r = Math.max(w, d) * 0.75 + 1;
      Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: 40 }); sun.shadow.camera.updateProjectionMatrix();
      return r;
    },
    /**
     * This light on a stage of this size, whose middle is `at` on the plan. Answers the sky, for the scene's background.
     * @param {Light} L @param {{ w: number, d: number, x: number, z: number }} at @param {StageItem[]} items @param {string} around the ground's colour (`colours` answers it)
     */
    light(L, at, items, around) {
      const on = shining(items, bulbs.length, lookOf), level = L.lampe ?? 7, k = Math.max(1, (Math.max(at.w, at.d) * 0.75 + 1) / 7);
      bulbs.forEach((b, i) => { const o = on[i]; b.intensity = o ? level * o.k : 0; if (o) { b.color.set(o.color); b.position.set(o.x, o.z, o.y + 0.05); } });
      rim.intensity = 0.7 * Math.min(1, L.amb); rim.position.set(at.x - Math.sign(L.from[0] || 1) * 6, 5, at.z - at.d / 2 - 6); rim.target.position.set(at.x, 0.8, at.z);
      hemi.color.set(L.sky); hemi.groundColor.set(L.ground); hemi.intensity = L.amb;
      sun.color.set(L.sun); sun.intensity = L.power; sun.castShadow = L.power > 0.05;
      sun.position.set(at.x + L.from[0] * k, L.from[1] * k, at.z + L.from[2] * k); sun.target.position.set(at.x, 0, at.z);
      ground.material.color.set(around); ground.position.set(at.x, -0.32, at.z + at.d / 2);
      return sky.at(blend(L.back, "#000000", 0.35), blend(L.back, L.sky, 0.1));
    },
    dispose() { for (const x of [hemi, sun, rim, ...bulbs, haze, sky, ground.geometry, ground.material]) x.dispose(); },
  };
}
