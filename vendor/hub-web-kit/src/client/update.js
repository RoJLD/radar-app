// The page's side of an app's own updates (@hub/web-kit/update/node, ADR-2026-12-26-kit-update-notice): a band at
// the top of the page says that a version is out, with what is new, « Mettre à jour et relancer » and « Plus tard ». The
// update stops the server this page comes from: the page waits, loads itself again, then says how it went. Served under
// /kit:
//
//   import("/kit/update.js").then(({ mountUpdate }) => mountUpdate({ app: "Garden" })).catch(() => undefined);
//
// It shows nothing while there is nothing to say. On a phone it says that a version is out, without the button: an update
// is asked on the app's own computer. Its words are French; `text` replaces any of them.
import { askServer, fill, h, spaced } from "./panel.js";

/** @type {Record<string, string>} */
export const UPDATE_TEXT = {
  title: "Mise à jour disponible", label: "Mise à jour de {app}",
  news: "Les nouveautés", more: "Et d'autres changements plus anciens.", none: "Aucun détail donné.",
  go: "Mettre à jour et relancer", later: "Plus tard",
  promise: "{app} s'arrête quelques minutes. Tes données sont copiées avant, et l'ancienne version revient si la nouvelle ne démarre pas.",
  elsewhere: "Elle se lance depuis l'ordinateur où {app} est installée.",
  byHand: "{app} n'a pas été ouverte par son icône : ferme-la, puis rouvre-la ainsi pour la mettre à jour.",
  wait: "Mise à jour en cours", "wait.text": "{app} s'arrête, se met à jour, puis cette page se recharge seule. Laisse l'ordinateur allumé.",
  "wait.long": "C'est plus long que prévu. Si rien ne change, rouvre {app} par son icône : tes données ont été copiées avant.",
  done: "C'est à jour", back: "L'ancienne version est revenue", refused: "La mise à jour n'a pas eu lieu", close: "Fermer", why: "Le détail",
  "why.changed": "Une version plus récente vient de sortir. Regarde les nouveautés, puis recommence.",
  "why.refused": "Le dossier de {app} n'est pas prêt pour une mise à jour. Rien n'a été changé.",
  "why.build": "La nouvelle version n'a pas pu être préparée. Tes données n'ont pas bougé.",
  "why.start": "La nouvelle version n'a pas démarré. Tes données sont celles d'avant la mise à jour.",
  "why.cut": "Elle a été interrompue avant la fin.",
  "why.running": "Une mise à jour est déjà en cours.",
  "why.silent": "{app} n'a pas répondu. Réessaie dans un moment.",
  "why.other": "Elle a rencontré un problème. Tes données sont en place.",
};

const LATER_MS = 24 * 60 * 60_000;
const STYLE = {
  band: "box-sizing:border-box;margin:var(--ui-space-4,16px) 0;padding:var(--ui-space-4,16px);border:1px solid var(--ui-accent,currentColor);border-radius:var(--ui-radius,8px);background:var(--ui-panel,Canvas);color:var(--ui-ink,CanvasText);overflow-wrap:anywhere",
  first: "margin:0 0 var(--ui-space-2,8px);font-weight:600",
  text: "margin:0 0 var(--ui-space-3,12px)",
  keys: "margin:0",
  more: "display:list-item;min-height:0;padding-block:10px;cursor:pointer", // its arrow, which the kit's flex row hides
};

/**
 * @typedef {{ to: string, news: string[], more: boolean }} Offer
 * @typedef {{ id: string, state: "running" | "done" | "back" | "refused" | "stuck", code?: string, detail?: string }} Last
 * @typedef {{ managed: boolean, offer: Offer | null, may: boolean, last: Last | null }} State
 * @typedef {{ app?: string, text?: Record<string, string>, into?: string | Element, base?: string, fetch?: typeof fetch, keep?: Pick<Storage, "getItem" | "setItem" | "removeItem">, reload?: () => void, now?: () => number, pollMs?: number, longMs?: number, lookMs?: number }} UpdateNoticeOptions
 * `app`: the app's name, the page's title by default; `into`: where the band goes, the top of the page by default; the
 * others are for the tests.
 */

/**
 * Shows the band when there is something to say, and looks again every hour. Answers `{ look, stop }`.
 * @param {UpdateNoticeOptions} [options]
 */
