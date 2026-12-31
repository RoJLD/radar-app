// The page of a hub (ADR-2026-12-26-hub-reads): its panels, each on its last answer at once, then on what the
// server says; what is known of that answer in words; and a list one searches, filters and opens in place. Every text
// comes from the data through textContent, never as HTML. Its styles are /kit/hub-page.css.
//
//   <section data-read="trials"><div class="state"></div><div class="content"></div></section>
//   mountPanels({ hub: "labo", draw: { trials: (data, content) => … } })
import { ageText, createReads, indexedDbReads } from "./reads.js";

const SOON = 3_000; // while a read waits or runs
const LATER = 60_000;
const SHOWN = 100; // the lines of a list drawn at once

/** @typedef {{ program: string, at: string | null, took_ms: number | null, reading: string, error: { at: string, code: string, detail: number | null } | null, data: unknown }} Answer */

/**
 * An element, its properties, its children (nothing for null, false or "").
 * @param {string} tag @param {Record<string, unknown>} [props] @param {...unknown} children
 * @returns {HTMLElement}
 */
export function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), /** @type {EventListener} */ (v));
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  e.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false && c !== "").map((c) => (c instanceof Node ? c : String(c))));
  return e;
}

/** « 1 essai », « 12 essais ». @param {number} n @param {string} one @param {string} [many] */
export const count = (n, one, many = `${one}s`) => `${new Intl.NumberFormat("fr").format(n)} ${Math.abs(n) < 2 ? one : many}`;

/** A day in words: « 3 décembre 2026 »; what is not a date is given as it is. @param {string} iso */
export function day(iso) {
  const at = new Date(/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(0, 10)}T12:00:00Z` : NaN);
  return Number.isNaN(at.getTime()) ? iso : new Intl.DateTimeFormat("fr", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(at);
}

/** Without accents nor capitals, to compare what is typed. @param {string} text */
export const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** A length of time in words: « 45 s », « 2 min 51 s », « 1 h 05 ». @param {number} ms */
export function lasted(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
}

/** Why a read failed. @param {{ code: string, detail: number | null }} error @param {string} program */
export function failure({ code, detail }, program) {
  switch (code) {
    case "missing": return `${program} ne se lance pas sur cette machine`;
    case "hub": return `${program} demande que ce hub soit ouvert par Hub d'apps`;
    case "timeout": return `${program} n'a pas répondu en ${lasted((detail ?? 0) * 1000)}`;
    case "exit": return `${program} a échoué (code ${detail ?? "inconnu"})`;
    case "unreadable": return `la réponse n'est pas lisible (${program})`;
    case "format": return `la réponse n'a pas la forme attendue (${program})`;
    case "setting": return `il manque un réglage (${program})`;
    default: return `raison inconnue (${code})`;
  }
}

/**
 * What a panel says of its own data. `answer` null: the server never answered this page; `away`: it does not answer now.
 * @param {Answer | null} answer
 * `broken`: this page could not draw it.
 * @param {{ away?: boolean, broken?: boolean, age?: (at: string) => string }} [o]
 * @returns {{ tone: "ok" | "busy" | "bad", text: string }}
 */
export function stateOf(answer, { away = false, broken = false, age = ageText } = {}) {
  const when = answer?.at ? age(answer.at) || "à une date inconnue" : "";
  if (away) return { tone: "bad", text: `Le serveur de ce hub ne répond pas. ${when ? `Dernière lecture : ${when}.` : "Rien n'est gardé sur cet appareil : l'état est inconnu."}` };
  if (!answer) return { tone: "busy", text: "Ouverture…" };
  if (broken) return { tone: "bad", text: `Cette page ne sait pas afficher la réponse lue ${when}. « Relire » en demande une nouvelle.` };
  const busy = answer.reading === "running" ? "en cours" : answer.reading === "queued" ? "en attente de son tour" : "";
  if (answer.error) {
    const why = failure(answer.error, answer.program);
    const next = busy ? ` Nouvelle lecture ${busy}.` : "";
    return { tone: "bad", text: when ? `La dernière relecture a échoué : ${why}. Ce qui est affiché a été lu ${when}.${next}` : `Pas encore lu : ${why}. L'état est inconnu.${next}` };
  }
  if (!when) return { tone: "busy", text: busy ? `Première lecture ${busy} : l'état est encore inconnu.` : "Pas encore lu : l'état est inconnu." };
  const took = answer.took_ms ? ` (la dernière a pris ${lasted(answer.took_ms)})` : "";
  return busy ? { tone: "busy", text: `Lu ${when}. Relecture ${busy}${took}.` } : { tone: "ok", text: `Lu ${when}.` };
}

