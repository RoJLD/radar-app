// What someone has typed and not saved, kept when a part of the page is drawn again: a button of the same screen may
// redraw it, and innerHTML gives back empty fields. A browser module in plain JavaScript, served as it is.
//
//   const typed = createTyped();                         as the page starts, one for the page: it listens to what is typed
//   typed.redraw(el, () => { el.innerHTML = html; });    what is typed in el, and the focus, are found again after it
//
//   const saved = typed.saving(form);                    as a save starts (a form, or one field)
//   await api.save(...);
//   saved();                                             it is saved: what was sent is no longer kept, what was typed
//   draw();                                              since is. A save that fails does not call it.
//
//   typed.clear();                                       another record, another screen: nothing goes from one to the other
//
// Kept: a field someone changed (its input event; a script that fills one for them sends it too), even back to what it
// held. One that nobody touched takes the page's new value, whether the page wrote it in its HTML or set it by script. A
// field that is not drawn for a while finds its text again when it comes back, until clear().
//
// A drawing under the hand does not make a field say « change »: it says it once, as it is left, so a page that saves each
// field as it is left saves no half of a word. A page that goes to another record leaves the field first
// (document.activeElement.blur()), for it to be saved where it was typed.
//
// A field is found again by its id, its data-key, or its name with what is around it: a form, or a row with a data-key or
// a data-id, or an element with an id inside what is drawn. A field that has none of these, and two that
// answer to the same words, are left out: give them an id. A password, a file, a slider and data-keep="off" are never kept.
//
// A page that draws at each key leaves its number and date fields out of what it draws: a browser does not say what is
// half typed there (« 12. »).

const FIELDS = "input, select, textarea";
const LEFT_OUT = ["file", "range", "button", "submit", "reset", "image", "hidden", "password"];

const isCheck = (/** @type {any} */ el) => el.type === "checkbox" || el.type === "radio";
// a list of several choices is read as one text
const chosen = (/** @type {any} */ el, /** @type {(o: any) => boolean} */ of) => JSON.stringify(Array.from(el.options).filter(of).map((/** @type {any} */ o) => o.value));
const now = (/** @type {any} */ el) => (isCheck(el) ? el.checked : el.multiple && el.options ? chosen(el, (/** @type {any} */ o) => o.selected) : el.value);

/** False for a choice no longer offered: it stays the page's. @param {any} el @param {any} value */
function put(el, value) {
  if (isCheck(el)) el.checked = value;
  else if (el.multiple && el.options) { const values = JSON.parse(value); for (const o of el.options) o.selected = values.includes(o.value); }
  else if (!el.options || Array.from(el.options).some((o) => o.value === value)) el.value = value;
  else return false;
  return true;
}

// Read as attributes: a form whose field is named « id » answers that field to form.id.
const attr = (/** @type {any} */ el, /** @type {string} */ name) => el.getAttribute(name) || "";

/** The words an element is found by, or "". @param {any} el @returns {string} */
function wordsOf(el) {
  if (attr(el, "id")) return `#${attr(el, "id")}`;
  const names = el.getAttributeNames().filter((/** @type {string} */ n) => n === "data-key" || n === "data-id" || (el.localName === "form" && n.startsWith("data-")));
  return names.sort().map((/** @type {string} */ n) => `[${n}=${JSON.stringify(attr(el, n))}]`).join("");
}

/** A field's own words, or "" when only the place drawn tells it from another screen's. @param {any} el @param {any} [root] @returns {string} */
function keyOf(el, root) {
  if (attr(el, "id")) return `#${attr(el, "id")}`;
  if (attr(el, "data-key")) return `[data-key=${JSON.stringify(attr(el, "data-key"))}]`;
  if (!attr(el, "name")) return "";
  const around = [];
  let sure = !root;
  // up to the first id, which is alone in the page: a row's data-id alone may be met in two lists
  for (let up = el.parentElement; up; up = up.parentElement) {
    const words = wordsOf(up);
    if (words) around.unshift(words);
    if (words && (up.localName === "form" || !attr(up, "id") || (root && up !== root && root.contains(up)))) sure = true;
    if (attr(up, "id")) break;
  }
  return sure ? `${around.join(" ")} ${attr(el, "name")}${isCheck(el) ? `=${el.value}` : ""}` : "";
}

