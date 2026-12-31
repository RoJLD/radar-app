// Lieux in 3D (ADR-2026-12-25-lieux-place-format), taken out of Maison: a place's model (lieux.js) drawn with
// three.js, which the APP gives (`createView(THREE, stage)`): each app pins and serves its own three.js from its own
// origin, and this module imports none. Drawn on demand, never in a loop. An invisible ceiling over each walled room still
// casts its shadow, so the sun comes in through the openings only. Served as it is at /kit.
import { LIGHTS } from "./lieux-dress.js";
import { createQuality } from "./lieux-quality.js";
import { createLighting, createStage } from "./lieux-stage.js";
import { buildModel } from "./lieux.js";

// --- the camera, on a sphere around the place's centre ---

/** The polar angle's bounds (radians from straight up) and the distance's bounds (metres). */
export const PHI_MIN = 0.2;
export const PHI_MAX = 1.45;
export const RAD_MIN = 4;
export const RAD_MAX = 60;

/** @typedef {{ th: number, ph: number, rad: number, cx: number, cz: number }} Orbit */

/**
 * The orbit a scene opens on: seen from the south-east and above, far enough to see the whole place
 * with a margin around it.
 * @param {{ center: { x: number, z: number }, size: number }} model
 * @returns {Orbit}
 */
export function initialOrbit(model) {
  return { th: 0.6, ph: 0.95, rad: Math.max(RAD_MIN, Math.min(RAD_MAX, (model.size + 2.4) * 1.5)), cx: model.center.x, cz: model.center.z };
}

/**
 * The camera's position for an orbit.
 * @param {Orbit} o
 * @returns {[number, number, number]}
 */
export function cameraPosition(o) {
  return [o.cx + o.rad * Math.sin(o.ph) * Math.sin(o.th), o.rad * Math.cos(o.ph), o.cz + o.rad * Math.sin(o.ph) * Math.cos(o.th)];
}

/**
 * The orbit after a drag of (dx, dy) pixels from where it started: sideways turns, up and down tilts, within bounds.
 * @param {Orbit} start
 * @param {number} dx
 * @param {number} dy
 * @returns {Orbit}
 */
export function dragOrbit(start, dx, dy) {
  return { ...start, th: start.th - dx * 0.008, ph: Math.max(PHI_MIN, Math.min(PHI_MAX, start.ph - dy * 0.006)) };
}

/**
 * The orbit after a zoom: a factor above 1 moves away, below 1 comes closer, within bounds.
 * @param {Orbit} o
 * @param {number} factor
 * @returns {Orbit}
 */
export function zoomOrbit(o, factor) {
  return { ...o, rad: Math.max(RAD_MIN, Math.min(RAD_MAX, o.rad * factor)) };
}

// --- the scene ---

/**
 * @typedef {{ floorColor?: (usage: string) => string | number, itemColor?: (item: import("./lieux.js").ItemBox) => string | number }} Colors
 * @typedef {{ on: boolean, dir: [number, number, number] }} Sun as `sunDirection` gives it (lieux-sun.js)
 */

/** The colours when the app gives none. */
export const COLORS = { floor: 0xd8d2c4, item: 0xb98f63, wall: 0xf4f1ea, glass: 0x7cc4ff, door: 0x8a5a33, ground: 0xcfd6c4 };

/**
 * A room's floor or ceiling at height `y`, `grow` metres wider: a plane over its box, or its polygon's shape (drawn in x
 * and −z, then laid flat, so the plan's y becomes the scene's z), grown from the box's centre.
 * @param {any} THREE
 * @param {import("./lieux.js").Floor} f
 * @param {number} y
 * @param {number} grow
 * @param {any} material
 */
function flat(THREE, f, y, grow, material) {
  let mesh;
  if (f.points) {
    const kx = (f.sx + grow) / f.sx, kz = (f.sz + grow) / f.sz;
    const shape = new THREE.Shape(f.points.map(([px, pz]) => new THREE.Vector2(f.x + (px - f.x) * kx, -(f.z + (pz - f.z) * kz))));
    mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
    mesh.position.set(0, y, 0);
  } else {
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(f.sx + grow, f.sz + grow), material);
    mesh.position.set(f.x, y, f.z);
  }
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/**
 * A model's meshes in one three.js group, without a renderer. Each mesh says what it draws in `userData`: a `part`
 * (floor, wall, glass, door, item, ceiling, ground) and the id of its room, wall or item.
 * @param {any} THREE
 * @param {ReturnType<typeof buildModel>} model
 * @param {Colors} [colors]
 * @returns {any} a THREE.Group
 */
