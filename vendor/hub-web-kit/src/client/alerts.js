// The page's side of the kit's alerts (@hub/web-kit/alerts, ADR-2026-12-25-kit-alerts-and-ai-choice): each person
// chooses ntfy, Telegram or a mail, one short step after the other, and on the app's own PC its owner sets Telegram and
// the mailbox. From an app's own code. Served under /kit:
//
//   const { mountAlerts } = await import("/kit/alerts.js");
//   await mountAlerts("#alerts", { app: "Garden" });
//
// It shows only what the server offers, and nothing at all when it offers nothing. A token or a password goes to the
// server once and never comes back. Its words are French; `text` replaces any of them.
import { askServer, copyable, fill, h, outside, PanelError, secretField, spaced, statusLine, stepOf } from "./panel.js";

const STORES = [["iPhone", "https://apps.apple.com/us/app/ntfy/id1625396347"], ["Android", "https://play.google.com/store/apps/details?id=io.heckel.ntfy"], ["F-Droid", "https://f-droid.org/en/packages/io.heckel.ntfy/"]];
/** Mailboxes the guide knows. */
const BOXES = [
  { id: "gmail", name: "Gmail", host: "smtp.gmail.com" },
  { id: "orange", name: "Orange", host: "smtp.orange.fr" },
  { id: "free", name: "Free", host: "smtp.free.fr" },
  { id: "sfr", name: "SFR", host: "smtp.sfr.fr" },
  { id: "laposte", name: "La Poste", host: "smtp.laposte.net" },
  { id: "other", name: "", host: "" },
];
/** The ways whose address a person types, then proves by a code sent there (the server's TYPED, the mail aside). */
const TYPED = ["mail", "discord", "webhook"];
const TWO_STEPS_LINK = "https://myaccount.google.com/signinoptions/two-step-verification", GMAIL_ACCESS_LINK = "https://myaccount.google.com/apppasswords";

