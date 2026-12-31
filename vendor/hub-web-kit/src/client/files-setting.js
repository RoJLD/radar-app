// The setting « Où vont les fichiers » (ADR-2026-12-25-kit-files): the places the app has, what each holds, the
// choice for the files and for the images, the folder common to the apps, and the move of what is kept elsewhere. Served
// under /kit:
//
//   const { mountFilesSetting } = await import("/kit/files-setting.js");
//   await mountFilesSetting("#files", { files });            // files: createFiles(...)
//
// Hidden where there is nothing to choose: in an artifact, or in an app with one place only. Its words are French; `text`
// replaces any of them.
import { fill, h, secretField, spaced, statusLine } from "./panel.js";

/** @type {Record<string, string>} */
export const FILES_TEXT = {
  title: "Où vont les fichiers", files: "Les fichiers", images: "Les images", same: "Avec les autres fichiers",
  holds: "Il y a {n} ici ({size}).", nothing: "Aucun fichier ici.", away: "Indisponible : {why}.", one: "1 fichier", many: "{n} fichiers",
  "place.app": "Rangés avec les données de l'app, et pris par sa sauvegarde.", "place.common": "Un seul dossier pour les apps de cet ordinateur, pris aussi par la sauvegarde. Les autres programmes de l'ordinateur peuvent le lire.",
  "place.immich": "Vos photos et celles de l'app au même endroit. Sauvegardées avec Immich, pas avec l'app.",
  folderTitle: "Choisir le dossier commun…", immichTitle: "Relier Immich…", folder: "Dossier commun", folderWhat: "Le chemin entier d'un dossier qui existe déjà. Il sert à toutes les apps de cet ordinateur.", folderSave: "Utiliser ce dossier",
  immich: "Adresse d'Immich", immichKey: "Clé d'accès", immichKept: "Déjà enregistrée : laissez vide pour la garder", immichSave: "Relier Immich", immichOff: "Ne plus relier", show: "Voir", hide: "Cacher",
  immichWhat: "Dans Immich : votre compte, « Clés d'API », nouvelle clé, avec les droits asset.upload, asset.download et asset.delete seulement. Elle sert aux apps de cet ordinateur et reste dessus.",
  everywhere: "Proposer ce choix aux autres apps de cet ordinateur, tant qu'elles n'ont pas le leur", save: "Enregistrer", saved: "C'est enregistré. Les prochains fichiers iront là.",
  general: "Cette app suit le choix général de cet ordinateur.", reset: "Suivre le choix général",
  elsewhere: "Rangés ailleurs, et toujours lisibles : {n}.", move: "Les déplacer", moving: "{done} sur {total}…", moved: "Déplacé : {n}.", failed: "Resté où il était : {n}, {names}.", wait: "Un instant…",
};

