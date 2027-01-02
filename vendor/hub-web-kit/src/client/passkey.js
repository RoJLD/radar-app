// The page's side of the kit's sign-in (@hub/web-kit/accounts), served under /kit/passkey.js: the server's options into
// navigator.credentials, and the passkey back to the server. The helper Radar wrote and Theatre and Script
// copied (ADR-2026-12-25-kit-access-piece).
//
//   import { createSignIn, passkeysAvailable } from "/kit/passkey.js";
//   const signIn = createSignIn();
//   await signIn.register({ displayName: "Alice", invite, deviceLabel: deviceLabel() });
//   await signIn.signIn();

/** @param {string} s */
export const b64urlToBuf = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer;
/** @param {ArrayBuffer} buf */
export const bufToB64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** @param {{ id: string }[] | undefined} list */
const descriptors = (list) => (list ?? []).map((d) => ({ ...d, id: b64urlToBuf(d.id) }));

/** The server's options for a new passkey, as navigator.credentials.create takes them. @param {any} json */
export const creationOptions = (json) => ({
  ...json,
  challenge: b64urlToBuf(json.challenge),
  user: { ...json.user, id: b64urlToBuf(json.user.id) },
  excludeCredentials: descriptors(json.excludeCredentials),
});

/** The server's options for a sign-in, as navigator.credentials.get takes them. @param {any} json */
export const requestOptions = (json) => ({ ...json, challenge: b64urlToBuf(json.challenge), allowCredentials: descriptors(json.allowCredentials) });

/** @param {any} cred @param {Record<string, unknown>} response */
const credentialJSON = (cred, response) => ({
  id: cred.id,
  rawId: bufToB64url(cred.rawId),
  type: cred.type,
  authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
  clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
  response: { clientDataJSON: bufToB64url(cred.response.clientDataJSON), ...response },
});

/** A new passkey, for the server. @param {any} cred */
export const registrationJSON = (cred) =>
  credentialJSON(cred, { attestationObject: bufToB64url(cred.response.attestationObject), transports: cred.response.getTransports?.() ?? [] });

/** A sign-in's answer, for the server. @param {any} cred */
export const authenticationJSON = (cred) =>
  credentialJSON(cred, {
    authenticatorData: bufToB64url(cred.response.authenticatorData),
    signature: bufToB64url(cred.response.signature),
    userHandle: cred.response.userHandle ? bufToB64url(cred.response.userHandle) : undefined,
  });

/** Whether this browser can use a passkey here: it needs https, or localhost. */
export const passkeysAvailable = () => globalThis.isSecureContext === true && "PublicKeyCredential" in globalThis;

/** What the page says when the device or the network refuses, in French; an app gives its own words, or another language. */
export const PASSKEY_TEXTS = {
  NotAllowedError: "Rien n'a été validé : la demande a été fermée, a pris trop de temps, ou cet appareil n'a pas de clé d'accès pour ce site. Recommencez.",
  InvalidStateError: "Cet appareil a déjà une clé d'accès pour ce compte.",
  NotSupportedError: "Cet appareil ne sait pas créer cette clé d'accès. Activez son verrouillage (code, empreinte ou visage), puis recommencez.",
  SecurityError: "Cette adresse ne permet pas d'utiliser une clé d'accès.",
  OperationError: "Une demande de clé d'accès est déjà ouverte : terminez-la d'abord.",
  other: "L'appareil n'a pas pu utiliser la clé d'accès. Recommencez.",
  offline: "Le serveur ne répond pas. Vérifiez votre connexion, puis recommencez.",
  tooMany: "Trop d'essais à la suite. Attendez une minute, puis recommencez.",
  inApp: "Cette page est ouverte à l'intérieur d'une autre app, où les clés d'accès ne marchent pas toujours. Ouvrez-la dans votre navigateur.",
  unavailable: "Ce navigateur ne peut pas utiliser de clé d'accès ici : ouvrez la page en https, dans un navigateur récent.",
};

/** The same, for an app that says « tu »: `createSignIn({ texts: PASSKEY_TEXTS_TU })`, `passkeyAdvice(PASSKEY_TEXTS_TU)`. */
export const PASSKEY_TEXTS_TU = {
  ...PASSKEY_TEXTS,
  NotAllowedError: "Rien n'a été validé : la demande a été fermée, a pris trop de temps, ou cet appareil n'a pas de clé d'accès pour ce site. Recommence.",
  NotSupportedError: "Cet appareil ne sait pas créer cette clé d'accès. Active son verrouillage (code, empreinte ou visage), puis recommence.",
  OperationError: "Une demande de clé d'accès est déjà ouverte : termine-la d'abord.",
  other: "L'appareil n'a pas pu utiliser la clé d'accès. Recommence.",
  offline: "Le serveur ne répond pas. Vérifie ta connexion, puis recommence.",
  tooMany: "Trop d'essais à la suite. Attends une minute, puis recommence.",
  inApp: "Cette page est ouverte à l'intérieur d'une autre app, où les clés d'accès ne marchent pas toujours. Ouvre-la dans ton navigateur.",
  unavailable: "Ce navigateur ne peut pas utiliser de clé d'accès ici : ouvre la page en https, dans un navigateur récent.",
};