/** @param {{ document?: Document }} [options] */
export function createTyped({ document: page = globalThis.document } = {}) {
  /** @typedef {{ key: string, value: string | boolean, stamp: number, due?: boolean, owed?: boolean }} Typed the stamp changes each time someone types; due: no « change » since; owed: a drawing took the field away in use, so the browser may say none */
  /** What was typed, by its field's words, while its field is away. @type {Map<string, Typed>} */
  const held = new Map();
  /** The fields someone changed since the last clear(). @type {WeakMap<any, Typed>} */
  let touched = new WeakMap();
  /** What the page showed in a field given its text back; of a radio, the one chosen in its group. @type {WeakMap<any, any>} */
  const shown = new WeakMap();
  /** What each field held when it last said so. @type {WeakMap<any, string | boolean>} */
  const said = new WeakMap();
  /** The fields drawn again under the hand: the browser compares them with what they held then, and may say no « change ». @type {WeakSet<any>} */
  const moved = new WeakSet();
  /** What was said for the browser, until something is typed there again. @type {WeakMap<any, string | boolean>} */
  const told = new WeakMap();
  let drawing = 0, stamps = 0;
  /** The field in use, that a drawing may take away. @type {any} */
  let using = null;
  /** The fields given back that a drawing took away in use. @type {any[]} */
  let owing = [];

  const isField = (/** @type {any} */ el) => !!el?.matches?.(FIELDS);
  const group = (/** @type {any} */ el) => /** @type {any[]} */ (Array.from(page.querySelectorAll("input[type=radio]"))).filter((r) => r.name === el.name && r.form === el.form);
  const showing = (/** @type {any} */ el) => (el.type === "radio" ? group(el).find((r) => r.checked) ?? null : now(el));
  const onType = (/** @type {any} */ e) => {
    const el = e.target;
    if (!isField(el)) return;
    if (e.type === "change") {
      // some browsers say it as they take the field away, or again after it was said for them
      if ((drawing && el === using) || (e.isTrusted && told.get(el) === now(el))) return e.stopImmediatePropagation();
      const mine = touched.get(el);
      if (mine) touched.set(el, { ...mine, due: false });
    } else told.delete(el);
    const value = now(el);
    // « change » comes after « input », when the field is left, saved meanwhile or not: said twice, typed once
    if (e.type !== "input" && said.get(el) === value) return;
    said.set(el, value);
    touched.set(el, { key: touched.get(el)?.key ?? keyOf(el), value, stamp: ++stamps, due: e.type === "input" });
  };
  /** « change » said for the browser, once, when what was typed there was not said. @param {any} el */
  function tell(el) {
    if (!touched.get(el)?.due || now(el) === shown.get(el)) return;
    told.set(el, now(el));
    el.dispatchEvent(new (page.defaultView ?? globalThis).Event("change", { bubbles: true }));
  }
  const onLeave = (/** @type {any} */ e) => { if (!drawing && moved.delete(e.target)) tell(e.target); };
  const onEnter = (/** @type {any} */ e) => { if (e.key === "Enter" && !e.defaultPrevented && e.target.localName === "input" && moved.has(e.target)) tell(e.target); };
  page.addEventListener("input", onType, true);
  page.addEventListener("change", onType, true);
  page.addEventListener("focusout", onLeave, true);
  page.addEventListener("keypress", onEnter); // none when the page kept the key for itself
  // a form put back to the page's values by its reset holds nothing of a hand
  const onReset = (/** @type {any} */ e) => { if (!e.defaultPrevented) for (const el of /** @type {any} */ (page.querySelectorAll(FIELDS))) if (el.form === e.target) { touched.delete(el); said.delete(el); } };
  page.addEventListener("reset", onReset);

  /** The fields of a part of the page, each under its own words. @param {any} root @returns {Map<string, any>} */
  function fields(root) {
    const found = new Map(), twice = new Set();
    for (const el of root.querySelectorAll(FIELDS)) {
      if (LEFT_OUT.includes(el.type) || attr(el, "data-keep") === "off") continue;
      const key = keyOf(el, root);
      if (!key) continue;
      if (found.has(key)) twice.add(key);
      found.set(key, el);
    }
    for (const key of twice) found.delete(key);
    return found;
  }

  /** Before a drawing: remembers the fields someone changed. @param {any} root */
  function keep(root) {
    for (const [words, el] of fields(root)) {
      const mine = touched.get(el);
      if (!mine) continue; // drawn meanwhile: what waits for it still waits
      const key = mine.key || words;
      // of radios, only the chosen one says something
      if (el.type === "radio" && !el.checked) held.delete(key);
      else held.set(key, { ...mine, key, value: now(el), owed: mine.owed || (el === using && mine.due) });
    }
  }

  /** After it: their values back, each in its field. @param {any} root */
  function restore(root) {
    for (const [key, el] of fields(root)) {
      const mine = held.get(key);
      if (!mine) continue;
      if (!touched.has(el)) shown.set(el, showing(el));
      if (put(el, mine.value)) {
        touched.set(el, { ...mine, owed: false });
        said.set(el, mine.value);
        if (mine.owed) owing.push(el);
      }
      // a drawing inside another one: the outer one may write these fields again
      if (drawing < 2) held.delete(key);
    }
  }

  /** The focus, given back to the field that was in use, with its cursor. @param {any} root @param {any} was @param {string} key @param {any} from @param {any} to */
  function focus(root, was, key, from, to) {
    if (page.activeElement && page.activeElement !== page.body) return; // the drawing chose another
    const again = root.contains(was) ? [was] : Array.from(root.querySelectorAll("input, select, textarea, button, a[href], summary")).filter((el) => keyOf(el, root) === key);
    if (again.length !== 1) return;
    const el = /** @type {any} */ (again[0]);
    el.focus({ preventScroll: true });
    try { if (typeof from === "number") el.setSelectionRange(from, to); } catch { /* not a field of text */ }
  }

  return {
    /** Draws root again, at once: what is typed in it stays, and the focus with its cursor. @param {HTMLElement} root @param {() => void} draw */
    redraw(root, draw) {
      const was = /** @type {any} */ (page.activeElement);
      const key = was && was !== root && root.contains(was) ? keyOf(was, root) : "";
      let from = null, to = null;
      try { if (key) { from = was.selectionStart; to = was.selectionEnd; } } catch { from = null; } // some fields have none
      const outer = using;
      using = key ? was : null;
      drawing++;
      try {
        /** @type {any} */
        let answered;
        try { keep(root); answered = draw(); } finally { restore(root); drawing--; using = outer; }
        if (typeof answered?.then === "function") throw new TypeError("typed.redraw: wait for the data first, then draw at once");
        if (key && page.activeElement !== was) focus(root, was, key, from, to);
      } finally {
        if (!drawing) for (const el of new Set(owing.splice(0).filter((o) => o.isConnected))) { if (el === page.activeElement) moved.add(el); else tell(el); }
      }
    },
    /**
     * As a save starts. Answers what to call once it is done: what these fields held is no longer kept, and what someone
     * typed since still is. It changes nothing on the screen, but for a copy drawn during the save and not in use, which shows
     * the page's values again.
     * @param {any} part a form, a field, a part of the page @returns {() => void}
     */
    saving(part) {
      const sent = new Map();
      for (const el of isField(part) ? [part] : part.querySelectorAll(FIELDS)) { const mine = touched.get(el); if (mine) sent.set(mine.stamp, el); }
      return () => {
        for (const [key, { stamp }] of [...held]) if (sent.has(stamp)) held.delete(key);
        for (const el of [...sent.values(), ...page.querySelectorAll(FIELDS)]) {
          const mine = touched.get(el);
          if (!mine || !sent.has(mine.stamp)) continue;
          touched.delete(el);
          // the one in use is left as it is: writing in it would move its cursor, which the next drawing gives back
          if (sent.get(mine.stamp) === el || el === page.activeElement) continue;
          const before = shown.get(el);
          if (el.type !== "radio") put(el, before);
          else if (before) before.checked = true;
          else el.checked = false;
        }
      };
    },
    /** Everything given up: another record, another screen. What the screen still shows is no longer kept. */
    clear() { held.clear(); touched = new WeakMap(); },
    /** Listens no more. */
    stop() { page.removeEventListener("input", onType, true); page.removeEventListener("change", onType, true); page.removeEventListener("focusout", onLeave, true); page.removeEventListener("keypress", onEnter); page.removeEventListener("reset", onReset); },
  };
}