/** A size as people read it. @param {number} bytes */
const size = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} ko` : bytes < 1e9 ? `${(bytes / 1e6).toLocaleString("fr", { maximumFractionDigits: 1 })} Mo` : `${(bytes / 1e9).toLocaleString("fr", { maximumFractionDigits: 1 })} Go`);

/**
 * @param {string | Element} el
 * @param {{ files: any, text?: Record<string, string>, onChange?: () => void }} options
 */
export async function mountFilesSetting(el, { files, text, onChange }) {
  const found = typeof el === "string" ? document.querySelector(el) : el;
  if (!found) throw new Error("mountFilesSetting: no element");
  const host = /** @type {HTMLElement} */ (found);
  const words = /** @type {Record<string, string>} */ ({ ...FILES_TEXT, ...text });
  const t = (/** @type {string} */ k, /** @type {Record<string, unknown>} */ v = {}) => fill(words[k] ?? "", v);
  /** @type {any} */
  let v = await files.setting().catch(() => null);
  let working = false, note = "", bad = false;
  /** What is chosen on the screen, not saved yet. @type {{ files: string, images: string, everywhere: boolean, folder: string, url: string, key: string }} */
  const form = { files: "", images: "", everywhere: false, folder: "", url: "", key: "" };
  const fresh = () => v && Object.assign(form, { files: v.choice.files, images: v.choice.images ?? "", folder: v.folder ?? "", url: v.immich ?? "", key: "", everywhere: false });
  fresh();

  /** @param {() => Promise<string>} work */
  async function act(work) {
    if (working) return;
    [working, note, bad] = [true, t("wait"), false];
    draw();
    try {
      note = await work();
      v = await files.setting();
      fresh();
      onChange?.();
    } catch (e) {
      [note, bad] = [e instanceof Error ? e.message : String(e), true];
      // (a move that failed in part did move the others)
      v = await files.setting().catch(() => v);
    }
    working = false;
    draw();
  }
  const save = () => act(async () => {
    await files.choose({ files: form.files, images: form.images || null, everywhere: form.everywhere });
    return t("saved");
  });
  const move = () => act(async () => {
    const out = await files.move((/** @type {number} */ done, /** @type {number} */ total) => {
      const line = host.querySelector("[role=status]");
      if (line) line.textContent = t("moving", { done, total });
    });
    if (!out.failed.length) return t("moved", { n: many(out.moved) });
    throw new Error(`${t("moved", { n: many(out.moved) })} ${t("failed", { n: many(out.failed.length), names: out.failed.slice(0, 3).map((/** @type {any} */ f) => `${f.name} (${f.why})`).join(", ") })}`);
  });

  const many = (/** @type {number} */ n) => t(n === 1 ? "one" : "many", { n: n.toLocaleString("fr") });
  /** The parts one rarely needs, open or not. @type {Record<string, boolean>} */
  const opened = {};
  /** @param {string} name @param {any[]} kids */
  const fold = (name, ...kids) => h("details", { open: opened[name], on: { toggle: (/** @type {any} */ e) => { opened[name] = e.target.open; } } }, h("summary", { "data-files": name }, t(name)), kids);
  /** @param {any} p */
  const about = (p) => [p.files ? t("holds", { n: many(p.files), size: size(p.bytes) }) : t("nothing"), p.notReady ? t("away", { why: p.notReady }) : ""].filter(Boolean).join(" ");
  /** @param {"files" | "images"} kind @param {any[]} places */
  const choices = (kind, places) =>
    h("fieldset", { disabled: working || !v.mayChoose }, h("legend", {}, t(kind)),
      kind === "images" ? h("p", {}, h("label", {}, h("input", { type: "radio", name: "images", value: "", checked: !form.images, "data-files": "images-", on: { change: () => { form.images = ""; draw(); } } }), " ", t("same"))) : null,
      places.map((p) => h("p", {}, h("label", {},
        h("input", { type: "radio", name: kind, value: p.name, checked: form[kind] === p.name, "data-files": `${kind}-${p.name}`, disabled: !!p.notReady && form[kind] !== p.name, on: { change: () => { form[kind] = p.name; if (form.images === form.files) form.images = ""; draw(); } } }), " ", p.label),
        h("br"), h("span", { class: "mute" }, `${t(`place.${p.name}`)} ${about(p)}`.trim()))));

  function draw() {
    const places = v?.places ?? [];
    host.hidden = places.length < 2;
    if (host.hidden) return;
    const at = host.contains(document.activeElement) ? document.activeElement?.getAttribute("data-files") : "";
    const changed = form.files !== v.choice.files || form.images !== (v.choice.images ?? "") || form.everywhere;
    host.replaceChildren(...[h("h3", {}, t("title")),
      v.choice.by === "hub" ? h("p", { class: "mute" }, t("general")) : "",
      choices("files", places.filter((/** @type {any} */ p) => p.others)), choices("images", places.filter((/** @type {any} */ p) => p.images && p.name !== form.files)),
      v.mayChoose && v.folder !== null ? fold("folderTitle", h("form", { on: { submit: (/** @type {any} */ e) => { e.preventDefault(); void act(async () => { await files.folder(form.folder); return ""; }); } } },
        h("p", {}, h("label", {}, t("folder"), " ", h("input", { type: "text", value: form.folder, spellcheck: "false", autocapitalize: "off", "data-files": "folder", on: { input: (/** @type {any} */ e) => { form.folder = e.target.value; } } })), " ", h("button", { type: "submit", disabled: working, "data-files": "folder-save" }, t("folderSave"))),
        h("p", { class: "mute" }, t("folderWhat")))) : "",
      v.mayChoose && typeof v.immich === "string" ? fold("immichTitle", h("form", { on: { submit: (/** @type {any} */ e) => { e.preventDefault(); void act(async () => { await files.linkImmich(form.url, form.key); return ""; }); } } },
        h("p", {}, h("label", {}, t("immich"), " ", h("input", { type: "url", value: form.url, placeholder: "http://192.168.1.10:2283", "data-files": "immich-url", on: { input: (/** @type {any} */ e) => { form.url = e.target.value; } } }))),
        secretField("immich-key", t("immichKey"), words, { value: form.key, placeholder: v.immich ? t("immichKept") : null, "data-files": "immich-key", on: { input: (/** @type {any} */ e) => { form.key = e.target.value; } } }),
        h("p", { class: "mute" }, t("immichWhat")),
        h("p", {}, spaced([h("button", { type: "submit", disabled: working, "data-files": "immich-save" }, t("immichSave")),
          v.immich ? h("button", { type: "button", disabled: working, "data-files": "immich-off", on: { click: () => void act(async () => { await files.unlinkImmich(); return ""; }) } }, t("immichOff")) : null])))) : "",
      v.mayChoose ? [v.folder !== null ? h("p", {}, h("label", {}, h("input", { type: "checkbox", checked: form.everywhere, "data-files": "everywhere", on: { change: (/** @type {any} */ e) => { form.everywhere = e.target.checked; draw(); } } }), " ", t("everywhere"))) : "",
        h("p", {}, spaced([h("button", { type: "button", class: "btn primary", disabled: working || !changed, "data-files": "save", on: { click: save } }, t("save")),
          v.folder !== null && v.choice.by === "app" ? h("button", { type: "button", disabled: working, "data-files": "reset", on: { click: () => void act(async () => { await files.reset(); return ""; }) } }, t("reset")) : null]))] : "",
      v.elsewhere ? h("p", {}, t("elsewhere", { n: many(v.elsewhere) }), " ", h("button", { type: "button", disabled: working, "data-files": "move", on: { click: move } }, t("move"))) : "",
      working ? h("p", { role: "status" }, note) : statusLine(note, bad)].flat().filter(Boolean));
    if (at) /** @type {HTMLElement | null} */ (host.querySelector(`[data-files="${at}"]:not(:disabled)`))?.focus({ preventScroll: true });
  }
  draw();
  return { el: host, refresh: async () => { v = await files.setting().catch(() => v); fresh(); draw(); }, destroy: () => host.replaceChildren() };
}