/** Either of them, for a page that says « passkey »: `saysPasskey(PASSKEY_TEXTS_TU)`. @param {typeof PASSKEY_TEXTS} texts */
export const saysPasskey = (texts) =>
  /** @type {typeof PASSKEY_TEXTS} */ (Object.fromEntries(Object.entries(texts).map(([k, said]) => [k, said.replaceAll("clés d'accès", "passkeys").replaceAll("clé d'accès", "passkey")])));

/**
 * Whether the page is open inside another app (a link tapped in Instagram, Facebook...): its browser often has no
 * passkeys. Read from the browser's name, so a hint for the page to show, never a reason to refuse.
 */
export function inAppBrowser(ua = navigator.userAgent, installed = /** @type {any} */ (navigator).standalone === true) {
  if (/FBAN|FBAV|FB_IAB|Instagram|BytedanceWebview|musical_ly|TikTok|Snapchat|LinkedInApp|; wv\)/.test(ua)) return true;
  // An iPhone's real browsers all end in « Safari/ »; a page installed on the home screen does not, and has passkeys.
  return /iPhone|iPad/.test(ua) && !/Safari\//.test(ua) && !installed;
}

/** What to tell a person before they try, or null when nothing stands in the way. */
export function passkeyAdvice(texts = PASSKEY_TEXTS) {
  if (inAppBrowser()) return texts.inApp;
  return passkeysAvailable() ? null : texts.unavailable;
}

/**
 * The sign-in's calls. Each throws an Error whose message can be shown as it is: the server's own, or PASSKEY_TEXTS'.
 * When the browser refuses, its `name` is the DOMException's (NotAllowedError: a person who closes the window) and its
 * `cause` the exception.
 * @param {{ fetch?: typeof fetch, credentials?: any, failed?: (status: number) => string, texts?: Partial<typeof PASSKEY_TEXTS>, signal?: (key: { rpId: string, credentialId: string }) => unknown }} [options]
 */
