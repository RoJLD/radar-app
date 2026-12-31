// Lieux, how fine the image is, in three levels (ADR-2026-12-27-lieux-quality-levels), over any scene lieux-stage.js
// draws. "leger": the image as the app sets it up, for a small device or a headset. "equilibre": the sky and the room are
// reflected, the drawings gain relief, floors shine a little. "beau": shadows settle in the corners and under the furniture
// too, and the image refines while nothing moves: softer sun shadows, clean edges. three.js is given, and for "beau" one of
// its effects, which the app serves beside it. Served as it is at /kit.

/** @typedef {any} Any */
/** @typedef {"leger" | "equilibre" | "beau"} Quality */
/** three.js's own, from its examples/jsm/postprocessing/GTAOPass.js. @typedef {{ GTAOPass: Any }} Effects */

/** The levels, from the lightest. `pixels`: how many device pixels are worth drawing for one of the page; `shadow`: the side of the sun's shadow map. @type {Record<Quality, { pixels: number, shadow: number, rich: boolean, corners: boolean }>} */
export const QUALITIES = {
  leger: { pixels: 2, shadow: 0, rich: false, corners: false },
  equilibre: { pixels: 2, shadow: 2048, rich: true, corners: false },
  beau: { pixels: 2, shadow: 4096, rich: true, corners: true },
};
/** How many images are averaged at rest, and the sun's half width as seen from what it lights. */
export const IMAGES = 24;
const SUN = 0.015;
/** The golden angle: images spread over the sun and over a pixel without falling twice at the same place. */
const TURN = 2.399963;

/**
 * What the even light gives up to the reflections, and what these are worth: the same light in all, so that a mood stays the
 * app's own. The second figure is measured on the set below, by its mean brightness (0.63) times pi.
 * @param {number} whole the even light's intensity, as the app set it
 */
export const share = (whole) => ({ even: whole * 0.62, around: (whole * 0.38) / (0.63 * Math.PI) });

/**
 * `sun`: the light whose shadows refine. `even`: the hemisphere light that gives way to the reflections. `effects`: without
 * them "beau" is drawn as "equilibre". The renderer's `shadowMap.autoUpdate` stays the app's.
 * @param {Any} THREE
 * @param {{ renderer: Any, scene: Any, camera: Any, sun: Any, even?: Any, effects?: Effects | null }} what
 */