export function buildScene(THREE, model, { floorColor = () => COLORS.floor, itemColor = () => COLORS.item } = {}) {
  const group = new THREE.Group();
  /** @param {any} mesh @param {{ part: string, [key: string]: unknown }} userData @param {boolean} casts @param {boolean} receives */
  const add = (mesh, userData, casts, receives) => { Object.assign(mesh, { userData, castShadow: casts, receiveShadow: receives }); group.add(mesh); };
  const solid = (/** @type {string | number} */ color, more = {}) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.9, ...more });
  const materials = { wall: solid(COLORS.wall), glass: solid(COLORS.glass, { transparent: true, opacity: 0.25 }), door: solid(COLORS.door) };
  /** @param {{ x: number, y: number, z: number, sx: number, sy: number, sz: number, ry: number }} b @param {any} material */
  const box = (b, material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.sx, b.sy, b.sz), material);
    mesh.position.set(b.x, b.y, b.z);
    mesh.rotation.y = b.ry;
    return mesh;
  };
  for (const f of model.floors) add(flat(THREE, f, 0.001, 0, solid(floorColor(f.usage), { roughness: 1, side: THREE.DoubleSide })), { part: "floor", roomId: f.roomId }, false, true);
  for (const b of model.boxes) add(box(b, materials[b.kind]), { part: b.kind, roomId: b.roomId, wallId: b.wallId }, b.kind !== "glass", true);
  for (const o of model.items) add(box(o, solid(itemColor(o))), { part: "item", itemId: o.itemId }, true, true);
  // The ceiling: drawn nowhere (no colour, no depth), but it casts the shadow that keeps the sun to the openings. One per
  // walled room, a wall's thickness wider, so that no light leaks at the tops of the walls.
  const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  for (const f of model.floors) if (f.walled) add(flat(THREE, f, f.height, 0.1, hidden), { part: "ceiling", roomId: f.roomId }, true, false);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), solid(COLORS.ground, { roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(model.center.x, -0.01, model.center.z);
  add(ground, { part: "ground" }, false, true);
  return group;
}

/** Frees what a scene's meshes hold on the graphics card. @param {any} group */
export function disposeScene(group) {
  group.traverse((/** @type {any} */ o) => { o.geometry?.dispose(); o.material?.dispose(); });
}

/**
 * How a place is drawn. `sun`: where it stands (below the horizon: night), none: an even light with no shadow of its own;
 * `dark`: the page's theme, for the sky; `extra`: the app's own meshes added to the scene (freed with it); `dress` and
 * `light`: for a dressed view, what the place is made of and its light (lieux-dress.js)
 * @typedef {{ sun?: Sun | null, dark?: boolean, extra?: (group: any, model: ReturnType<typeof buildModel>) => void,
 *   dress?: import("./lieux-dress.js").Dress, light?: import("./lieux-dress.js").Light }} How
 * @typedef {{ build: (place: import("./lieux.js").Place, how: How, group: any) => ReturnType<typeof buildModel>,
 *   move: (items: import("./lieux.js").Item[]) => void, at: (ray: any) => string | null, highlight: (id: string | null) => void, door: (id: string, angle: number) => boolean, facing: (eye: { x: number, z: number }) => void, dispose: () => void,
 *   sun: any, even: any }} Drawing `sun`, `even`: its two lights
 */

/** Plain colours: buildScene, and its light. @param {any} THREE @param {any} scene @param {Colors} colors @returns {Drawing} */
function plainWith(THREE, scene, colors) {
  const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x8a7a66, 1.5);
  const sunLight = new THREE.DirectionalLight(0xfff1cf, 2.2);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.bias = -0.0005;
  scene.add(hemi, sunLight, sunLight.target);
  /** @type {any} */
  let all = null;
  const glow = (/** @type {string | null} */ id) => { for (const m of all?.children ?? []) if (m.userData.part === "item") m.material.emissive.set(m.userData.itemId === id ? 0x73501f : 0); };
  return {
    sun: sunLight, even: hemi,
    highlight: glow,
    at: (ray) => ray.intersectObject(all, true).find((/** @type {any} */ h) => h.object.userData.part !== "ceiling")?.object.userData.itemId ?? null,
    build(place, { sun = null, dark = false }, group) {
      const model = buildModel(place);
      all = buildScene(THREE, model, colors);
      group.add(all);
      const { x, z } = model.center, D = 40, day = !sun || sun.on;
      if (sun) sunLight.position.set(x + sun.dir[0] * D, Math.max(0.5, sun.dir[1] * D), z + sun.dir[2] * D);
      sunLight.target.position.set(x, 0, z);
      // The sky's light keeps the shaded floors readable; the sun's patches stand out over it.
      sunLight.intensity = sun?.on ? 2.6 : 0;
      hemi.intensity = !sun ? 2.6 : sun.on ? 1.5 : 0.4;
      shadowsOver(sunLight, model.size + 1);
      scene.background = new THREE.Color(day ? (dark ? 0x1b2333 : 0xe8f0ff) : 0x0d1117);
      return model;
    },
    move(items) {
      const now = new Map(buildModel({ format: "", id: "", nom: "", rooms: [], walls: [], windows: [], doors: [], items }).items.map((o) => [o.itemId, o]));
      for (const m of [...all.children]) {
        if (m.userData.part !== "item") continue;
        const o = now.get(m.userData.itemId);
        if (o) { m.position.set(o.x, o.y, o.z); m.rotation.y = o.ry; } else { all.remove(m); disposeScene(m); }
      }
    },
    door: () => false,
    facing: () => undefined,
    dispose: () => undefined,
  };
}

