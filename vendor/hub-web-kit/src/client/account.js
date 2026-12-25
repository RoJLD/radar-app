// The page's side of an account's safety (@hub/web-kit/accounts, hub-apps ADR-2026-12-25-kit-account-panel): one's passkeys,
// the devices signed in and what happened lately, with what a lost phone asks for: taking its key off, signing it out.
// Served under /kit:
//
//   const { mountAccount } = await import("/kit/account.js");
//   await mountAccount("#account-safety");
//
// Nothing is shown to somebody signed out, nor when the server does not answer. Its words say neither « tu » nor « vous »;
// `text` replaces any of them.
import { fill, h, spaced, statusLine } from "./panel.js";
import { createSignIn } from "./passkey.js";

/** @type {Record<string, string>} */
export const ACCOUNT_TEXT = {
  keys: "Clés d'accès", key: "Appareil", made: "créée le {date}", used: "utilisée le {date}", remove: "Retirer",
  "remove.ask": "Retirer cette clé ? Les autres appareils seront aussi déconnectés.", "remove.yes": "Oui, retirer", "remove.done": "Clé retirée, autres appareils déconnectés.",
  one: "Une seule clé : en ajouter une sur un autre appareil évite de perdre ce compte avec le téléphone.",
  sessions: "Appareils connectés", unknown: "Appareil inconnu", since: "depuis le {date}", here: "celui-ci",
  close: "Déconnecter", "close.done": "Appareil déconnecté.", others: "Déconnecter tous les autres", "others.done": "Autres appareils déconnectés.",
  events: "Activité récente", none: "Rien pour l'instant.", cancel: "Annuler", wait: "Un instant…",
  "on.sign-up": "compte créé", "on.sign-in": "connexion", "on.sign-out": "déconnexion", "on.sessions-closed": "autre appareil déconnecté",
  "on.passkey-added": "clé d'accès ajoutée", "on.passkey-removed": "clé d'accès retirée", "on.refused-sign-in": "connexion refusée",
  "on.refused-invite": "invitation refusée", "on.refused-origin": "demande d'un autre site refusée",
};

/** The same, for an app whose page says « passkey »: `text: SAYS_PASSKEY`. @type {Record<string, string>} */
export const SAYS_PASSKEY = {
  keys: "Passkeys", "remove.ask": "Retirer cette passkey ? Les autres appareils seront aussi déconnectés.", "remove.done": "Passkey retirée, autres appareils déconnectés.",
  one: "Une seule passkey : en ajouter une sur un autre appareil évite de perdre ce compte avec le téléphone.",
  "on.passkey-added": "passkey ajoutée", "on.passkey-removed": "passkey retirée",
};

/**
 * @typedef {{ text?: Record<string, string>, button?: string, signIn?: ReturnType<typeof createSignIn>, locale?: string }} AccountPanelOptions
 * `button`: the class of the page's buttons; `signIn`: the page's own createSignIn(), for its words or its fetch.
 */

/**
 * The panel in `el` (an element or a selector). Answers how to draw it again, after the page added a key for example.
 * @param {string | Element} el @param {AccountPanelOptions} [options]
 */
export async function mountAccount(el, options = {}) {
  const found = typeof el === "string" ? document.querySelector(el) : el;
  if (!found) throw new Error("mountAccount: no element");
  const host = /** @type {HTMLElement} */ (found);
  const { signIn = createSignIn(), locale = "fr-FR" } = options;
  const words = { ...ACCOUNT_TEXT, ...options.text };
  const t = (/** @type {string} */ k, /** @type {Record<string, unknown>} */ v = {}) => fill(words[k] ?? k, v);
  const day = (/** @type {string} */ iso) => new Date(iso).toLocaleDateString(locale);
  const hour = (/** @type {string} */ iso) => new Date(iso).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  const S = { me: /** @type {any} */ (null), sessions: /** @type {any[]} */ ([]), events: /** @type {any[]} */ ([]), asking: "", open: false, note: "", bad: false, working: false };

  async function read() {
    try {
      S.me = await signIn.me();
      if (S.me?.mode !== "passkey") S.me = null;
      if (S.me) [S.sessions, S.events] = await Promise.all([signIn.sessions(), signIn.events()]);
    } catch {
      S.me = null;
    }
    draw();
  }
  /** One act: what it answers is read again from the server, a refusal is said in the server's own words. */
  const act = (/** @type {() => Promise<unknown>} */ work, /** @type {string} */ done) => async () => {
    if (S.working) return;
    Object.assign(S, { working: true, note: "", bad: false });
    draw();
    try {
      await work();
      Object.assign(S, { note: t(done), asking: "" });
    } catch (e) {
      Object.assign(S, { note: /** @type {Error} */ (e).message, bad: true });
    }
    S.working = false;
    await read();
  };
  const btn = (/** @type {string} */ label, /** @type {() => unknown} */ click, /** @type {string} */ about = "") =>
    h("button", { type: "button", class: options.button, disabled: S.working, "aria-label": about ? `${label} : ${about}` : null, on: { click } }, label);
  const ask = (/** @type {string} */ id) => () => { S.asking = id; draw(); };
  const row = (/** @type {string} */ name, /** @type {(string | false)[]} */ said, /** @type {any} */ keys) =>
    h("li", {}, h("strong", {}, name), " ", h("span", { class: "mute" }, said.filter(Boolean).join(" · ")), " ", keys);

  function keyRow(/** @type {any} */ k) {
    const name = k.deviceLabel || t("key");
    const keys = S.me.passkeys.length < 2 ? null
      : S.asking === k.id ? h("p", {}, t("remove.ask"), " ", spaced([btn(t("remove.yes"), act(() => signIn.removePasskey(k.id), "remove.done"), name), btn(t("cancel"), ask(""))]))
        : btn(t("remove"), ask(k.id), name);
    return row(name, [t("made", { date: day(k.createdAt) }), k.lastUsedAt && t("used", { date: day(k.lastUsedAt) })], keys);
  }
  const sessionRow = (/** @type {any} */ s) => {
    const name = s.device ?? t("unknown");
    return row(name, [t("since", { date: hour(s.createdAt) }), s.current && t("here")], s.current ? null : btn(t("close"), act(() => signIn.closeSession(s.id), "close.done"), name));
  };

  function draw() {
    host.hidden = !S.me;
    if (!S.me) return host.replaceChildren();
    host.replaceChildren(
      h("h3", {}, t("keys")), h("ul", {}, S.me.passkeys.map(keyRow)), S.me.passkeys.length === 1 ? h("p", { class: "mute" }, t("one")) : "",
      h("h3", {}, t("sessions")), h("ul", {}, S.sessions.map(sessionRow)), S.sessions.length > 2 ? h("p", {}, btn(t("others"), act(() => signIn.signOutElsewhere(), "others.done"))) : "",
      S.working ? h("p", { role: "status" }, t("wait")) : statusLine(S.note, S.bad),
      h("details", { open: S.open, on: { toggle: (/** @type {any} */ e) => { S.open = e.target.open; } } }, h("summary", {}, t("events")),
        S.events.length ? h("ul", {}, S.events.map((e) => h("li", {}, [hour(e.at), t(`on.${e.kind}`), e.device].filter(Boolean).join(" · ")))) : h("p", { class: "mute" }, t("none"))),
    );
  }

  await read();
  return { refresh: read };
}