/**
 * The panels of the page: each `section[data-read]` shows one read. `draw[name](data, content)` fills its content and is
 * called again when a newer answer comes.
 * @param {{ hub: string, draw: Record<string, (data: any, content: HTMLElement) => void>, root?: ParentNode }} o
 */
export function mountPanels({ hub, draw, root = document }) {
  const reads = createReads({ store: globalThis.indexedDB ? indexedDbReads(`${hub}-reads`) : undefined });
  const panels = [...root.querySelectorAll("section[data-read]")].map((section) => panel(/** @type {HTMLElement} */ (section)));

  /** @param {HTMLElement} section */
  function panel(section) {
    const name = section.dataset.read ?? "";
    const path = `/api/reads/${name}`;
    const state = /** @type {HTMLElement} */ (section.querySelector(".state"));
    const content = /** @type {HTMLElement} */ (section.querySelector(".content"));
    const words = el("p", { role: "status" }, "Ouverture…");
    const button = el("button", { type: "button" }, "Relire");
    state.replaceChildren(words, button);
    /** @type {Answer | null} */
    let answer = null;
    let away = false;
    let broken = false;
    let drawn = "";
    let timer = 0;

    const say = () => {
      const said = stateOf(answer, { away, broken });
      state.dataset.tone = said.tone;
      // (a live region speaks at each change: only a change of words is written)
      if (words.textContent !== said.text) words.textContent = said.text;
    };
    /** @param {Answer} next */
    const show = (next) => {
      answer = next;
      if (!next.data) {
        content.replaceChildren();
        drawn = "";
        broken = false;
      } else if (drawn !== next.at) {
        // (an answer kept by an older version of the hub may lack what this page reads: it is not a server that is off)
        try {
          draw[name]?.(next.data, content);
          broken = false;
        } catch (err) {
          console.error(err);
          content.replaceChildren();
          broken = true;
        }
        drawn = next.at ?? "";
      }
      say();
    };
    const ask = async () => {
      clearTimeout(timer);
      // (a page nobody looks at asks for no read: it asks again once it is shown)
      if (document.visibilityState !== "visible") return;
      try {
        const read = await reads.get(path);
        away = read.stale;
        show(/** @type {any} */ (read.data));
      } catch {
        away = true;
        say();
      }
      clearTimeout(timer);
      timer = window.setTimeout(ask, !away && answer?.reading !== "no" ? SOON : LATER);
    };
    button.addEventListener("click", async () => {
      button.setAttribute("aria-busy", "true");
      try {
        await fetch(`${path}/again`, { method: "POST" });
      } catch {
        // (the next ask says that the server does not answer)
      }
      await ask();
      button.removeAttribute("aria-busy");
    });
    return { ask, say, last: () => reads.last(path).then((last) => { if (last?.data && !answer) show(/** @type {any} */ (last.data)); }).catch(() => undefined) };
  }

  const askAll = async () => {
    for (const p of panels) await p.ask();
  };
  setInterval(() => panels.forEach((p) => p.say()), 30_000);
  document.addEventListener("hubui:status", askAll);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") askAll(); });
  return Promise.all(panels.map((p) => p.last())).then(askAll);
}

/** A few figures on one line. @param {[string, string | number][]} pairs label, value */
export const figures = (pairs) => el("dl", { class: "figures" }, pairs.map(([label, value]) => el("div", {}, el("dt", {}, label), el("dd", {}, typeof value === "number" ? new Intl.NumberFormat("fr").format(value) : value))));

/** Names and what they hold, the empty ones left out. @param {[string, unknown][]} pairs */
export const facts = (pairs) => el("dl", { class: "facts-list" }, pairs.filter(([, v]) => v !== "" && v !== null && v !== undefined && v !== false).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));

/** A link to another site or hub, https or this PC only; the words alone for any other address. @param {string} url @param {string} text */
export const link = (url, text) => (/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : el("span", {}, text));

