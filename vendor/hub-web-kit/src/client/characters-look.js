// Choosing how a role looks: one touch on a ready-made look, then every setting, seen at once on the character.
// Nothing is saved here: `onChange` receives the new figures[].allure, or undefined for « as at the start ».
// The app gives its own three.js: `three` answers it, asked for only once the panel is on the page. Its layout is /kit/characters.css.
import { AIDS, BUILD, EYES, FACE, HAIR, HAIRS, LEGS, LOOKS, SKINS, TRAITS, WORN, lookOf, traitsFull } from "./characters-core.js";
import { fill, h } from "./panel.js";

/** @typedef {any} Any */
/** @typedef {{ data: () => Promise<{ info: any, bytes: ArrayBuffer }>, real?: () => boolean }} Person the body one shapes: where its shapes are read (person.js), and whether it is the one wanted now */
/** @typedef {(key: string, values?: Record<string, unknown>) => string} Say what a word of the panel reads as */

/** The panel's words and the gestures' names, in French. An app with its own languages gives `say`, over the same keys. @type {Record<string, string>} */
export const CHARACTER_TEXT = {
  "preview": "Le personnage, à faire tourner du doigt",
  "ready": "Allures toutes prêtes",
  "settings": "Régler en détail",
  "reset": "Comme au départ",
  "look.simple": "Simple",
  "look.elegante": "Robe longue",
  "look.bourgeois": "Bourgeois",
  "look.grand-mere": "Grand-mère",
  "look.enfant": "Enfant",
  "look.poete": "Poète",
  "look.etudiante": "Étudiante",
  "look.fauteuil": "En fauteuil roulant",
  "taille": "Taille",
  "metres": "{n} m",
  "corpulence": "Corpulence",
  "hanches": "Hanches",
  "cheveux": "Coiffure",
  "cheveux.court": "Courts",
  "cheveux.chignon": "Chignon",
  "cheveux.carre": "Carré",
  "cheveux.long": "Longs",
  "cheveux.boucles": "Boucles",
  "cheveux.aucun": "Sans cheveux",
  "bas": "Bas",
  "bas.pantalon": "Pantalon",
  "bas.jupe": "Jupe",
  "bas.longue": "Jupe longue",
  "aide": "Se déplace",
  "aide.sans": "Sans aide",
  "aide.canne": "Avec une canne",
  "aide.fauteuil": "En fauteuil roulant",
  "peau": "Peau",
  "teinte": "Couleur des cheveux",
  "haut": "Couleur du haut",
  "bascouleur": "Couleur du bas",
  "chaussures": "Chaussures",
  "colour": "{what}, couleur {n}",
  "other": "{what}, autre couleur",
  "porte": "Porte",
  "porte.lunettes": "Lunettes",
  "porte.barbe": "Barbe",
  "porte.moustache": "Moustache",
  "porte.chapeau": "Chapeau",
  "porte.beret": "Béret",
  "corps": "Le corps : âge et carrure",
  "visage": "Le visage, trait par trait",
  "traits.what": "Ces réglages se voient sur le corps réaliste.",
  "traits.reset": "Remettre le corps et le visage au milieu",
  "traits.age": "Âge",
  "years": "environ {n} ans",
  "traits.genre": "Silhouette, d’homme à femme",
  "traits.muscle": "Muscle",
  "traits.gras": "Gras",
  "traits.yeux": "Couleur des yeux",
  "trait.epaules": "Largeur des épaules",
  "trait.hanches": "Largeur des hanches",
  "trait.nez-large": "Largeur du nez",
  "trait.nez-long": "Longueur du nez",
  "trait.nez-haut": "Hauteur du nez",
  "trait.nez-bosse": "Bosse du nez",
  "trait.menton-large": "Largeur du menton",
  "trait.menton-avant": "Menton en avant",
  "trait.machoire": "Mâchoire",
  "trait.pommettes": "Pommettes",
  "trait.joues": "Joues",
  "trait.bouche": "Largeur de la bouche",
  "trait.levres": "Lèvres",
  "trait.sourire": "Coins de la bouche",
  "trait.yeux": "Taille des yeux",
  "trait.sourcils": "Hauteur des sourcils",
  "trait.front": "Front",
  "trait.oreilles": "Taille des oreilles",
  "trait.oreilles-ecart": "Oreilles décollées",
  "trait.tete-large": "Largeur de la tête",
  "geste.refuser": "refuse",
  "geste.montrer": "montre",
  "geste.saluer": "salue de la main",
  "geste.hausser": "hausse les épaules",
  "geste.reflechir": "réfléchit",
  "geste.tendre": "tend la main",
  "geste.coeur": "main sur le cœur",
  "geste.taire": "fait taire",
  "geste.hanches": "mains sur les hanches",
  "geste.supplier": "supplie",
  "geste.applaudir": "applaudit",
  "geste.reverence": "fait une révérence",
};
/** @type {Say} */
export const sayFrench = (key, values) => fill(CHARACTER_TEXT[key] ?? key, values);