export async function mountUpdate(options = {}) {
  const { base = "/api/app/update", pollMs = 2_000, longMs = 10 * 60_000, lookMs = 60 * 60_000, now = Date.now } = options;
  const app = options.app ?? document.title;
  const ask = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const reload = options.reload ?? (() => globalThis.location.reload());
  const words = /** @type {Record<string, string>} */ ({ ...UPDATE_TEXT, ...options.text });
  const t = (/** @type {string} */ k) => fill(words[k] ?? k, { app });
  const host = /** @type {Element} */ ((typeof options.into === "string" ? document.querySelector(options.into) : options.into) ?? document.body);

  // What this browser remembers: the update it asked for, and « Plus tard ». Without a storage, it only forgets.
  const kept = {
    /** @param {string} k */
    get(k) { try { return (options.keep ?? globalThis.localStorage).getItem(`hubkit.update.${k}`); } catch { return null; } },
    /** @param {string} k @param {string | null} v */
    set(k, v) { try { const s = options.keep ?? globalThis.localStorage; if (v === null) s.removeItem(`hubkit.update.${k}`); else s.setItem(`hubkit.update.${k}`, v); } catch { /* it only forgets */ } },
  };

  const band = h("section", { "aria-label": t("label"), style: STYLE.band, hidden: true });
  const wait = h("dialog", { "aria-label": t("wait"), style: "max-width:28rem", on: { cancel: (/** @type {Event} */ e) => e.preventDefault() } });
  // A body with no padding of its own would put the band against the window's edges.
  if (host === document.body && !parseFloat(getComputedStyle(host).paddingLeft)) band.style.marginInline = "var(--ui-space-4,16px)";
  host.prepend(band);
  document.body.append(wait);
  let shown = "", waiting = false, stopped = false;

  /** @returns {Promise<State | null>} */
  async function read() {
    try {
      const res = await ask(base, { credentials: "same-origin", cache: "no-store" });
      const said = res.ok ? await res.json() : null;
      return said && typeof said.managed === "boolean" ? said : null;
    } catch {
      return null;
    }
  }

  const say = (/** @type {any[]} */ ...kids) => {
    band.replaceChildren(...kids.filter(Boolean));
    band.hidden = false;
  };
  const hide = () => {
    band.hidden = true;
    shown = "";
  };

  /** What became of the update, or why it did not begin. @param {string} title @param {string} code @param {string} [detail] */
  function tell(title, code, detail) {
    const ok = title === "done";
    shown = `told ${title}`;
    say(
      h("p", { role: "status", "data-ui-state": ok ? "ok" : "error", style: STYLE.first }, t(title)),
      ok ? null : h("p", { style: STYLE.text }, t(words[`why.${code}`] ? `why.${code}` : "why.other")),
      detail && !ok ? h("details", { style: STYLE.text }, h("summary", { style: STYLE.more }, t("why")), h("code", {}, detail)) : null,
      h("p", { style: STYLE.keys }, h("button", { type: "button", class: "btn", on: { click: () => { hide(); void look(); } } }, t("close"))),
    );
  }

  /** @param {Offer} offer @param {boolean} may */
  function announce(offer, may) {
    const as = `${offer.to} ${may}`;
    if (shown === as) return; // drawn again, it would close the news someone reads
    shown = as;
    // Opened on this computer, and still no button: the server was started by hand.
    const here = /^(127\.0\.0\.1|([a-z0-9-]+\.)?localhost|\[::1\])$/.test(globalThis.location.hostname);
    const go = may && h("button", { type: "button", class: "btn primary", on: { click: () => start(offer, go) } }, t("go"));
    say(
      h("p", { role: "status", style: STYLE.first }, t("title")),
      h("details", { style: STYLE.text }, h("summary", { style: STYLE.more }, t("news")), offer.news.length ? h("ul", {}, offer.news.map((n) => h("li", {}, n))) : h("p", {}, t("none")), offer.more ? h("p", {}, t("more")) : null),
      h("p", { style: STYLE.text }, t(may ? "promise" : here ? "byHand" : "elsewhere")),
      h("p", { style: STYLE.keys }, spaced([go, h("button", { type: "button", class: "btn", on: { click: () => { kept.set("later", JSON.stringify({ to: offer.to, until: now() + LATER_MS })); hide(); } } }, t("later"))])),
    );
  }

  /** @param {Offer} offer @param {any} button */
  async function start(offer, button) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const { id } = await askServer(ask, base, { to: offer.to });
      kept.set("asked", id);
      void follow(id);
    } catch (e) {
      const code = /** @type {any} */ (e).code;
      if (code === "running") return void look();
      tell("refused", code);
    }
  }

  /** Waits for the end of an update, through the server's absence, then loads the page again: its files are new too. @param {string} id */
  async function follow(id) {
    if (waiting) return;
    waiting = true;
    hide();
    const since = now();
    const long = h("p", { role: "status" });
    wait.replaceChildren(h("h2", { tabindex: "-1", style: "margin-top:0;outline:none" }, t("wait")), h("p", {}, t("wait.text")), h("progress", { "aria-label": t("wait") }), long);
    // Nothing typed from here on would survive the reload.
    if (!wait.open) wait.showModal();
    while (!stopped) {
      await new Promise((r) => setTimeout(r, pollMs));
      const last = (await read())?.last;
      if (last && (last.id !== id || last.state !== "running")) {
        kept.set("asked", id);
        return reload();
      }
      if (!long.textContent && now() - since > longMs) long.textContent = t("wait.long");
    }
  }

  async function look() {
    if (waiting || stopped) return;
    const state = await read();
    if (!state || waiting || stopped) return;
    const { last, offer, may } = state;
    if (last?.state === "running") return void follow(last.id);
    const asked = kept.get("asked");
    if (asked) {
      kept.set("asked", null);
      if (last?.id === asked) return tell(last.state === "done" ? "done" : last.state === "refused" ? "refused" : "back", last.code ?? "other", last.detail);
    }
    if (shown.startsWith("told")) return; // until it is closed
    /** @type {{ to?: string, until?: number }} */
    let later = {};
    try { later = JSON.parse(kept.get("later") ?? "{}") ?? {}; } catch { /* as if never said */ }
    if (!offer || (later.to === offer.to && now() < (later.until ?? 0))) return hide();
    announce(offer, may);
  }

  await look();
  // The server looks a few seconds after it starts, often after this page asked: once more soon, then every hour.
  const soon = setTimeout(look, Math.min(30_000, lookMs));
  const hourly = setInterval(look, lookMs);
  return {
    look,
    stop() {
      stopped = true;
      clearTimeout(soon);
      clearInterval(hourly);
      if (wait.open) wait.close();
      band.remove();
      wait.remove();
    },
  };
}
