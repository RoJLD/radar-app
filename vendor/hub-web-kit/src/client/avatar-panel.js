// « Mon dressing »: the outfits one likes, and the panel that dresses (characters-look.js). Nothing is saved here:
// `onChange` receives the whole avatar (avatar.js), and the app keeps it where it keeps what belongs to a person.
// The app gives its own three.js (`three`). Its layout is /kit/characters.css.
import { allureOf, apart, AvatarError, dropTenue, FORMAT, keepTenue, wearTenue, wornOf } from "./avatar.js";
import { lookOf } from "./characters-core.js";
import { lookPanel } from "./characters-look.js";
import { fill, h } from "./panel.js";

/** @typedef {import("./avatar.js").Avatar} Avatar */

/** The panel's words, in French. An app gives its own through `texts`. */
export const AVATAR_TEXT = {
  "outfits": "Mes tenues",
  "none": "Habille-toi, puis garde la tenue sous un nom.",
  "keep.label": "Garder ce que je porte sous le nom",
  "keep": "Garder",
  "drop": "Retirer",
  "drop.which": "Retirer la tenue {name}",
  "dress": "M’habiller",
  "said.worn": "Tu portes « {name} ».",
  "said.kept": "« {name} » est gardée.",
  "said.dropped": "« {name} » n’est plus dans tes tenues.",
};

/** Someone who has chosen nothing yet, dressed in `own`. @param {string} own @returns {Avatar} */
export const firstAvatar = (own) => ({ format: FORMAT, ...apart(lookOf(null, own, 0)), tenues: [] });

/**
 * Answers the element, `show(avatar)` when it changed elsewhere, `avatar`, and `stop`.
 * @param {{ avatar?: Avatar | null, own: string, onChange: (avatar: Avatar) => void, three: () => Promise<any>, person?: import("./characters-look.js").Person,
 *   texts?: Partial<typeof AVATAR_TEXT>, say?: import("./characters-look.js").Say, open?: boolean }} options `say`: the look panel's words; `person`: the body one shapes (characters-look.js); `open`: dress at once
 */
export function avatarPanel({ avatar, own, onChange, three, texts = {}, say, person, open = false }) {
  const words = { ...AVATAR_TEXT, ...texts };
  const t = (/** @type {keyof typeof AVATAR_TEXT} */ key, values = {}) => fill(words[key], values);
  let me = avatar ?? firstAvatar(own);
  /** @type {ReturnType<typeof lookPanel> | null} */
  let look = null;
  const list = h("ul", { class: "av-outfits" }), none = h("p", {}, t("none")), said = h("p", { class: "av-said", role: "status" });
  const name = h("input", { type: "text", name: "nom", maxlength: 60, autocomplete: "off", required: true });
  const change = (/** @type {Avatar} */ next, text = "") => { me = next; draw(); said.textContent = text; onChange(structuredClone(me)); };
  const keep = (/** @type {Event} */ e) => {
    e.preventDefault();
    try { const nom = name.value.trim(); change(keepTenue(me, nom), t("said.kept", { name: nom })); name.value = ""; } catch (x) { if (!(x instanceof AvatarError)) throw x; said.textContent = x.message; }
  };
  function draw() {
    const worn = wornOf(me)?.id;
    list.replaceChildren(...me.tenues.map((x) => h("li", {},
      h("button", { type: "button", class: "av-wear", "aria-pressed": String(x.id === worn), on: { click: () => { change(wearTenue(me, x.id), t("said.worn", { name: x.nom })); look?.show(allureOf(me)); } } }, x.nom),
      h("button", { type: "button", "aria-label": t("drop.which", { name: x.nom }), on: { click: () => { change(dropTenue(me, x.id), t("said.dropped", { name: x.nom })); (list.querySelector("button") ?? name).focus(); } } }, t("drop")))));
    none.hidden = me.tenues.length > 0;
  }
  const place = h("div", {}), dress = h("details", { class: "av-dress" }, h("summary", {}, t("dress")), place);
  const stop = () => { look?.stop(); look = null; place.replaceChildren(); };
  // The panel draws in 3D: only while it is open.
  const toggled = () => {
    if (!dress.open) return stop();
    if (look) return;
    look = lookPanel({ allure: allureOf(me), own, onChange: (allure) => change({ ...me, ...apart(lookOf(allure, own, 0)) }), three, ...(say ? { say } : {}), ...(person ? { person } : {}) });
    place.replaceChildren(look.el);
  };
  dress.addEventListener("toggle", toggled);
  draw();
  if (open) { dress.open = true; toggled(); }
  return {
    el: h("div", { class: "av" }, dress, h("h3", {}, t("outfits")), none, list, h("form", { class: "av-keep", on: { submit: keep } }, h("label", {}, t("keep.label"), " ", name), h("button", { type: "submit" }, t("keep"))), said),
    show(/** @type {Avatar | null} */ next) { me = next ?? firstAvatar(own); draw(); look?.show(allureOf(me)); },
    get avatar() { return structuredClone(me); },
    stop,
  };
}
