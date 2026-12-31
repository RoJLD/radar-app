// The body in 3D (ADR-2026-12-30-corps-common-body): a layer's pieces (corps.js) drawn with three.js, which the APP
// gives (`createView(THREE, stage)`): each app pins and serves its own three.js from its own origin, and this module
// imports none. Drawn on demand, never in a loop. Served as it is at /kit.
//
// x negative is the body's right, y is up, z is forward. A piece whose left half is a mirror is drawn twice, the
// second time mirrored in x (corps.js's mirrorX), so that a click tells the two halves apart.
import { mirrorX } from "./corps.js";

/** @typedef {import("./corps.js").Piece} Piece */

/** The sides a view opens on: the angle around the body (radians, 0 in front) and the tilt. */
export const SIDES = /** @type {const} */ ({ face: [0, 1.45], dos: [Math.PI, 1.45], gauche: [Math.PI / 2, 1.45], droite: [-Math.PI / 2, 1.45], haut: [0, 0.35] });
/** @typedef {keyof typeof SIDES} Side */

/** The tilt's bounds (radians from straight up) and how near and far the camera may be, in heights of what is drawn. */
export const PHI_MIN = 0.1;
export const PHI_MAX = 3.04;
export const RAD_MIN = 0.3;
export const RAD_MAX = 4;

/** @typedef {{ th: number, ph: number, rad: number, cy: number, height: number }} Orbit */

/**
 * The orbit a drawing opens on, from the box of what is drawn: in front, the whole of it in the frame.
 * @param {{ height: number, middle: number }} seen its height and the height of its middle, in metres
 * @param {Side} [side]
 * @returns {Orbit}
 */
export function initialOrbit(seen, side = "face") {
  const [th, ph] = SIDES[side];
  return { th, ph, rad: 1.6, cy: seen.middle, height: Math.max(seen.height, 0.01) };
}

/**
 * The camera's position for an orbit, in metres: its distance is a multiple of the height of what is drawn.
 * @param {Orbit} o
 * @returns {[number, number, number]}
 */
export function cameraPosition(o) {
  const r = o.rad * o.height;
  return [r * Math.sin(o.ph) * Math.sin(o.th), o.cy + r * Math.cos(o.ph), r * Math.sin(o.ph) * Math.cos(o.th)];
}

/** The orbit after a drag of (dx, dy) pixels from where it started: sideways turns, up and down tilts, within bounds. */
export function dragOrbit(/** @type {Orbit} */ start, /** @type {number} */ dx, /** @type {number} */ dy) {
  return { ...start, th: start.th - dx * 0.008, ph: Math.max(PHI_MIN, Math.min(PHI_MAX, start.ph - dy * 0.006)) };
}

/** The orbit after a zoom: a factor above 1 moves away, below 1 comes closer, within bounds. */
export function zoomOrbit(/** @type {Orbit} */ o, /** @type {number} */ factor) {
  return { ...o, rad: Math.max(RAD_MIN, Math.min(RAD_MAX, o.rad * factor)) };
}

/** The orbit turned to a side, its distance kept. */
export function orbitToward(/** @type {Orbit} */ o, /** @type {Side} */ side) {
  const [th, ph] = SIDES[side];
  return { ...o, th, ph };
}

// --- the scene ---

/** What a piece is drawn in when the app says nothing: the lit ones in the accent, the rest pale and see-through. */
export const COLORS = { lit: 0xd2004f, pale: 0xcfe4ec };

/**
 * @typedef {{ lit?: (piece: Piece) => boolean, color?: (piece: Piece, lit: boolean) => number | string,
 *   opacity?: (piece: Piece, lit: boolean) => number, colors?: { lit: number | string, pale: number | string } }} Look
 *   how the pieces are dressed; `lit` says which ones the page is speaking about
 */

/**
 * The pieces of one or more layers as a three.js group: one mesh per piece drawn, and a second, mirrored one for a
 * piece whose left half is a mirror. Each mesh's `userData` holds the piece's id, its French name, its group, the
 * app's own key, its depth, whether the page lit it and which side it is (`r`, `l`, or null when it is not paired),
 * so that a click or a raycast names what was hit without reading the geometry again.
 * @param {typeof import("three")} THREE the app's own three.js
 * @param {{ pieces: Piece[] }[]} layers the layers decoded, drawn in the order given
 * @param {Look} [look]
 * @returns {import("three").Group}
 */
export function buildParts(THREE, layers, look = {}) {
  const colors = look.colors ?? COLORS;
  const group = new THREE.Group();
  group.name = "corps";
  for (const layer of layers) {
    for (const piece of layer.pieces) {
      const lit = look.lit ? look.lit(piece) === true : false;
      const color = look.color ? look.color(piece, lit) : (lit ? colors.lit : colors.pale);
      const opacity = look.opacity ? look.opacity(piece, lit) : (lit ? 1 : 0.22);
      const halves = piece.mirrored ? [{ positions: piece.positions, index: piece.index, side: "r" }, { ...mirrorX(piece), side: "l" }] : [{ positions: piece.positions, index: piece.index, side: null }];
      for (const half of halves) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(half.positions, 3));
        geometry.setIndex(new THREE.BufferAttribute(half.index, 1));
        geometry.computeVertexNormals();
        const material = new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData = { en: piece.en, n: piece.n, group: piece.group, key: piece.key, depth: piece.depth, side: half.side, lit };
        group.add(mesh);
      }
    }
  }
  return group;
}