/** A light's shadows over the whole place. @param {any} light @param {number} half */
function shadowsOver(light, half) {
  Object.assign(light.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: 120 });
  light.shadow.camera.updateProjectionMatrix();
}

/** By day around a home: an even, white light, not a theatre's. */
export const DAYLIGHT = { ...LIGHTS.jour, sky: "#fbf8f1", ground: "#b3a592", amb: 2.5, power: 2.4, back: "#cfe0f3", wall: "#ece4d6" };
/** The sky and the ground around a home, by day in a light page, by day in a dark one, and at night. */
const AROUND = { light: ["#e8f0ff", "#c3ccb4"], dark: ["#1b2333", "#46504a"], night: ["#0d1117", "#1c2230"] };
/** Dressed: lieux-stage.js, in the light given, or the hour's. @param {any} THREE @param {any} scene @param {Parameters<typeof createStage>[1]} options @returns {Drawing} */
function dressedWith(THREE, scene, options = {}) {
  const set = createStage(THREE, options), lighting = createLighting(THREE, options);
  scene.add(set.group, lighting.group);
  let shade = false;
  return {
    sun: lighting.sun, even: lighting.hemi,
    build(place, { sun = null, dark = false, dress = {}, light }) {
      const model = set.build(place, dress);
      set.items(place.items);
      const L = light ?? (sun && !sun.on ? LIGHTS.nuit : DAYLIGHT), size = { w: model.size, d: model.size }, { x, z } = model.center;
      lighting.reach(size);
      const paint = set.colours(L), [sky, ground] = /** @type {[string, string]} */ (AROUND[sun && !sun.on ? "night" : dark ? "dark" : "light"]);
      const behind = lighting.light(L, { ...size, x, z }, place.items, light ? paint.ground : ground);
      scene.background = light ? behind : new THREE.Color(sky);
      // A stage is seen from its front; around a home the ground goes as far on each side.
      if (!light) lighting.ground.position.set(x, -0.32, z);
      lighting.ground.scale.setScalar(light ? 1 : Math.max(1, model.size / 10));
      shade = !!sun?.on;
      if (sun?.on) {
        const D = 40;
        lighting.sun.position.set(x + sun.dir[0] * D, Math.max(0.5, sun.dir[1] * D), z + sun.dir[2] * D);
        shadowsOver(lighting.sun, model.size + 1);
      }
      return model;
    },
    move: set.items, at: set.at, highlight: set.highlight, door: set.door,
    facing: (eye) => set.facing(eye, shade),
    dispose() { set.dispose(); lighting.dispose(); },
  };
}

/**
 * A 3D view in `stage` (its canvas is added there): a drag turns it, the wheel or a pinch zooms.
 * @param {any} THREE the app's three.js module
 * @param {HTMLElement} stage
 * @param {Colors & { label?: string, renderer?: any, onRender?: (orbit: Orbit) => void,
 *   dressed?: boolean | Parameters<typeof createStage>[1], quality?: import("./lieux-quality.js").Quality, effects?: import("./lieux-quality.js").Effects | null }} [options] `label`: the canvas's
 *   name for a screen reader; `renderer`: a renderer of the app's own; `onRender`: told each time the view is drawn (a
 *   compass that turns with it); `dressed`: floors, walls, doors, windows and furniture drawn as such (lieux-stage.js,
 *   whose options it takes) instead of plain colours; `floorColor` and `itemColor` are then not read; `quality`: how fine
 *   the image is, "leger" when not said, and `effects`: what "beau" needs (lieux-quality.js)
 */