export function createQuality(THREE, { renderer: R, scene, camera, sun, even = null, effects = null }) {
  /** @type {Quality} */
  let name = "leger";
  let level = QUALITIES.leger, done = 0, w = 0, h = 0;
  const usual = { shadow: sun.shadow.mapSize.x, environment: scene.environment ?? null, amount: scene.environmentIntensity ?? 1 };
  /** The even light as the app set it, before its part went to the reflections. @type {number | null} */
  let whole = null;
  /** The surroundings that are only seen reflected. @type {Any} */
  let around = null;
  /** @type {Any} */
  let T = null;
  /** The materials changed, and how they were. @type {Map<Any, { roughness: number, bumpMap: Any, bumpScale: number }>} */
  const changed = new Map();

  /** A small set nobody sees but in what shines: a light room, a warm floor, two large windows. */
  function reflections() {
    const s = new THREE.Scene();
    const add = (/** @type {Any} */ g, /** @type {string} */ c, /** @type {number} */ k, /** @type {number[]} */ at) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(...at); s.add(m); };
    add(new THREE.BoxGeometry(12, 7, 12), "#cfc4b4", 0.62, [0, 1.5, 0]);
    add(new THREE.PlaneGeometry(11.9, 11.9).rotateX(-Math.PI / 2), "#8a6a4a", 0.5, [0, -1.9, 0]);
    add(new THREE.PlaneGeometry(11.9, 11.9).rotateX(Math.PI / 2), "#f2efe8", 1, [0, 4.9, 0]);
    add(new THREE.PlaneGeometry(4, 3), "#dcebff", 7, [-1, 1.6, 5.9]);
    add(new THREE.PlaneGeometry(3, 2.4).rotateY(Math.PI / 2), "#dcebff", 5, [-5.9, 1.6, 1]);
    const from = new THREE.PMREMGenerator(R), target = from.fromScene(s, 0.03);
    from.dispose();
    s.traverse((/** @type {Any} */ o) => { o.geometry?.dispose(); o.material?.dispose(); });
    return target;
  }

  /**
   * Relief and shine on what the scene holds now, read from the drawings its materials already have: call it once something
   * was built or added. A mesh with `userData.flat` is left alone. Undone at "leger".
   */
  function matter() {
    /** @type {Set<Any>} */
    const met = new Set();
    if (level.rich) scene.traverse((/** @type {Any} */ o) => {
      if (!o.isMesh || o.userData.flat) return;
      const floor = o.userData.part === "floor";
      for (const m of [o.userData.drawn ?? o.material].flat()) {
        if (!m?.isMeshStandardMaterial || met.has(m)) continue;
        met.add(m);
        const was = changed.get(m) ?? { roughness: m.roughness, bumpMap: m.bumpMap ?? null, bumpScale: m.bumpScale };
        changed.set(m, was);
        const bump = was.bumpMap ?? m.map ?? null;
        if (m.bumpMap !== bump) { m.bumpMap = bump; m.needsUpdate = true; }
        m.bumpScale = was.bumpMap ? was.bumpScale : floor ? 1.2 : 1;
        m.roughness = floor ? Math.min(was.roughness, 0.42) : was.roughness;
      }
    });
    for (const [m, was] of changed) if (!met.has(m)) { if (m.bumpMap !== was.bumpMap) m.needsUpdate = true; Object.assign(m, was); changed.delete(m); }
    scene.environment = level.rich ? (around ??= reflections()).texture : usual.environment;
  }

  const drop = () => { if (!T) return; for (const x of [T.a, T.b, T.mean, T.ao, T.sheet.geometry, T.mix, T.show]) x.dispose(); T = null; };

  /** @param {Quality} next */
  function set(next) {
    if (!Object.hasOwn(QUALITIES, next)) throw new RangeError(`no such quality: ${String(next)}`);
    name = next; level = next === "beau" && !effects ? { ...QUALITIES.beau, corners: false } : QUALITIES[next]; done = 0;
    const side = Math.max(level.shadow, usual.shadow);
    if (sun.shadow.mapSize.x !== side) { sun.shadow.mapSize.setScalar(side); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    R.shadowMap.needsUpdate = true;
    if (!level.corners) drop();
    matter(); split();
  }

  /**
   * The light of the moment was set: gives the reflections their part of it, taken from the even light. Call it each time the
   * even light's intensity was written, before `draw`.
   */
  function light() { whole = even ? even.intensity : null; split(); }
  function split() {
    const k = share(whole ?? 2);
    scene.environmentIntensity = level.rich ? k.around : usual.amount;
    if (even && whole !== null) even.intensity = level.rich ? k.even : whole;
  }

  function prepare() {
    const size = R.getDrawingBufferSize(new THREE.Vector2());
    if (T && size.x === w && size.y === h) return;
    w = size.x; h = size.y;
    if (T) { for (const t of [T.a, T.b, T.mean, T.ao]) t.setSize(w, h); return; }
    const { GTAOPass } = /** @type {Effects} */ (effects);
    const target = (/** @type {object} */ o) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, ...o });
    T = { a: target({ samples: 4 }), b: target({ depthBuffer: false }), mean: target({ depthBuffer: false }), ao: new GTAOPass(scene, camera, w, h), sheet: new THREE.Mesh(new THREE.PlaneGeometry(2, 2)),
      mix: sheetOf("gl_FragColor = texture2D(map, at);", { blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor, toneMapped: false }),
      show: sheetOf("vec4 c = texture2D(map, at); gl_FragColor = vec4(c.rgb / max(c.a, 1e-4), c.a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>", { transparent: true }) };
    T.sheet.frustumCulled = false;
    T.ao.updateGtaoMaterial({ radius: 0.85, distanceExponent: 1.5, thickness: 0.6, scale: 2.3, samples: 16 });
    T.ao.updatePdMaterial({ radius: 9, samples: 16, rings: 2 });
    T.ao.blendIntensity = 1;
  }
  /** A material over the whole image, that reads a picture. @param {string} code @param {object} more */
  const sheetOf = (code, more) => new THREE.ShaderMaterial({ uniforms: { map: { value: null } }, depthTest: false, depthWrite: false, ...more,
    vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: `uniform sampler2D map; varying vec2 at; void main() { ${code}\n}` });
  const flat = new THREE.Camera(), behind = new THREE.Scene();
  /** @param {Any} material @param {Any} texture */
  const lay = (material, texture) => { T.sheet.material = material; material.uniforms.map.value = texture; R.render(T.sheet, flat); };
  /** The mean, on the screen: over the background as the renderer draws it alone, which it leaves out of the tone mapping. */
  function show() {
    const clears = R.autoClear;
    behind.background = scene.background; behind.backgroundIntensity = scene.backgroundIntensity ?? 1; behind.backgroundBlurriness = scene.backgroundBlurriness ?? 0;
    R.autoClear = true; R.render(behind, camera);
    R.autoClear = false; lay(T.show, T.mean.texture);
    R.autoClear = clears;
  }
  /** The corners are worked out with a grain, another one for each image: their mean has none. */
  function grain() {
    for (const [t, turns] of [[T.ao.gtaoNoiseTexture, true], [T.ao.pdNoiseTexture, false]]) {
      const plain = t.userData.plain ??= t.image.data.slice(), d = t.image.data, c = Math.cos(done * TURN), s = Math.sin(done * TURN), slip = done * 157.6;
      for (let i = 0; i < d.length; i += 4) {
        if (!turns) { for (let j = 0; j < 4; j += 1) d[i + j] = (plain[i + j] + slip) % 256; continue; }
        const x = plain[i] / 127.5 - 1, y = plain[i + 1] / 127.5 - 1;
        d[i] = (x * c - y * s + 1) * 127.5; d[i + 1] = (x * s + y * c + 1) * 127.5; d[i + 3] = (plain[i + 3] + slip) % 256;
      }
      t.needsUpdate = true;
    }
  }
  /** One more image in the mean. The first counts alone: it is the one seen while something moves. */
  function sample() {
    prepare();
    const was = sun.position.clone();
    if (done) {
      const to = was.clone().sub(sun.target.position), far = to.length(), u = new THREE.Vector3(0, 1, 0).cross(to.normalize());
      if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
      u.normalize();
      const r = Math.sqrt((done + 0.5) / IMAGES) * SUN * far, a = TURN * done;
      sun.position.addScaledVector(u, Math.cos(a) * r).addScaledVector(to.cross(u), Math.sin(a) * r);
      R.shadowMap.needsUpdate = true;
      camera.setViewOffset(w, h, ((done * 0.7548) % 1) - 0.5, ((done * 0.5698) % 1) - 0.5, w, h);
    }
    const before = R.getRenderTarget(), clears = R.autoClear, backdrop = scene.background, alpha = R.getClearAlpha();
    scene.background = null; R.setClearAlpha(0); R.autoClear = true;
    R.setRenderTarget(T.a); R.render(scene, camera);
    // What one looks through, and what only casts a shadow, darkens no corner.
    /** @type {Any[]} */
    const hidden = [];
    scene.traverse((/** @type {Any} */ o) => { if ((o.isMesh || o.isSprite || o.isLine) && o.visible && [o.material].flat().some((m) => m.transparent || m.colorWrite === false)) { o.visible = false; hidden.push(o); } });
    const seen = T.ao.gtaoMaterial.uniforms, soft = T.ao.pdMaterial.uniforms;
    seen.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
    seen.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
    soft.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
    for (const u of [seen, soft]) for (const [k, v] of [["cameraNear", camera.near], ["cameraFar", camera.far]]) if (u[k]) u[k].value = v;
    grain();
    T.ao.render(R, T.b, T.a, 0, false);
    for (const o of hidden) o.visible = true;
    R.setRenderTarget(T.mean); R.autoClear = false;
    T.mix.blendAlpha = 1 / (done + 1); lay(T.mix, T.b.texture);
    scene.background = backdrop; R.setClearAlpha(alpha); R.autoClear = clears;
    if (done) { sun.position.copy(was); camera.clearViewOffset(); }
    R.setRenderTarget(before);
    show();
    done += 1;
  }

  return {
    set, matter, light,
    /** The level asked. @returns {Quality} */
    get name() { return name; },
    /** What the level draws, `corners` false when "beau" has no effects. */
    get level() { return level; },
    /** The scene as it is now: call it when something moved. */
    draw() { done = 0; if (level.corners) sample(); else R.render(scene, camera); },
    /** Nothing moved: one more image in the mean. True while there is more to gain, so while it is worth calling again. */
    refine() {
      if (!level.corners || !done || done >= IMAGES) return false;
      sample();
      if (done >= IMAGES) R.shadowMap.needsUpdate = true;
      return done < IMAGES;
    },
    /** The last image once more, for one who copies the canvas. */
    again() { if (level.corners && T && done) show(); else R.render(scene, camera); },
    dispose() { set("leger"); around?.dispose(); around = null; },
  };
}
