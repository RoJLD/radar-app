// Lieux dressed: what surfaces look like up close (hub-apps ADR-2026-12-25-lieux-dressed-view), taken from Coulisses' La
// Générale (web/rendu.js, web/objets-3d.js): boards, tiles, grass, plaster, wood, cloth, drawn here once, in greys that the
// colour of each thing tints. No file, no network. And the sky behind a set, and the few shapes three.js does not have.
// three.js is given. Served as it is at /kit.

/** @typedef {any} Any */
/** @typedef {CanvasRenderingContext2D} Ctx */
/** @typedef {() => number} Dice */
const SIZE = 512;
/** The same drawing each time: a small generator of its own. */
const dice = (/** @type {number} */ seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const grey = (/** @type {number} */ v, a = 1) => `rgba(${v},${v},${v},${a})`;

/** Lines that run along the wood. @param {Ctx} x @param {Dice} r @param {number} left @param {number} top @param {number} wide @param {number} high @param {number} n */
function grain(x, r, left, top, wide, high, n) {
  for (let i = 0; i < n; i++) {
    const y = top + r() * high, dark = r() < 0.6;
    x.strokeStyle = grey(dark ? 60 : 255, 0.05 + r() * 0.1); x.lineWidth = 0.6 + r() * 1.6;
    x.beginPath(); x.moveTo(left, y); x.bezierCurveTo(left + wide * 0.3, y + (r() - 0.5) * 7, left + wide * 0.7, y + (r() - 0.5) * 7, left + wide, y); x.stroke();
  }
}
const specks = (/** @type {Ctx} */ x, /** @type {Dice} */ r, /** @type {number} */ n, /** @type {number} */ size, /** @type {number} */ dark, /** @type {number} */ light, /** @type {number} */ a) => { for (let i = 0; i < n; i++) { x.fillStyle = grey(r() < 0.5 ? dark : light, a * r()); x.fillRect(r() * SIZE, r() * SIZE, size * (0.5 + r()), size * (0.5 + r())); } };

/** Each: [how many metres the drawing covers, what draws it]. @type {Record<string, [number, (x: Ctx, r: Dice) => void]>} */
const DRAWN = {
  parquet: [2, (x, r) => {
    const n = 14, high = SIZE / n;
    for (let i = 0; i < n; i++) {
      const cut = r() * SIZE;
      for (const [a, b] of /** @type {[number, number][]} */ ([[0, cut], [cut, SIZE]])) {
        x.save(); x.beginPath(); x.rect(a, i * high, b - a, high); x.clip();
        x.fillStyle = grey(Math.round(205 + r() * 50)); x.fillRect(a, i * high, b - a, high); grain(x, r, a, i * high, b - a, high, 9); x.restore();
        x.fillStyle = grey(40, 0.55); x.fillRect(b - 1, i * high, 2, high);
      }
      x.fillStyle = grey(30, 0.6); x.fillRect(0, i * high - 1, SIZE, 2);
    }
  }],
  carrelage: [2, (x, r) => { const n = 5, k = SIZE / n; x.fillStyle = grey(150); x.fillRect(0, 0, SIZE, SIZE); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { x.fillStyle = grey(Math.round(((i + j) % 2 ? 236 : 218) + r() * 18)); x.fillRect(i * k + 2, j * k + 2, k - 4, k - 4); } }],
  pave: [2, (x, r) => {
    const n = 9, k = SIZE / n;
    x.fillStyle = grey(110); x.fillRect(0, 0, SIZE, SIZE);
    for (let j = 0; j < n; j++) for (let i = -1; i <= n; i++) { x.fillStyle = grey(Math.round(190 + r() * 60)); x.beginPath(); x.roundRect((i + (j % 2) / 2) * k + 2, j * k + 2, k - 4, k - 4, 9); x.fill(); }
    specks(x, r, 1500, 2, 90, 255, 0.25);
  }],
  herbe: [2, (x, r) => { x.fillStyle = grey(200); x.fillRect(0, 0, SIZE, SIZE); for (let i = 0; i < 9000; i++) { const a = r() * SIZE, b = r() * SIZE; x.strokeStyle = grey(r() < 0.5 ? 110 : 255, 0.3); x.lineWidth = 1.2; x.beginPath(); x.moveTo(a, b); x.lineTo(a + (r() - 0.5) * 5, b - 4 - r() * 8); x.stroke(); } }],
  terre: [2, (x, r) => { x.fillStyle = grey(215); x.fillRect(0, 0, SIZE, SIZE); specks(x, r, 5000, 5, 120, 255, 0.35); specks(x, r, 260, 12, 90, 250, 0.4); }],
  moquette: [1, (x, r) => { x.fillStyle = grey(225); x.fillRect(0, 0, SIZE, SIZE); specks(x, r, 14000, 3, 150, 255, 0.4); }],
  noir: [2, (x, r) => { x.fillStyle = grey(225); x.fillRect(0, 0, SIZE, SIZE); specks(x, r, 900, 9, 160, 255, 0.12); for (let i = 0; i < 4; i++) { x.fillStyle = grey(70, 0.5); x.fillRect(0, (i * SIZE) / 4, SIZE, 1.5); } }],
  mur: [2, (x, r) => { x.fillStyle = grey(244); x.fillRect(0, 0, SIZE, SIZE); for (let i = 0; i < 8; i++) { x.fillStyle = grey(i % 2 ? 255 : 226, 0.55); x.fillRect((i * SIZE) / 8, 0, SIZE / 8, SIZE); } specks(x, r, 3000, 4, 205, 255, 0.16); }],
  bois: [1, (x, r) => { x.fillStyle = grey(232); x.fillRect(0, 0, SIZE, SIZE); grain(x, r, 0, 0, SIZE, SIZE, 170); }],
  tissu: [0.5, (x, r) => { x.fillStyle = grey(236); x.fillRect(0, 0, SIZE, SIZE); for (let i = 0; i < SIZE; i += 6) { x.fillStyle = grey(200, 0.28); x.fillRect(i, 0, 2, SIZE); x.fillRect(0, i, SIZE, 2); } specks(x, r, 5000, 3, 190, 255, 0.22); }],
};

/** `of(name)`: a drawing to lay on a material, the same one each time; its own unit is the metre. `light`: a small device. @param {Any} THREE */
export function createSurfaces(THREE, light = false) {
  /** @type {Map<string, Any>} */
  const made = new Map();
  return {
    /** @param {string} name */
    of(name) {
      if (made.has(name)) return made.get(name);
      const [metres, draw] = /** @type {[number, (x: Ctx, r: Dice) => void]} */ (DRAWN[name] ?? DRAWN.parquet), c = document.createElement("canvas"), x = /** @type {Ctx} */ (c.getContext("2d"));
      c.width = c.height = SIZE;
      draw(x, dice(name.length * 7919 + name.charCodeAt(0)));
      const map = new THREE.CanvasTexture(c);
      map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(1 / metres, 1 / metres); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = light ? 2 : 8;
      made.set(name, map);
      return map;
    },
    dispose: () => { for (const m of made.values()) m.dispose(); made.clear(); },
  };
}

/** The sky behind the set: a little lighter towards the ground. `at(back, glow)` gives it in these colours. @param {Any} THREE */
export function createSky(THREE) {
  const c = document.createElement("canvas"), x = /** @type {Ctx} */ (c.getContext("2d")), map = new THREE.CanvasTexture(c);
  c.width = 2; c.height = 256; map.colorSpace = THREE.SRGBColorSpace;
  let was = "";
  return {
    /** @param {string} top @param {string} low */
    at(top, low) {
      if (was !== top + low) { was = top + low; const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, top); g.addColorStop(0.72, low); g.addColorStop(1, top); x.fillStyle = g; x.fillRect(0, 0, 2, 256); map.needsUpdate = true; }
      return map;
    },
    dispose: () => map.dispose(),
  };
}
/** What fades towards its edge: the ground of the house, that no line cuts from the sky. @param {Any} THREE */
export function fading(THREE) {
  const c = document.createElement("canvas"), x = /** @type {Ctx} */ (c.getContext("2d"));
  c.width = c.height = 256;
  const g = x.createRadialGradient(128, 128, 20, 128, 128, 128);
  g.addColorStop(0, "#fff"); g.addColorStop(0.45, "#bbb"); g.addColorStop(1, "#000"); x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/** A box of its own size, in metres, whose drawing keeps its scale. `along`: the wood runs along its longest side. @param {Any} THREE @param {number} w @param {number} h @param {number} d */
export function sized(THREE, w, h, d, along = false) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const [a, b] = /** @type {[number, number]} */ (faces[i >> 2]), u = uv.getX(i) * a, v = uv.getY(i) * b;
    if (along && b > a) uv.setXY(i, v, u); else uv.setXY(i, u, v);
  }
  return g;
}
/** A cushion: a box whose edges are rounded, `r` metres. @param {Any} THREE @param {number} w @param {number} h @param {number} d @param {number} r */
export function soft(THREE, w, h, d, r) {
  const n = 5, g = new THREE.BoxGeometry(1, 1, 1, n, n, n), p = g.attributes.position, uv = g.attributes.uv, N = g.attributes.normal, k = Math.min(r, w / 2, h / 2, d / 2);
  const flat = /** @type {[number, number, number]} */ ([w / 2 - k, h / 2 - k, d / 2 - k]), v = new THREE.Vector3(), at = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    at.fromBufferAttribute(p, i);
    // Its middle row of squares makes the flat of the face, the others the round.
    v.set(at.x - Math.sign(at.x) * 0.1, at.y - Math.sign(at.y) * 0.1, at.z - Math.sign(at.z) * 0.1).normalize();
    p.setXYZ(i, Math.sign(at.x) * flat[0] + v.x * k, Math.sign(at.y) * flat[1] + v.y * k, Math.sign(at.z) * flat[2] + v.z * k);
    N.setXYZ(i, v.x, v.y, v.z); uv.setXY(i, p.getX(i) + p.getZ(i), p.getY(i) + p.getZ(i));
  }
  return g;
}
/** Many pieces as one, so that a shelf full of books is drawn at once. Each piece is freed. @param {Any} THREE @param {Any[]} pieces */
export function joined(THREE, pieces) {
  let n = 0, k = 0;
  for (const g of pieces) { n += g.attributes.position.count; k += g.index.count; }
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), I = n > 65_535 ? new Uint32Array(k) : new Uint16Array(k), out = new THREE.BufferGeometry();
  let at = 0, to = 0;
  for (const g of pieces) {
    P.set(g.attributes.position.array, at * 3); N.set(g.attributes.normal.array, at * 3); U.set(g.attributes.uv.array, at * 2);
    for (let i = 0; i < g.index.count; i++) I[to++] = g.index.getX(i) + at;
    at += g.attributes.position.count;
    g.dispose();
  }
  out.setAttribute("position", new THREE.BufferAttribute(P, 3)); out.setAttribute("normal", new THREE.BufferAttribute(N, 3)); out.setAttribute("uv", new THREE.BufferAttribute(U, 2)); out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}