export function createView(THREE, stage, { label = "Vue 3D", renderer: given, onRender, dressed = false, quality: asked = "leger", effects = null, ...colors } = {}) {
  const canvas = given?.domElement ?? document.createElement("canvas");
  canvas.classList.add("view3d");
  canvas.setAttribute("aria-label", label);
  canvas.setAttribute("role", "img");
  stage.appendChild(canvas);
  const renderer = given ?? new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = dressed ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  if (dressed) { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12; }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
  /** @type {any} */
  let group = null;
  /** @type {Orbit | null} */
  let orbit = null;
  /** The last place drawn, and how. @type {{ place: import("./lieux.js").Place, how: How } | null} */
  let last = null;
  const drawn = dressed ? dressedWith(THREE, scene, { ready: () => render(), ...(dressed === true ? {} : dressed) }) : plainWith(THREE, scene, colors);

  const quality = createQuality(THREE, { renderer, scene, camera, sun: drawn.sun, even: drawn.even, effects });
  /** The image at rest, refined once a frame until there is nothing to gain; then nothing runs. */
  let resting = 0;
  const rest = () => { cancelAnimationFrame(resting); resting = requestAnimationFrame(() => { if (quality.refine()) rest(); }); };

  function render() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h || !orbit) return;
    renderer.setPixelRatio(Math.min(quality.level.pixels, globalThis.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.position.set(...cameraPosition(orbit));
    camera.lookAt(orbit.cx, 0, orbit.cz);
    drawn.facing(camera.position);
    quality.draw();
    if (quality.level.corners) rest();
    onRender?.(orbit);
  }

  /**
   * Draws a place, keeping the camera where it was turned.
   * @param {import("./lieux.js").Place} place
   * @param {How} [how]
   */
  function update(place, how = {}) {
    if (group) { scene.remove(group); disposeScene(group); }
    last = { place, how };
    group = new THREE.Group();
    const model = drawn.build(place, how, group);
    how.extra?.(group, model);
    scene.add(group);
    quality.light();
    quality.matter();
    orbit = { ...(orbit ?? initialOrbit(model)), cx: model.center.x, cz: model.center.z };
    render();
    return model;
  }
  /**
   * The items somewhere else, in a place already drawn: its walls are not built again, so that an item follows a finger.
   * @param {import("./lieux.js").Item[]} items all of them
   */
  function move(items) {
    if (!last) return;
    last = { ...last, place: { ...last.place, items } };
    drawn.move(items);
    quality.matter();
    render();
  }
  /** The item at a point of the page (a pointer's clientX and clientY), or null. @param {number} x @param {number} y @returns {string | null} */
  function itemAt(x, y) {
    if (!last) return null;
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
    return drawn.at(ray);
  }
  /** Puts an item forward, null: none. @param {string | null} id */
  function highlight(id) { drawn.highlight(id); quality.matter(); render(); }
  /** Opens a door, 0 closed, 90 square to its wall, until the next `update`; false when no such door is drawn, as in a plain view. @param {string} id @param {number} angle */
  function door(id, angle) { const is = drawn.door(id, angle); if (is) render(); return is; }

  /** How fine the image is: a level sets it (a RangeError when there is no such level), nothing asks. @param {import("./lieux-quality.js").Quality} [next] */
  function fine(next) { if (next !== undefined) { quality.set(next); render(); } return quality.name; }
  if (asked !== "leger") quality.set(asked);

  // One pointer turns, two pinch.
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map();
  /** @type {{ orbit: Orbit | null, pts: Map<number, { x: number, y: number }> } | null} */
  let start = null;
  const at = (/** @type {PointerEvent} */ e) => ({ x: e.clientX, y: e.clientY });
  const down = (/** @type {PointerEvent} */ e) => {
    pointers.set(e.pointerId, at(e));
    canvas.setPointerCapture(e.pointerId);
    start = { orbit, pts: new Map(pointers) };
  };
  const drag = (/** @type {PointerEvent} */ e) => {
    if (!pointers.has(e.pointerId) || !start?.orbit) return;
    pointers.set(e.pointerId, at(e));
    const [a, b] = [...pointers.values()], [a0, b0] = [...start.pts.values()];
    if (a && a0 && !b) orbit = dragOrbit(start.orbit, a.x - a0.x, a.y - a0.y);
    else if (a && b && a0 && b0) {
      const d = Math.hypot(a.x - b.x, a.y - b.y), d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
      if (d > 0 && d0 > 0) orbit = zoomOrbit(start.orbit, d0 / d);
    }
    render();
  };
  const up = (/** @type {PointerEvent} */ e) => {
    pointers.delete(e.pointerId);
    start = pointers.size ? { orbit, pts: new Map(pointers) } : null;
  };
  /** Closer (a factor under 1) or farther: the + and − buttons, for a screen without a wheel. @param {number} factor */
  const zoom = (factor) => { if (orbit) { orbit = zoomOrbit(orbit, factor); render(); } };
  const wheel = (/** @type {WheelEvent} */ e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.1 : 0.9); };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", drag);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  const resize = new ResizeObserver(() => render());
  resize.observe(stage);

  return {
    canvas, update, move, itemAt, highlight, door, render, zoom, quality: fine,
    dispose() {
      resize.disconnect();
      if (quality.level.corners) cancelAnimationFrame(resting);
      quality.dispose();
      if (group) disposeScene(group);
      drawn.dispose();
      group = null;
      orbit = null;
      last = null;
      renderer.dispose();
      canvas.remove();
    },
  };
}