export function createSignIn(options = {}) {
  const call = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const failed = options.failed ?? ((status) => `Le serveur a répondu ${status}.`);
  const credentials = () => options.credentials ?? navigator.credentials;
  const say = { ...PASSKEY_TEXTS, ...options.texts };
  const signal = options.signal ?? ((key) => /** @type {any} */ (globalThis).PublicKeyCredential?.signalUnknownCredential?.(key));

  /** @param {string} name @param {string} message @param {unknown} [cause] */
  const refusal = (name, message, cause) => Object.assign(new Error(message, { cause }), { name });
  /** @param {string} path @param {RequestInit} [init] */
  const ask = async (path, init) => {
    /** @type {Response} */
    let res;
    try {
      res = await call(`/auth/${path}`, init);
    } catch (e) {
      throw refusal("NetworkError", say.offline, e);
    }
    if (res.status === 429) throw refusal("TooManyRequests", say.tooMany);
    return res;
  };
  /** @param {() => Promise<any>} work */
  const device = async (work) => {
    try {
      return await work();
    } catch (e) {
      const name = /** @type {any} */ (e)?.name ?? "Error";
      throw refusal(name, Object.hasOwn(PASSKEY_TEXTS, name) ? /** @type {any} */ (say)[name] : say.other, e);
    }
  };
  /** @param {string} path @param {unknown} [body] */
  const post = async (path, body = {}) => {
    const res = await ask(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || failed(res.status)), { status: res.status, ...(json.code ? { code: json.code } : {}) });
    return json;
  };
  /** Asks the signed-in person for their passkey again. */
  const recheck = async () => {
    const publicKey = requestOptions(await post("recheck/options"));
    const cred = await device(() => credentials().get({ publicKey }));
    return post("recheck/verify", { response: authenticationJSON(cred) });
  };
  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
  const sure = async (work) => {
    try {
      return await work();
    } catch (e) {
      if (/** @type {any} */ (e)?.code !== "recheck") throw e;
    }
    await recheck();
    return work();
  };

  /** @param {string} path */
  const get = async (path) => {
    const res = await ask(path);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || failed(res.status)), { status: res.status });
    return json;
  };

  return {
    /**
     * A new account named `displayName` (with the host's code if it asks one) or, signed in, one more passkey for it.
     * With `recovery`, a new account's answer holds the code to note (`{ user, recovery }`): showRecoveryCode() of ./account.js.
     * @param {{ displayName?: string, invite?: string, deviceLabel?: string }} [who]
     */
    async register({ displayName, invite, deviceLabel: label } = {}) {
      const publicKey = creationOptions(await sure(() => post("register/options", { displayName, invite })));
      const cred = await device(() => credentials().create({ publicKey }));
      try {
        return await post("register/verify", { response: registrationJSON(cred), deviceLabel: label });
      } catch (e) {
        // The device kept a passkey this server just refused (400): it is told to stop offering it. Only here, where the
        // key was made a moment ago: at a sign-in, an unknown key may be another app's of the same host name.
        if (/** @type {any} */ (e).status === 400) await Promise.resolve().then(() => signal({ rpId: publicKey.rp.id, credentialId: cred.id })).catch(() => undefined);
        throw e;
      }
    },
    async signIn() {
      const publicKey = requestOptions(await post("login/options"));
      const cred = await device(() => credentials().get({ publicKey }));
      return post("login/verify", { response: authenticationJSON(cred) });
    },
    /**
     * Takes a lost device's passkey off the account, by its id in `me()`, and signs the account out everywhere else.
     * @param {string} id
     */
    async removePasskey(id) {
      return sure(() => post("passkeys/remove", { id }));
    },
    /**
     * Does a serious act, asking for the passkey first when the server wants it (an error whose `code` is « recheck »):
     * `signIn.sure(() => opening.invite("Bo"))`. @template T @param {() => Promise<T>} work @returns {Promise<T>}
     */
    sure,
    async signOut() {
      const res = await ask("logout", { method: "POST" });
      if (!res.ok) throw new Error(failed(res.status));
    },
    /** Ends the account's sessions on every other device: `{ ended }`, how many. */
    async signOutElsewhere() {
      return post("logout/others");
    },
    /**
     * Every passkey lost: the code noted makes another one on this device and signs in. Answers the new code to note, and until when
     * the account is held: `{ user, recovery, until }`. @param {string} code @param {{ deviceLabel?: string }} [who]
     */
    async recover(code, { deviceLabel: label } = {}) {
      const publicKey = creationOptions(await post("recover/options", { code }));
      const cred = await device(() => credentials().create({ publicKey }));
      try {
        return await post("recover/verify", { code, response: registrationJSON(cred), deviceLabel: label });
      } catch (e) {
        await Promise.resolve().then(() => signal({ rpId: publicKey.rp.id, credentialId: cred.id })).catch(() => undefined);
        throw e;
      }
    },
    /** A new recovery code in place of the former: `{ code }`, given here alone. */
    async drawRecovery() {
      return sure(() => post("recovery"));
    },
    /** « This was not me »: puts out whoever came in by the code. Answers another one to note: `{ recovery }`. */
    async undoRecovery() {
      return sure(() => post("recover/undo"));
    },
    /** The account's open sessions: `[{ id, device, createdAt, expiresAt, current }]`, the newest first. */
    async sessions() {
      return (await get("sessions")).sessions;
    },
    /** What is kept of somebody and how long, in days: `{ sessionDays, idleDays, traceDays, copyDays, more }`, signed in or not. */
    async kept() {
      return get("kept");
    },
    /** What happened on the account lately, the newest first: `[{ at, kind, device }]`; none when the app keeps no trace. */
    async events() {
      return (await get("events")).events;
    },
    /** Ends one of them, by its id in `sessions()`. @param {string} id */
    async closeSession(id) {
      return post("sessions/close", { id });
    },
    /** How one comes in, signed in or not: `{ mode, invite }`, `invite` when a new account needs a code. */
    async mode() {
      return get("mode");
    },
    /** Whether the person may invite, and the invitations under way: `{ may, invitations?: [{ id, label, createdAt, expiresAt }] }`. */
    async invitations() {
      return get("invitations");
    },
    /** An invitation for one person, once, for seven days: `{ code, invitation }`. The code is given here alone. @param {string} name */
    async drawInvitation(name) {
      return sure(() => post("invitations", { name }));
    },
    /** Ends one that was not used yet. @param {string} id */
    async withdrawInvitation(id) {
      return post("invitations/withdraw", { id });
    },
    /** Who is signed in, or null. */
    async me() {
      const res = await ask("me");
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(failed(res.status));
      return res.json();
    },
  };
}

/** A short name for the device a passkey is made on. An iPad says it is a Mac: only its touch screen tells them apart. */
export function deviceLabel(ua = navigator.userAgent, words = { pc: "PC Windows", other: "Appareil" }, touch = navigator.maxTouchPoints ?? 0) {
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return "iPhone / iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return words.pc;
  if (/Linux/.test(ua)) return "Linux";
  return words.other;
}