/** The height of what a group holds, and the height of its middle: what a view opens on. */
export function seenOf(/** @type {typeof import("three")} */ THREE, /** @type {import("three").Object3D} */ group) {
  const box = new THREE.Box3().setFromObject(group);
  if (!Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) return { height: 1.7, middle: 0.85 };
  return { height: box.max.y - box.min.y, middle: (box.max.y + box.min.y) / 2 };
}

/**
 * A view of the body in an element. The app gives three.js, and may give its own renderer; WebGL may be missing, and
 * then this returns null and the page shows what it has instead (a drawing, a list of names).
 * @param {typeof import("three")} THREE
 * @param {HTMLElement} stage
 * @param {{ label?: string, look?: Look, side?: Side, renderer?: unknown, onRender?: (orbit: Orbit) => void,
 *   onPick?: (hit: Record<string, unknown> | null) => void }} [options]
 */
export function createView(THREE, stage, options = {}) {
  /** @type {import("three").WebGLRenderer} */
  let renderer;
  /** @type {HTMLCanvasElement} */
  let canvas;
  if (options.renderer) {
    renderer = /** @type {import("three").WebGLRenderer} */ (options.renderer);
    canvas = /** @type {HTMLCanvasElement} */ (renderer.domElement);
  } else {
    canvas = /** @type {HTMLCanvasElement} */ (document.createElement("canvas"));
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    } catch {
      return null;
    }
  }
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 2));
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", options.label ?? "Le corps en trois dimensions");
  stage.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 40);
  const sky = new THREE.HemisphereLight(0xffffff, 0x8a7a78, 1.9);
  const lamp = new THREE.DirectionalLight(0xffffff, 0.8);
  lamp.position.set(0.4, 0.6, 1);
  camera.add(lamp);
  scene.add(sky, camera);

  /** @type {import("three").Group | null} */
  let body = null;
  let orbit = initialOrbit({ height: 1.7, middle: 0.85 }, options.side ?? "face");

  const render = () => {
    if (!body) return; // nothing to draw yet
    const w = Math.max(stage.clientWidth || 1, 1);
    const h = Math.max(stage.clientHeight || 1, 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const [x, y, z] = cameraPosition(orbit);
    camera.position.set(x, y, z);
    camera.lookAt(0, orbit.cy, 0);
    renderer.render(scene, camera);
    options.onRender?.(orbit);
  };
  const sized = new ResizeObserver(() => render());
  sized.observe(stage);

  /** @type {{ x: number, y: number, start: Orbit } | null} */
  let drag = null;
  const down = (/** @type {PointerEvent} */ e) => { drag = { x: e.clientX, y: e.clientY, start: orbit }; canvas.setPointerCapture?.(e.pointerId); };
  const move = (/** @type {PointerEvent} */ e) => { if (!drag) return; orbit = dragOrbit(drag.start, e.clientX - drag.x, e.clientY - drag.y); render(); };
  const up = () => { drag = null; };
  const wheel = (/** @type {WheelEvent} */ e) => { e.preventDefault(); orbit = zoomOrbit(orbit, e.deltaY > 0 ? 1.1 : 1 / 1.1); render(); };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });

  /** @type {((hit: Record<string, unknown> | null) => void) | null} */
  const onPick = options.onPick ?? null;
  const click = (/** @type {PointerEvent} */ e) => {
    if (!body) return;
    const box = canvas.getBoundingClientRect();
    const point = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(point, camera);
    const hit = ray.intersectObjects(body.children, false).find((h) => h.object.userData?.en);
    onPick?.(hit ? { ...hit.object.userData, distance: hit.distance } : null);
  };
  if (onPick) canvas.addEventListener("click", click);

  const clear = () => {
    if (!body) return;
    for (const child of body.children) {
      const mesh = /** @type {import("three").Mesh} */ (child);
      mesh.geometry.dispose();
      const material = /** @type {import("three").Material} */ (mesh.material);
      material.dispose();
    }
    scene.remove(body);
    body = null;
  };

  return {
    /** Draws the layers given, in place of what was drawn before. */
    show(/** @type {{ pieces: Piece[] }[]} */ layers, /** @type {Look} */ look = options.look ?? {}) {
      clear();
      body = buildParts(THREE, layers, look);
      scene.add(body);
      const seen = seenOf(THREE, body);
      orbit = { ...orbit, cy: seen.middle, height: seen.height };
      render();
      return body;
    },
    /** Turns to a side: face, dos, gauche, droite, haut. */
    view(/** @type {Side} */ side) { orbit = orbitToward(orbit, side); render(); },
    zoom(/** @type {number} */ factor) { orbit = zoomOrbit(orbit, factor); render(); },
    render,
    get orbit() { return orbit; },
    dispose() {
      sized.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      if (onPick) canvas.removeEventListener("click", click);
      clear();
      renderer.dispose();
      canvas.remove();
    },
  };
}