const CLOTHES = ["#3c4468", "#2d2a33", "#4a4038", "#47617a", "#5b2440", "#59506b", "#3f5a45", "#8a5a34", "#b9aa94"];

/** @type {(words: string, press: () => void, attrs?: Any) => Any} */
const button = (words, press, attrs = {}) => h("button", { type: "button", ...attrs, on: { click: press } }, words);

/**
 * `own` is the figure's colour, `n` its rank. Answers the element, `show(allure)` to follow an undo, and `stop`.
 * With `person`, the age, the build and the face are settings too, and the preview shows that body while they are open, or when `person.real()` says so.
 * @param {{ allure?: Any, own: string, n?: number, person?: Person, onChange: (allure: Any) => void, three: () => Promise<Any>, say?: Say }} options
 */
export function lookPanel({ allure, own, n = 0, person, onChange, three, say: t = sayFrench }) {
  let kept = allure, frame = 0, dead = false;
  /** @type {Any} */
  let scene = null;
  const canvas = h("canvas", { class: "ch-canvas", role: "img", "aria-label": t("preview") }), looks = h("div", { class: "ch-looks", role: "group", "aria-label": t("ready") }), fields = h("div", { class: "ch-fields" });
  const build = h("div", { class: "ch-fields" }), face = h("div", { class: "ch-fields" }), looked = () => ask(), part = (/** @type {string} */ key, /** @type {Any} */ inside) => h("details", { class: "ch-more", on: { toggle: looked } }, h("summary", {}, t(key)), inside);
  const bodyBox = /** @type {Any} */ (part("corps", build)), faceBox = /** @type {Any} */ (part("visage", face));
  const set = (/** @type {any} */ change) => { kept = { ...kept, ...change }; draw(); onChange(kept); };
  const same = (/** @type {any} */ l) => Object.entries(l.allure).every(([k, v]) => JSON.stringify(kept?.[k]) === JSON.stringify(v));
  const slide = (/** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ step, /** @type {(v: number) => string} */ words) => {
    const L = /** @type {Any} */ (lookOf(kept, own, n)), out = h("output", {}, words(L[key]));
    const input = h("input", { type: "range", min, max, step, value: L[key], on: { input: () => { out.textContent = words(Number(input.value)); kept = { ...kept, [key]: Number(input.value) }; ask(); }, change: () => set({ [key]: Number(input.value) }) } });
    return h("label", { class: "ch-field" }, h("span", {}, t(`${key}`), " ", out), input);
  };
  /** One trait of the body: `read` finds it, `put` sets it in the traits kept so far. */
  const trait = (/** @type {string} */ label, /** @type {[number, number, number]} */ [min, max, step], /** @type {number} */ now, /** @type {(v: number) => string} */ words, /** @type {(traits: Any, v: number) => void} */ put) => {
    const out = h("output", {}, words(now)), next = () => { const traits = structuredClone(kept?.traits ?? {}); put(traits, Number(input.value)); kept = { ...kept, traits }; out.textContent = words(Number(input.value)); };
    const input = h("input", { type: "range", min, max, step, value: now, on: { input: () => { next(); ask(); }, change: () => { next(); none.disabled = false; onChange(kept); } } });
    return h("label", { class: "ch-field" }, h("span", {}, t(label), " ", out), input);
  };
  function drawTraits() {
    const T = traitsFull(lookOf(kept, own, n)), signed = (/** @type {number} */ v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`, detail = (/** @type {string} */ k) => trait(`trait.${k}`, [-1, 1, 0.05], T.visage[k] ?? 0, signed, (x, v) => { x.visage = { ...x.visage, [k]: v }; });
    build.replaceChildren(...Object.entries(TRAITS).map(([k, [lo, hi]]) => trait(`traits.${k}`, [lo, hi, k === "age" ? 1 : 0.05], /** @type {Any} */ (T)[k], (v) => (k === "age" ? t("years", { n: Math.round(v) }) : `${Math.round(v * 100)} %`), (x, v) => { x[k] = v; })), ...BUILD.map(detail),
      paint("traits.yeux", EYES, T.yeux, (v) => set({ traits: { ...kept?.traits, yeux: v } })));
    face.replaceChildren(...FACE.map(detail));
    none.disabled = !kept?.traits;
  }
  const none = /** @type {Any} */ (button(t("traits.reset"), () => { const { traits: _was, ...rest } = kept ?? {}; void _was; kept = rest; draw(); onChange(kept); }));
  const pick = (/** @type {string} */ key, /** @type {string[]} */ list, /** @type {string} */ now, /** @type {(v: string) => void} */ change) => { const s = h("select", { on: { change: () => change(s.value) } }, list.map((v) => h("option", { value: v, selected: v === now }, t(`${key}.${v || "sans"}`)))); return h("label", { class: "ch-field" }, h("span", {}, t(`${key}`)), s); };
  const paint = (/** @type {string} */ key, /** @type {string[]} */ list, /** @type {string} */ now, /** @type {(v: string) => void} */ change) => {
    const free = h("input", { type: "color", value: now, "aria-label": t("other", { what: t(`${key}`) }), on: { change: () => change(free.value) } });
    return h("fieldset", { class: "ch-field ch-paint" }, h("legend", {}, t(`${key}`)), h("div", {}, [...new Set(list)].map((c, i) => { const b = button("", () => change(c), { "aria-pressed": String(c === now), "aria-label": t("colour", { what: t(`${key}`), n: i + 1 }) }); b.style.setProperty("--ch-c", c); return b; }), free));
  };
  function draw() {
    const L = lookOf(kept, own, n);
    looks.replaceChildren(...LOOKS.map((l) => button(t(`look.${l.id}`), () => { const top = kept?.haut; kept = { ...structuredClone(l.allure), ...(top ? { haut: top } : {}) }; draw(); onChange(kept); }, { "aria-pressed": String(same(l)) })), button(t("reset"), () => { kept = undefined; draw(); onChange(undefined); }, { "aria-pressed": String(!kept) }));
    fields.replaceChildren(
      slide("taille", 0.9, 2.1, 0.01, (v) => t("metres", { n: v.toFixed(2).replace(".", ",") })), slide("corpulence", 0, 1, 0.05, (v) => `${Math.round(v * 100)} %`), slide("hanches", 0, 1, 0.05, (v) => `${Math.round(v * 100)} %`),
      pick("cheveux", HAIR, L.cheveux.forme, (v) => set({ cheveux: { ...L.cheveux, forme: v } })), pick("bas", LEGS, L.bas.forme, (v) => set({ bas: { ...L.bas, forme: v } })), pick("aide", ["", ...AIDS], L.aide || "", (v) => { kept = { ...kept, aide: v }; if (!v) delete kept.aide; draw(); onChange(kept); }),
      paint("peau", SKINS, L.peau, (v) => set({ peau: v })), paint("teinte", HAIRS, L.cheveux.couleur, (v) => set({ cheveux: { ...L.cheveux, couleur: v } })), paint("haut", [own, ...CLOTHES], L.haut, (v) => set({ haut: v })),
      paint("bascouleur", CLOTHES, L.bas.couleur, (v) => set({ bas: { ...L.bas, couleur: v } })), paint("chaussures", ["#3a2530", "#2a1c1c", "#b33a2c", "#8a5a34", "#e9e4dc"], L.chaussures, (v) => set({ chaussures: v })),
      h("fieldset", { class: "ch-field ch-worn" }, h("legend", {}, t("porte")), WORN.map((w) => { const box = h("input", { type: "checkbox", checked: L.porte.includes(w), on: { change: () => set({ porte: WORN.filter((x) => (x === w ? box.checked : L.porte.includes(x))) }) } }); return h("label", {}, box, h("span", {}, t(`porte.${w}`))); })));
    if (person) drawTraits();
    ask();
  }
  // The preview: one image each time something changes, no loop.
  const ask = () => { if (scene && !frame && !dead) frame = requestAnimationFrame(() => { frame = 0; scene.draw(kept); }); };
  Promise.all([three(), import("./characters.js"), person ? import("./person.js") : null]).then(([/** @type {Any} */ THREE, { createCharacters }, shaped]) => {
    if (dead) return;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }), s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(24, 1, 0.1, 20), sun = new THREE.DirectionalLight("#ffe9cc", 2.6), all = person && shaped ? shaped.createPersons(THREE, { data: person.data, real: () => bodyBox.open || faceBox.open || (person.real?.() ?? true), ready: () => ask() }) : createCharacters(THREE), one = all.character(kept, own, n);
    r.toneMapping = THREE.ACESFilmicToneMapping; sun.position.set(-2, 4, 5); s.add(new THREE.HemisphereLight("#e6eaff", "#7a5f55", 1.9), sun, one.group);
    let dir = 205, from = 0;
    canvas.addEventListener("pointerdown", (/** @type {PointerEvent} */ e) => { canvas.setPointerCapture(e.pointerId); from = e.clientX; });
    canvas.addEventListener("pointermove", (/** @type {PointerEvent} */ e) => { if (e.buttons) { dir -= (e.clientX - from) * 0.8; from = e.clientX; ask(); } });
    scene = {
      draw(/** @type {Any} */ look) {
        const w = canvas.clientWidth, H = canvas.clientHeight;
        if (!w || !H) return;
        r.setPixelRatio(Math.min(2, devicePixelRatio || 1)); r.setSize(w, H, false); cam.aspect = w / H; cam.updateProjectionMatrix();
        one.wear(look, own, n); one.poseAt({ x: 0, y: 0, dir, sit: 0, up: 0, seat: 0.45, step: 0, stride: 0 }, { t: 0 });
        if (faceBox.open) { const y = one.look.taille * 0.925; cam.position.set(0, y, 1.35 * one.look.taille / 1.72); cam.lookAt(0, y, 0); } else { cam.position.set(0, 1.25, 5.6); cam.lookAt(0, 1.0, 0); } r.render(s, cam);
      },
      stop() { one.dispose(); all.dispose(); r.dispose(); r.forceContextLoss(); },
    };
    size.observe(canvas); ask();
  }).catch(() => { canvas.hidden = true; }); // without 3D, the settings still work
  const size = new ResizeObserver(ask);
  draw();
  return { el: h("div", { class: "ch" }, canvas, h("div", { class: "ch-side" }, looks, h("details", { class: "ch-more" }, h("summary", {}, t("settings")), fields), ...(person ? [bodyBox, faceBox, h("p", {}, t("traits.what"), " ", none)] : []))),
    show(/** @type {Any} */ next) { kept = next; draw(); }, stop() { dead = true; cancelAnimationFrame(frame); size.disconnect(); scene?.stop(); scene = null; } };
}