/** @type {Record<string, string>} */
export const ALERT_TEXT = {
  title: "Être prévenu·e autrement",
  promise: "Ces services peuvent lire ce qu'ils transportent : {app} n'y envoie que quelques mots.",
  on: "Activé", start: "Commencer", stop: "Arrêter", cancel: "Annuler", next: "Suite", back: "Retour", finish: "Terminer", again: "Essayer",
  step: "Étape {n} sur {of}", copy: "Copier", copied: "Copié.", copyNo: "La copie n'a pas marché : sélectionnez le texte à la main.", show: "Voir", hide: "Cacher",
  wait: "Un instant…", tested: "Message d'essai envoyé.", stopped: "C'est arrêté, l'adresse est effacée.", done: "C'est activé.", doneTrial: "C'est activé. Un message d'essai vient de partir.",
  ntfy: "ntfy", "ntfy.what": "Une application gratuite de notifications, sans compte à créer.",
  "ntfy.1": "Installez ntfy sur votre téléphone", "ntfy.1.text": "Dites oui quand l'application demande à envoyer des notifications.",
  "ntfy.2": "Ajoutez votre sujet", "ntfy.2.text": "Dans ntfy, touchez + et collez ce nom, puis validez.", "ntfy.2.secret": "Ne donnez ce nom à personne : qui le connaît lit vos messages.",
  "ntfy.3": "Recevez un essai", "ntfy.3.text": "{app} vous envoie un message. Gardez votre téléphone près de vous.", "ntfy.3.send": "Envoyer l'essai",
  telegram: "Telegram", "telegram.what": "Un robot vous écrit dans Telegram.",
  "telegram.1": "Ouvrez le robot dans Telegram", "telegram.1.text": "Touchez « Démarrer » en bas de la conversation, puis revenez ici.", "telegram.1.open": "Ouvrir le robot",
  "telegram.2": "Recevez un essai", "telegram.2.text": "Vous avez touché « Démarrer » ? Le robot vous écrit tout de suite.", "telegram.2.done": "C'est fait",
  mail: "Mail", "mail.what": "Un mail court à l'adresse de votre choix.",
  "mail.1": "Votre adresse mail", "mail.1.field": "Votre adresse", "mail.1.send": "Recevoir un code",
  "mail.2": "Le code reçu", "mail.2.text": "Un code à six chiffres est parti à {address}. Il sert pendant 15 minutes. Regardez aussi dans les indésirables.", "mail.2.field": "Code", "mail.2.done": "Valider",
  discord: "Discord", "discord.what": "Un message dans un salon Discord à vous.",
  "discord.1": "Le webhook de votre salon", "discord.1.text": "Dans Discord : les paramètres du salon, « Intégrations », « Webhooks », « Nouveau webhook », puis « Copier l'URL du webhook ». Collez-la ici.", "discord.1.field": "URL du webhook",
  "discord.2.text": "Un code à six chiffres vient d'arriver dans votre salon ({address}). Il sert pendant 15 minutes.",
  webhook: "Webhook", "webhook.what": "Un message vers un autre service, par son adresse de webhook.",
  "webhook.1": "L'adresse du webhook", "webhook.1.text": "Collez l'adresse que ce service vous a donnée. Seuls les services autorisés sur cet ordinateur sont acceptés.", "webhook.1.field": "Adresse du webhook",
  "webhook.2.text": "Un code à six chiffres vient de partir vers {address}. Il sert pendant 15 minutes.",
  "no.address.discord": "Ce n'est pas l'adresse d'un webhook Discord : elle commence par https://discord.com/api/webhooks/.",
  "no.address.webhook": "Cette adresse n'est pas acceptée : il faut une adresse https d'un service autorisé sur cet ordinateur.",
  "no.no-answer.discord": "Discord n'a pas accepté le message. Vérifiez que le webhook existe encore, puis réessayez.",
  gone: "Ce moyen ne répondra plus : il est arrêté et son adresse est effacée. Recommencez pour le rétablir.",
  "hook.secret": "Cette adresse est une clé : qui la connaît peut écrire à votre place. Elle reste sur cet ordinateur et n'est plus jamais montrée.",
  "no.way": "Ce moyen n'est plus proposé ici.", "no.address": "Cette adresse mail est à vérifier.", "no.too-many": "Trop de codes demandés aujourd'hui. Réessayez demain.",
  "no.wait": "Un code vient de partir. Attendez deux minutes avant d'en demander un autre.", "no.old": "C'est trop vieux : annulez, puis recommencez.", "no.tries": "Trop d'essais : annulez, puis demandez un autre code.",
  "no.code": "Ce n'est pas le bon code.", "no.not-seen": "Telegram ne vous a pas encore vu·e. Ouvrez le lien, touchez « Démarrer », puis revenez ici.",
  "no.no-answer": "Pas de réponse de ce service. Réessayez dans un moment.", "no.server": "{app} n'a pas répondu. Réessayez dans un moment.",
  "set.title": "Réglage de Telegram et du mail", "set.intro": "À faire une fois, sur cet ordinateur. Chacun choisit ensuite s'il veut être prévenu ainsi. ntfy n'a besoin d'aucun réglage.",
  "set.telegram.what": "Gratuit. Il faut un compte Telegram.", "set.mail.what": "Il faut une boîte mail qui envoie.", "set.begin": "Régler", "set.change": "Changer", "set.sent": "Essai envoyé.",
  "set.secret": "Gardé sur cet ordinateur seulement, jamais montré à nouveau.", "set.off": "C'est arrêté, et effacé de cet ordinateur.", "set.off.ask": "Arrêter ? Personne ne recevra plus rien par ce moyen, et il faudra refaire le réglage.", "set.off.yes": "Oui, arrêter",
  "tg.1": "Créez un robot pour {app}", "tg.1.open": "Ouvrir BotFather dans Telegram", "tg.1.text": "BotFather est le service officiel de Telegram. Touchez « Démarrer », puis envoyez-lui ce mot :", "tg.1.names": "Il demande deux noms : celui que l'on verra ({app}), puis un nom d'utilisateur qui finit par « bot ». Un robot sert à une seule app.",
  "tg.2": "Collez le jeton", "tg.2.text": "BotFather donne une longue suite de chiffres et de lettres. Vous pouvez coller tout son message. C'est la clé du robot : ne la donnez à personne.", "tg.2.field": "Jeton", "tg.2.check": "Vérifier et garder",
  "tg.3": "Essayez @{bot}", "tg.3.text": "Le robot est enregistré. Ouvrez-le, touchez « Démarrer », puis revenez ici.", "tg.3.send": "M'envoyer un essai", "tg.3.ok": "L'essai est parti dans Telegram.",
  "box.1": "Quelle boîte enverra les mails ?", "box.1.text": "Ceux qui reçoivent verront cette adresse. Outlook et Hotmail refusent souvent ce genre d'envoi : préférez une autre boîte.", "box.other": "Une autre",
  "box.2": "L'adresse et le mot de passe", "box.2.gmail": "Google demande un mot de passe fait pour {app} : activez d'abord la validation en deux étapes, puis créez un mot de passe d'application et collez-le ici.", "box.2.two": "Validation en deux étapes", "box.2.pass": "Mots de passe d'application",
  "box.2.orange": "Dans votre espace client Orange, autorisez d'abord l'accès des logiciels de messagerie et créez un mot de passe pour eux.", "box.2.other": "Cherchez « serveur d'envoi » ou « SMTP » dans l'aide de votre messagerie.",
  "box.2.address": "Adresse qui envoie", "box.2.host": "Serveur d'envoi", "box.2.password": "Mot de passe", "box.2.try": "Envoyer un essai et garder", "box.2.trial": "Un essai part à cette même adresse. Rien n'est gardé s'il est refusé.",
  "set.no.local": "Ce réglage se fait sur l'ordinateur où tourne {app}, à l'adresse localhost.", "set.no.token": "Ce n'est pas un jeton : il a des chiffres, deux points, puis une longue suite de lettres.",
  "set.no.token.refused": "Telegram ne connaît pas ce jeton. Copiez-le encore une fois en entier.", "set.no.net": "Pas de réponse. Vérifiez la connexion internet de cet ordinateur.", "set.no.busy": "Ce robot sert déjà à un autre programme. Créez-en un pour {app} seulement.",
  "set.no.start": "Le robot ne vous a pas encore vu·e. Ouvrez-le avec le lien d'ici, touchez « Démarrer », puis réessayez.", "set.no.blocked": "Vous avez bloqué ce robot dans Telegram. Débloquez-le, puis réessayez.",
  "set.no.address": "Cette adresse mail est à vérifier.", "set.no.server": "Le nom du serveur est à vérifier : il ressemble à smtp.exemple.fr.", "set.no.store": "Cet ordinateur n'a pas pu garder ce réglage. Rien n'a changé.", "set.no.none": "Rien n'est réglé pour l'instant.",
  "set.no.mail.host": "Ce serveur n'existe pas, ou internet est coupé. Vérifiez son nom.", "set.no.mail.reach": "Le serveur ne répond pas. Un antivirus ou une box bloque parfois l'envoi de mails.", "set.no.mail.secure": "La liaison avec ce serveur n'est pas sûre : rien ne lui a été dit.",
  "set.no.mail.login": "La boîte refuse l'adresse ou le mot de passe. Chez Gmail, il faut le mot de passe d'application.", "set.no.mail.sender": "Cette boîte n'a pas le droit d'envoyer avec cette adresse.", "set.no.mail.refused": "La boîte a refusé le message. Elle a peut-être déjà trop envoyé aujourd'hui.",
};

