// The page's side of the choice of an AI provider (@hub/web-kit/ai's createAiChoice, hub-apps
// ADR-2026-12-25-kit-alerts-and-ai-choice): who answers now and where the words go, for everyone; the setting itself for
// whoever may change it. From Coulisses' web/ia.js. Served under /kit:
//
//   const { mountAiChoice } = await import("/kit/ai-choice.js");
//   await mountAiChoice("#ai", { app: "Garden" });
//
// The key goes to the server once and never comes back: the page only knows whether there is one. Its words are French;
// `text` replaces any of them.
import { askServer, fill, h, outside, PanelError, secretField, spaced, statusLine } from "./panel.js";

/** @type {Record<string, string>} */
export const AI_TEXT = {
  title: "L'IA de {app}", none: "Aucune IA n'est choisie : rien ne part.", own: "{app} utilise son IA habituelle.", now: "{name} répond, avec le modèle {model}.", nowBare: "{name} répond.",
  stays: "Tout reste sur l'ordinateur de {app}.", leaves: "Ce que vous demandez part chez {name} ({to}).", other: "Autre adresse", here: "sur cet ordinateur",
  choose: "Choisir une IA", change: "Changer", off: "Ne plus utiliser cette IA", provider: "Fournisseur", address: "Adresse", key: "Clé", keyMaybe: "Clé, s'il en faut une", keyKept: "Déjà enregistrée : laissez vide pour la garder",
  models: "Voir les modèles", modelsWhat: "Gratuit : cela vérifie aussi que tout répond.", modelsNone: "Aucun modèle proposé à cette adresse.", modelsNoneHere: "Aucun modèle n'est encore installé.", model: "Modèle", limit: "Demandes par jour et par personne, au plus",
  secret: "La clé est gardée sur l'ordinateur de {app}, jamais montrée à nouveau.", save: "Utiliser cette IA", cancel: "Annuler", saved: "C'est enregistré.", wait: "Un instant…", show: "Voir", hide: "Cacher",
  "note.ollama": "Gratuit, sans compte. Le modèle se télécharge une fois et tourne sur l'ordinateur de {app}. Il est plus lent sans carte graphique.", "note.lmstudio": "Gratuit, sans compte. Ouvrez LM Studio, chargez un modèle et démarrez son serveur.",
  "note.claude": "Payant à l'usage, avec une clé. Ce n'est pas l'abonnement à Claude.", "note.openai": "Payant à l'usage, avec une clé. Ce n'est pas l'abonnement à ChatGPT.",
  "note.mistral": "Payant à l'usage, avec une clé. Avec une offre gratuite, vérifiez si vos demandes peuvent servir à entraîner les modèles.", "note.gemini": "Payant à l'usage, avec une clé. Avec une offre gratuite, vérifiez si vos demandes peuvent servir à améliorer les produits.",
  "note.other": "Un service « compatible OpenAI ». Son adresse finit souvent par /v1.",
  "no.local": "Ce réglage se fait sur l'ordinateur où tourne {app}, à l'adresse localhost.", "no.provider": "Ce fournisseur n'est pas proposé ici.", "no.address": "Cette adresse est à vérifier : sans mot de passe, sans « ? » ni « # ».", "no.address.https": "L'adresse commence par https://, sauf sur cet ordinateur ou le réseau de la maison.",
  "no.key": "Cette clé est à vérifier : collez-la en entier, sans espace.", "no.key.missing": "Ce fournisseur demande une clé.", "no.model": "Choisissez un modèle.", "no.limit": "Le nombre de demandes va de 1 à 500.",
  "no.provider.key": "Le fournisseur refuse cette clé.", "no.provider.credit": "Le fournisseur demande un moyen de paiement ou du crédit.", "no.provider.model": "Rien ne répond à cette adresse comme prévu : vérifiez-la.", "no.provider.busy": "Le fournisseur demande d'attendre : trop de demandes, ou crédit épuisé.",
  "no.provider.down": "Le fournisseur a un souci de son côté. Réessayez plus tard.", "no.provider.unreachable": "Pas de réponse à cette adresse. Le programme est-il ouvert ? La connexion marche-t-elle ?", "no.provider.slow": "Pas de réponse à temps.", "no.provider.refused": "Le fournisseur n'a pas accepté la demande.",
  "no.server": "{app} n'a pas répondu. Réessayez dans un moment.",
};

/**
 * The panel in `el` (an element or a selector), hidden when the app has no choice to offer.
 * @param {string | Element} el
 * @param {{ app?: string, text?: Record<string, string>, base?: string, fetch?: typeof fetch, onChange?: (view: any) => void }} [options]
 */