/**
 * @template T
 * @typedef {object} ListOptions
 * @property {string} search the label of its search field
 * @property {(item: T) => string} text what the search reads
 * @property {(item: T) => { id: string, what: string, title: string, facts?: string, more: unknown }} row a line, and what it opens on
 * @property {[string, string, (item: T) => boolean][]} [segments] id, label, which items; « Tout » comes first by itself
 * @property {string} [segment] the one shown first
 * @property {(item: T) => string} [group] the heading a line stands under
 * @property {[string, string]} noun « essai », « essais »
 */

/**
 * A list one searches, filters and opens in place. It stays the same element from one answer to the next: what is typed,
 * the filter, the lines opened and the focus are kept.
 * @template T
 * @param {ListOptions<T>} o
 */
export function createList(o) {
  /** @type {T[]} */
  let items = [];
  let segment = o.segment ?? "";
  let shown = SHOWN;
  const field = /** @type {HTMLInputElement} */ (el("input", { type: "search", "aria-label": o.search, placeholder: o.search, autocomplete: "off" }));
  const seg = el("div", { class: "seg kinds", role: "group", "aria-label": "Montrer" });
  const said = el("p", { class: "mute said", role: "status" });
  const rows = el("div", { class: "groups" });
  const node = el("div", { class: "list" }, el("div", { class: "tools" }, field, seg), said, rows);
  const segments = /** @type {[string, string, (item: T) => boolean][]} */ ([["", "Tout", () => true], ...(o.segments ?? [])]);

  const found = () => {
    const words = plain(field.value).split(/\s+/).filter(Boolean);
    return items.filter((item) => { const text = plain(o.text(item)); return words.every((w) => text.includes(w)); });
  };
  /** @param {T} item */
  const line = (item) => {
    const r = o.row(item);
    return el("li", {}, el("details", { class: "row", "data-id": r.id },
      el("summary", {}, el("span", { class: "what" }, r.what), el("span", { class: "title" }, r.title), el("span", { class: "facts" }, r.facts)),
      el("div", { class: "more" }, r.more)));
  };
  const draw = () => {
    const all = found();
    const test = segments.find(([id]) => id === segment)?.[2] ?? (() => true);
    const some = all.filter(test);
    if (seg.childElementCount !== segments.length) seg.replaceChildren(...segments.map(([id]) => el("button", { type: "button", onclick: () => { segment = id; shown = SHOWN; draw(); } })));
    segments.forEach(([id, label, of], i) => {
      const b = /** @type {HTMLElement} */ (seg.children[i]);
      b.textContent = `${label} ${all.filter(of).length}`;
      b.setAttribute("aria-pressed", String(id === segment));
    });
    seg.hidden = segments.length < 2;
    const open = new Set([...rows.querySelectorAll("details[open]")].map((d) => /** @type {HTMLElement} */ (d).dataset.id));
    const active = document.activeElement;
    const focused = active && rows.contains(active) ? /** @type {HTMLElement | null} */ (active.closest("details"))?.dataset.id : undefined;
    /** @type {Map<string, T[]>} */
    const groups = new Map();
    for (const item of some.slice(0, shown)) {
      const g = o.group?.(item) ?? "";
      groups.set(g, [...(groups.get(g) ?? []), item]);
    }
    const total = (/** @type {string} */ g) => some.filter((item) => o.group?.(item) === g).length;
    rows.replaceChildren(...[...groups].flatMap(([g, of]) => [...(g ? [el("h3", {}, `${g} : ${total(g)}`)] : []), el("ul", { class: "rows" }, of.map(line))]));
    if (some.length > shown) rows.append(el("button", { type: "button", onclick: () => { shown += SHOWN; draw(); } }, `Montrer la suite (${some.length - shown})`));
    for (const d of /** @type {NodeListOf<HTMLDetailsElement>} */ (rows.querySelectorAll("details"))) {
      if (open.has(d.dataset.id)) d.open = true;
      if (focused !== undefined && d.dataset.id === focused) d.querySelector("summary")?.focus();
    }
    const words = items.length === 0 ? `Aucun ${o.noun[0]} lu.` : some.length === 0 ? `Aucun ${o.noun[0]} ne correspond.` : count(some.length, o.noun[0], o.noun[1]);
    if (said.textContent !== words) said.textContent = words;
  };
  field.addEventListener("input", () => { shown = SHOWN; draw(); });
  return {
    node,
    /** @param {T[]} next */
    update(next) {
      items = next;
      draw();
    },
  };
}