/** @typedef {{ kind: string, on: boolean, waiting: boolean, link: string, address: string }} Way */
/**
 * @typedef {{ app?: string, text?: Record<string, string>, base?: string, setup?: boolean, fetch?: typeof fetch }} AlertsPanelOptions
 * `app`: the app's name; `base`: the routes' place; `setup: false`: never the owner's setting.
 */

/**
 * The panel in `el` (an element or a selector), hidden while there is nothing to offer.
 * @param {string | Element} el @param {AlertsPanelOptions} [options]
 */
export async function mountAlerts(el, options = {}) {
  const found = typeof el === "string" ? document.querySelector(el) : el;
  if (!found) throw new Error("mountAlerts: no element");
  const host = /** @type {HTMLElement} */ (found);
  const app = options.app ?? document.title, base = options.base ?? "/api/alerts";
  const words = { ...ALERT_TEXT, ...options.text };
  const t = (/** @type {string} */ k, /** @type {Record<string, unknown>} */ v = {}) => fill(words[k] ?? k, { app, ...v });
  const texts = /** @type {Record<string, string>} */ (words);
  const ask = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const [mine, setup] = await Promise.all([askServer(ask, base).catch(() => null), options.setup === false ? null : askServer(ask, `${base}/setup`).catch(() => null)]);

  const S = { ways: /** @type {Way[]} */ (mine?.ways ?? []), setup, working: false, at: /** @type {Record<string, number>} */ ({}), open: new Set(), said: { of: "", note: "", bad: false }, doing: "", n: 1, robot: /** @type {any} */ (null), box: /** @type {any} */ (BOXES[0]), user: "", asking: "" };
  for (const w of S.ways) if (w.waiting) S.open.add(w.kind);
  const say = (/** @type {string} */ of, note = "", bad = false) => { S.said = { of, note, bad }; };
  const saidOf = (/** @type {string} */ of) => (S.said.of === of ? { note: S.said.note, bad: S.said.bad } : { note: "", bad: false });

  /** Follows a wait without drawing again: what was typed is not lost. */
  const hold = (/** @type {string} */ of, /** @type {boolean} */ working) => {
    S.working = working;
    const part = host.querySelector(`[data-part="${of}"]`), line = part?.querySelector("[role=status]:not(.mute)");
    if (line) line.replaceWith(lineOf(of));
    for (const b of host.querySelectorAll("button")) b.disabled = working;
  };
  const lineOf = (/** @type {string} */ of) => { const s = saidOf(of); return S.working ? h("p", { role: "status" }, t("wait")) : statusLine(s.note, s.bad); };
  /**
   * One call: the fields stay as they are after a refusal, the panel is drawn again after a yes.
   * @param {string} of @param {string} path @param {object} body @param {(got: any) => void} then @param {string} no
   */
  const act = async (of, path, body, then, no) => {
    if (S.working) return;
    say(of);
    hold(of, true);
    try {
      const got = await askServer(ask, `${base}/${path}`, body);
      S.working = false;
      then(got);
      draw(of);
    } catch (e) {
      if (!(e instanceof PanelError)) throw e;
      // A way may have its own sentence for a refusal (« no.address.discord »), before the one all ways share.
      say(of, t([`${no}${e.code}.${of}`, `${no}${e.code}`].find((k) => k in words) ?? "no.server"), true);
      hold(of, false);
      // A trial that fails may be the last: the server forgets a way that will never answer again (a webhook deleted,
      // a robot blocked). The card then says so, and stops showing it as on.
      if (path === "test") void askServer(ask, base).then((r) => {
        const on = (/** @type {Way[]} */ ways) => !!ways.find((w) => w.kind === of)?.on;
        if (S.working || !on(S.ways) || on(r.ways)) return;
        S.ways = r.ways;
        say(of, t("gone"), true);
        draw(of);
      }).catch(() => undefined);
    }
  };
  const btn = (/** @type {string} */ label, /** @type {() => void} */ click, main = false) => h("button", { type: "button", class: main ? "btn primary" : null, disabled: S.working, on: { click } }, label);
  const form = (/** @type {any} */ kids, /** @type {(fields: any) => void} */ send) => h("form", { on: { submit: (/** @type {any} */ e) => { e.preventDefault(); send(e.target.elements); } } }, kids);
  const submit = (/** @type {string} */ label) => h("button", { type: "submit", class: "btn primary", disabled: S.working }, label);

  // ---- One person's ways.
  const verb = (/** @type {string} */ kind, /** @type {string} */ v, body = {}, done = "") => () => act(kind, v, { kind, ...body }, (got) => {
    S.ways = got.ways;
    if (v === "start" || v === "stop") S.at[kind] = 1;
    say(kind, done && t(done));
  }, "no.");
  /** @param {Way} w */
  function guide(w) {
    const n = S.at[w.kind] ?? 1, s = saidOf(w.kind), go = (/** @type {number} */ to) => () => { S.at[w.kind] = to; say(""); draw(w.kind); };
    const cancel = btn(t("cancel"), verb(w.kind, "stop")), next = btn(t("next"), go(n + 1), true), back = btn(t("back"), go(n - 1));
    if (TYPED.includes(w.kind)) return stepOf({ n: 2, of: 2, title: t("mail.2"), t: texts, ...s, keys: cancel, body: form([h("p", {}, t(`${w.kind}.2.text`, { address: w.address })), h("p", {}, h("label", {}, t("mail.2.field"), " ", h("input", { name: "code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "8", size: "8", required: true })), " ", submit(t("mail.2.done")))],
      (f) => void verb(w.kind, "confirm", { code: f.code.value }, "done")()) });
    if (w.kind === "telegram") return n === 1
      ? stepOf({ n, of: 2, title: t("telegram.1"), t: texts, ...s, keys: [next, cancel], body: [h("p", {}, t("telegram.1.text")), h("p", {}, w.link ? outside(w.link, t("telegram.1.open")) : t("no.no-answer"))] })
      : stepOf({ n, of: 2, title: t("telegram.2"), t: texts, ...s, keys: [back, btn(t("telegram.2.done"), verb("telegram", "confirm", {}, "doneTrial"), true), cancel], body: h("p", {}, t("telegram.2.text")) });
    if (n === 1) return stepOf({ n, of: 3, title: t("ntfy.1"), t: texts, ...s, keys: [next, cancel], body: [h("p", {}, t("ntfy.1.text")), h("p", {}, spaced(STORES.map(([name = "", href = ""]) => outside(href, name))))] });
    if (n === 2) return stepOf({ n, of: 3, title: t("ntfy.2"), t: texts, ...s, keys: [back, next, cancel], body: [h("p", {}, t("ntfy.2.text")), copyable(w.link.startsWith("https://ntfy.sh/") ? w.address : w.link, texts), h("p", { class: "mute" }, t("ntfy.2.secret"))] });
    return stepOf({ n, of: 3, title: t("ntfy.3"), t: texts, ...s, keys: [back, btn(t("ntfy.3.send"), verb("ntfy", "confirm", {}, "doneTrial"), true), cancel], body: h("p", {}, t("ntfy.3.text")) });
  }
  /** @param {Way} w */
  function wayPart(w) {
    const s = saidOf(w.kind);
    if (w.on) return [w.address ? h("p", {}, h("code", {}, w.address)) : null, h("p", {}, spaced([btn(t("again"), verb(w.kind, "test", {}, "tested")), btn(t("stop"), verb(w.kind, "stop", {}, "stopped"))])), statusLine(s.note, s.bad)];
    if (w.waiting) return guide(w);
    if (w.kind === "mail") return stepOf({ n: 1, of: 2, title: t("mail.1"), t: texts, ...s, body: form(h("p", {}, h("label", {}, t("mail.1.field"), " ", h("input", { name: "address", type: "email", autocomplete: "email", required: true })), " ", submit(t("mail.1.send"))), (f) => void verb("mail", "start", { address: f.address.value })()) });
    // A webhook's address is a key: typed in a field that hides it, sent once, never shown again.
    if (TYPED.includes(w.kind)) return stepOf({ n: 1, of: 2, title: t(`${w.kind}.1`), t: texts, ...s, body: form([h("p", {}, t(`${w.kind}.1.text`)), secretField("address", t(`${w.kind}.1.field`), texts, { required: true }), h("p", { class: "mute" }, t("hook.secret")), h("p", {}, submit(t("mail.1.send")))], (f) => void verb(w.kind, "start", { address: f.address.value })()) });
    return [h("p", {}, btn(t("start"), verb(w.kind, "start"), true)), statusLine(s.note, s.bad)];
  }

  // ---- The owner's setting, on the app's PC.
  const set = (/** @type {string} */ path, body = {}, /** @type {(got: any) => void} */ then = () => undefined) => act("setup", `setup/${path}`, body, (got) => {
    S.setup = { telegram: got.telegram, mail: got.mail };
    then(got);
    // A way that has just appeared, or gone, shows above at once.
    void askServer(ask, base).then((r) => { S.ways = r.ways; if (!S.working) draw(); }).catch(() => undefined);
  }, "set.no.");
  const quit = () => { S.doing = ""; say(""); draw("setup"); };
  const to = (/** @type {number} */ n) => () => { S.n = n; say(""); draw("setup"); };
  function telegramSetup() {
    const s = saidOf("setup"), of = 3;
    if (S.n === 1) return stepOf({ n: 1, of, title: t("tg.1"), t: texts, ...s, keys: [btn(t("next"), to(2), true), btn(t("cancel"), quit)], body: [h("p", {}, outside("https://t.me/BotFather", t("tg.1.open"))), h("p", {}, t("tg.1.text")), copyable("/newbot", texts), h("p", {}, t("tg.1.names"))] });
    if (S.n === 2) return stepOf({ n: 2, of, title: t("tg.2"), t: texts, ...s, keys: [btn(t("back"), to(1)), btn(t("cancel"), quit)], body: form([h("p", {}, t("tg.2.text")), secretField("token", t("tg.2.field"), texts, { required: true }), h("p", { class: "mute" }, t("set.secret")), h("p", {}, submit(t("tg.2.check")))],
      (f) => void set("telegram", { token: f.token.value }, (got) => { S.robot = got; S.n = 3; })) });
    return stepOf({ n: 3, of, title: t("tg.3", { bot: S.robot.bot }), t: texts, ...s, keys: [btn(t("tg.3.send"), () => void set("telegram/test", { code: S.robot.code }, () => say("setup", t("tg.3.ok"))), true), btn(t("finish"), quit)],
      body: [h("p", {}, t("tg.3.text")), h("p", {}, outside(S.robot.link, `@${S.robot.bot}`))] });
  }
  function mailSetup() {
    const s = saidOf("setup"), box = S.box;
    if (S.n === 1) return stepOf({ n: 1, of: 2, title: t("box.1"), t: texts, ...s, keys: [btn(t("next"), to(2), true), btn(t("cancel"), quit)], body: [h("p", {}, t("box.1.text")), h("fieldset", {}, h("legend", {}, t("box.1")), BOXES.map((b) => h("p", {}, h("label", {}, h("input", { type: "radio", name: "box", value: b.id, checked: b === box, on: { change: () => { S.box = b; } } }), " ", b.name || t("box.other")))))] });
    const help = box.id === "gmail" ? [h("p", {}, t("box.2.gmail")), h("p", {}, spaced([outside(TWO_STEPS_LINK, t("box.2.two")), outside(GMAIL_ACCESS_LINK, t("box.2.pass"))]))] : `box.2.${box.id}` in words ? h("p", {}, t(`box.2.${box.id}`)) : null;
    return stepOf({ n: 2, of: 2, title: t("box.2"), t: texts, ...s, keys: [btn(t("back"), to(1)), btn(t("cancel"), quit)], body: [help, form([
      h("p", {}, h("label", {}, t("box.2.address"), " ", h("input", { name: "user", type: "email", autocomplete: "off", required: true, value: S.user }))),
      box.host ? null : h("p", {}, h("label", {}, t("box.2.host"), " ", h("input", { name: "host", required: true, autocapitalize: "off", spellcheck: "false", placeholder: "smtp.exemple.fr" }))),
      secretField("password", t("box.2.password"), texts, { required: true }), h("p", { class: "mute" }, t("box.2.trial"), " ", t("set.secret")), h("p", {}, submit(t("box.2.try")))],
    (f) => { S.user = f.user.value; void set("mail", { user: S.user, host: box.host || f.host.value, password: f.password.value }, () => { S.doing = ""; say("setup", t("set.sent")); }); })] });
  }
  function setupPart() {
    if (S.doing === "telegram") return telegramSetup();
    if (S.doing === "mail") return mailSetup();
    const s = saidOf("setup"), begin = (/** @type {string} */ kind) => () => { S.doing = kind; S.n = 1; say(""); draw("setup"); };
    const line = (/** @type {"telegram" | "mail"} */ kind) => {
      const on = S.setup[kind].on, trial = kind === "telegram" ? () => void set("telegram/again", {}, (got) => { S.robot = got; S.doing = "telegram"; S.n = 3; }) : () => void set("mail/test", {}, () => say("setup", t("set.sent")));
      const off = () => void set(`${kind}/off`, {}, () => { S.asking = ""; say("setup", t("set.off")); });
      return h("li", {}, h("strong", {}, t(kind)), " ", on ? h("span", { class: "tag" }, t("on")) : null, " ", h("span", { class: "mute" }, (on && S.setup[kind].address) || t(`set.${kind}.what`)),
        S.asking === kind ? h("p", {}, t("set.off.ask"), " ", spaced([btn(t("set.off.yes"), off), btn(t("cancel"), () => { S.asking = ""; draw("setup"); })]))
          : h("p", {}, spaced(on ? [btn(t("again"), trial), btn(t("set.change"), begin(kind)), btn(t("stop"), () => { S.asking = kind; draw("setup"); })] : btn(t("set.begin"), begin(kind)))));
    };
    return [h("p", { class: "mute" }, t("set.intro")), h("ul", {}, line("telegram"), line("mail")), statusLine(s.note, s.bad)];
  }

  function draw(focus = "") {
    host.hidden = !S.ways.length && !S.setup;
    const fold = (/** @type {string} */ of, /** @type {any} */ head, /** @type {any} */ inside) => h("details", { class: "card", "data-part": of, open: S.open.has(of), on: { toggle: (/** @type {any} */ e) => { if (e.target.isConnected) S.open[e.target.open ? "add" : "delete"](of); } } }, h("summary", {}, h("span", {}, head)), inside);
    host.replaceChildren(h("h3", {}, t("title")), h("p", { class: "mute" }, t("promise")),
      h("div", { class: "ui-page" }, S.ways.map((w) => fold(w.kind, [t(w.kind), w.on ? [" ", h("span", { class: "tag" }, t("on"))] : null], [h("p", { class: "mute" }, t(`${w.kind}.what`)), wayPart(w)])),
        S.setup ? fold("setup", t("set.title"), setupPart()) : null));
    if (focus) /** @type {HTMLElement | null} */ (host.querySelector(`[data-part="${focus}"] h4`) ?? host.querySelector(`[data-part="${focus}"] button`))?.focus({ preventScroll: true });
  }
  draw();
  return { el: host, destroy: () => host.replaceChildren() };
}