export async function mountAiChoice(el, options = {}) {
  const found = typeof el === "string" ? document.querySelector(el) : el;
  if (!found) throw new Error("mountAiChoice: no element");
  const host = /** @type {HTMLElement} */ (found);
  const app = options.app ?? document.title, base = options.base ?? "/api/ai/choice";
  const words = /** @type {Record<string, string>} */ ({ ...AI_TEXT, ...options.text });
  const t = (/** @type {string} */ k, /** @type {Record<string, unknown>} */ v = {}) => fill(words[k] ?? k, { app, ...v });
  const ask = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const S = { v: /** @type {any} */ (await askServer(ask, base).catch(() => null)), form: /** @type {any} */ (null), models: /** @type {any[] | null} */ (null), working: false, note: "", bad: false };
  const say = (note = "", bad = false) => { S.note = note; S.bad = bad; };
  const providerOf = (/** @type {string} */ id) => S.v.providers.find((/** @type {any} */ p) => p.id === id);
  const nameOf = (/** @type {any} */ p) => p.name || t("other");

  /** One call; the form is kept in S, so drawing again loses nothing of it. @param {string} verb @param {object} body @param {(got: any) => void} then */
  const act = async (verb, body, then) => {
    if (S.working) return;
    S.working = true;
    say(t("wait"));
    draw();
    try {
      const got = await askServer(ask, `${base}/${verb}`, body);
      say();
      then(got);
    } catch (e) {
      if (!(e instanceof PanelError)) throw e;
      say(t(`no.${e.code}` in words ? `no.${e.code}` : "no.server"), true);
    } finally {
      S.working = false;
      draw();
    }
  };
  const changed = (/** @type {any} */ v) => { S.v = v; S.form = null; S.models = null; say(t("saved")); options.onChange?.(v); };
  const open = () => {
    const was = S.v.setting, p = was ? providerOf(was.provider) : S.v.providers[0];
    S.form = { provider: p.id, base: was?.base ?? p.base, model: was?.model ?? "", key: "", limit: was?.limit ?? 50 };
    S.models = null;
    say();
    draw("provider");
  };
  const sent = () => ({ provider: S.form.provider, base: S.form.base, model: S.form.model, limit: Number(S.form.limit), ...(S.form.key ? { key: S.form.key } : {}) });
  const look = () => act("models", sent(), ({ models }) => {
    S.models = models;
    if (!models.length) say(t(providerOf(S.form.provider).here ? "modelsNoneHere" : "modelsNone"), true);
    else if (!models.some((/** @type {any} */ m) => m.id === S.form.model)) S.form.model = models[0].id;
  });

  const btn = (/** @type {string} */ label, /** @type {() => void} */ click, more = {}) => h("button", { type: "button", disabled: S.working, ...more, on: { click } }, label);
  function form() {
    const f = S.form, p = providerOf(f.provider), was = S.v.setting, kept = was?.key && was.provider === f.provider && was.base === f.base;
    const set = (/** @type {string} */ k) => (/** @type {any} */ e) => { f[k] = e.target.value.trim(); };
    const field = (/** @type {string} */ label, /** @type {any} */ input) => h("p", {}, h("label", {}, label, " ", input));
    const other = (/** @type {any} */ e) => { const next = providerOf(e.target.value); Object.assign(f, { provider: next.id, base: next.base, model: "", key: "" }); S.models = null; say(); draw("provider"); };
    return h("form", { on: { submit: (/** @type {any} */ e) => { e.preventDefault(); void act("save", sent(), changed); } } },
      field(t("provider"), h("select", { "data-ai": "provider", on: { change: other } }, S.v.providers.map((/** @type {any} */ x) => h("option", { value: x.id, selected: x.id === f.provider }, x.here ? `${nameOf(x)}, ${t("here")}` : nameOf(x))))),
      h("p", { class: "mute" }, t(`note.${p.id}`), " ", p.site ? outside(p.site, p.site.replace("https://", "")) : null),
      p.here || p.free ? field(t("address"), h("input", { type: "url", "data-ai": "base", value: f.base, placeholder: "https://…/v1", required: true, on: { input: set("base") } })) : null,
      p.key || p.free ? [secretField("key", t(p.key ? "key" : "keyMaybe"), words, { "data-ai": "key", value: f.key, placeholder: kept ? t("keyKept") : null, on: { input: set("key") } }), h("p", { class: "mute" }, t("secret"))] : null,
      h("p", {}, btn(t("models"), look, { "data-ai": "models" }), " ", h("span", { class: "mute" }, t("modelsWhat"))),
      field(t("model"), S.models?.length ? h("select", { "data-ai": "model", on: { change: set("model") } }, S.models.map((m) => h("option", { value: m.id, selected: m.id === f.model }, m.name ? `${m.name} (${m.id})` : m.id)))
        : h("input", { type: "text", "data-ai": "model", value: f.model, maxlength: 120, required: true, spellcheck: "false", autocapitalize: "off", on: { input: set("model") } })),
      field(t("limit"), h("input", { type: "number", "data-ai": "limit", min: 1, max: 500, value: f.limit, on: { input: set("limit") } })),
      h("p", {}, h("button", { type: "submit", class: "btn primary", disabled: S.working }, t("save")), " ", btn(t("cancel"), () => { S.form = null; say(); draw("open"); })));
  }
  const status = () => {
    const c = S.v.chosen, name = c && (c.name || c.to.split(" ")[1]);
    if (!c) return t(S.v.on ? "own" : "none");
    return `${S.v.setting ? t("now", { name, model: S.v.setting.model }) : t("nowBare", { name })} ${c.here ? t("stays") : t("leaves", { name, to: c.to.split(" ")[1] })}`;
  };
  function draw(focus = "") {
    host.hidden = !S.v;
    if (!S.v) return;
    // Drawn again, the place where the person was is given back.
    const at = focus || (host.contains(document.activeElement) ? document.activeElement?.getAttribute("data-ai") : "");
    host.replaceChildren(h("h3", {}, t("title")), h("p", {}, status()),
      S.form ? form() : S.v.mayChange ? h("p", {}, spaced([btn(t(S.v.chosen ? "change" : "choose"), open, { "data-ai": "open" }), S.v.chosen ? btn(t("off"), () => void act("off", {}, changed), { "data-ai": "off" }) : null])) : "",
      S.working ? h("p", { role: "status" }, S.note) : statusLine(S.note, S.bad));
    if (at) /** @type {HTMLElement | null} */ (host.querySelector(`[data-ai="${at}"]`) ?? host.querySelector("button"))?.focus({ preventScroll: true });
  }
  draw();
  return { el: host, destroy: () => host.replaceChildren() };
}
