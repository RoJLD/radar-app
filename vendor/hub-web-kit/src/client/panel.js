// What the kit's settings panels are made of (client/alerts.js, client/ai-choice.js): elements without innerHTML, a step
// of a guide, a text to copy, a secret's field, and a call to the app's own server. Served under /kit.

/**
 * An element: `on` holds its listeners, null and false attributes are left out.
 * @param {string} tag @param {Record<string, any>} [attrs] @param {...any} kids
 * @returns {any}
 */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "on") for (const [type, f] of Object.entries(v)) el.addEventListener(type, f);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false && x !== ""));
  return el;
}

/** The words with their `{places}` filled, and French signs held to their word (« Clé : » never cut before « : »). @param {string} words @param {Record<string, unknown>} [values] */
export const fill = (words, values = {}) => words.replace(/ (?=[:;?!»])|(?<=«) /g, "\u00a0").replace(/\{(\w+)\}/g, (all, k) => (k in values ? String(values[k]) : all));

/** A refusal of the app's server: its code, for which a panel has a sentence. */
export class PanelError extends Error {
  /** @param {string} code */
  constructor(code) {
    super(code);
    this.name = "PanelError";
    this.code = code;
  }
}

/**
 * Asks the app's own server; a refusal is a PanelError with its code (`silent` when nobody answered as this app does).
 * @param {typeof fetch} ask @param {string} url @param {object} [body] @returns {Promise<any>}
 */
export async function askServer(ask, url, body) {
  /** @type {Response} */
  let res;
  try {
    res = await ask(url, body === undefined ? { credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new PanelError("silent");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new PanelError(typeof json?.code === "string" ? json.code : "silent");
  return json;
}

/** A link that opens elsewhere. @param {string} href @param {string} words */
export const outside = (href, words) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, words);

/** A text to take elsewhere, and its button. @param {string} words @param {Record<string, string>} t */
export function copyable(words, t) {
  const said = h("span", { role: "status", class: "mute" });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words);
      said.textContent = t.copied;
    } catch {
      said.textContent = t.copyNo;
    }
  };
  return h("p", {}, h("code", {}, words), " ", h("button", { type: "button", on: { click: copy } }, t.copy), " ", said);
}

/** A field for a secret, with a button to look at what was typed. @param {string} name @param {string} label @param {Record<string, string>} t @param {Record<string, any>} [more] */
export function secretField(name, label, t, more = {}) {
  const field = h("input", { name, type: "password", autocomplete: "off", spellcheck: "false", autocapitalize: "off", ...more });
  const eye = h("button", { type: "button", "aria-pressed": "false", "data-ui-instant": true, on: { click: () => {
    const show = field.type === "password";
    field.type = show ? "text" : "password";
    eye.setAttribute("aria-pressed", String(show));
    eye.textContent = show ? t.hide : t.show;
  } } }, t.show);
  return h("p", {}, h("label", {}, label, " ", field), " ", eye);
}

/**
 * One step of a guide: where one is, its title, its words, what went wrong or right (said aloud), its buttons.
 * @param {{ n: number, of: number, title: string, body: any, keys?: any, note?: string, bad?: boolean, t: Record<string, string> }} step
 */
export const stepOf = ({ n, of, title, body, keys = [], note = "", bad = false, t }) =>
  h("section", { "data-step": n }, h("p", { class: "mute" }, fill(t.step ?? "", { n, of })), h("h4", { tabindex: "-1" }, title), body, statusLine(note, bad), h("p", {}, spaced(keys)));

/** What happened, said aloud; the kit's base.css puts a ✓ or a ✕ before it, so that a trouble is not told by colour alone. @param {string} note @param {boolean} bad */
export const statusLine = (note, bad) => h("p", { role: "status", "data-ui-state": note ? (bad ? "error" : "ok") : null }, note);

/** Buttons with a blank between them. @param {any} keys */
export const spaced = (keys) => [keys].flat(Infinity).filter(Boolean).flatMap((k) => [k, " "]);
