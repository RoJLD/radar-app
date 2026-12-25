// The page's side of a common account (@hub/web-kit/accounts/common), served under /kit/common-account.js: offered beside
// the app's own passkey, never instead of it (hub-apps ADR-2026-12-25-kit-common-account).
//
//   import { createCommonAccount } from "/kit/common-account.js";
//   const common = createCommonAccount();
//   const back = common.outcome();               // at load: what the round trip gave, or null
//   const { available, name, joined, ownKey } = await common.state();
//   await common.start("join");                  // leaves the page; "sign-in" and "sign-up" too
//   await common.leave();

/** What the page says when the person comes back, in French; an app gives its own words, or another language. */
export const COMMON_OUTCOME_TEXTS = {
  "signed-in": "Vous êtes connecté.",
  "signed-up": "Votre compte est créé.",
  joined: "Votre compte commun ouvre maintenant cette app.",
  unknown: "Ce compte commun n'est relié à aucun compte ici. Si vous avez déjà un compte dans cette app, connectez-vous avec votre clé d'accès, puis reliez-le.",
  taken: "Ce compte commun ou ce compte est déjà relié à un autre. Rien n'a été changé.",
  cancelled: "Rien n'a été changé : vous avez refusé la demande.",
  ended: "Cette demande a expiré : recommencez.",
  failed: "Le compte commun n'a pas pu être vérifié. Votre clé d'accès marche toujours.",
};

/**
 * @param {{ fetch?: typeof fetch, texts?: Partial<typeof COMMON_OUTCOME_TEXTS>, go?: (url: string) => void, location?: { href: string }, replace?: (url: string) => void, failed?: (status: number) => string }} [options]
 */
export function createCommonAccount(options = {}) {
  const call = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const go = options.go ?? ((url) => globalThis.location.assign(url));
  const replace = options.replace ?? ((url) => globalThis.history.replaceState(globalThis.history.state, "", url));
  const say = { ...COMMON_OUTCOME_TEXTS, ...options.texts };
  const failed = options.failed ?? ((status) => `Le serveur a répondu ${status}.`);

  /** @param {string} path @param {unknown} [body] */
  const ask = async (path, body) => {
    const init = body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    const res = await call(`/auth/common${path}`, init);
    const json = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || failed(res.status)), { status: res.status });
    return json;
  };

  return {
    /** @returns {Promise<{ available: boolean, name?: string, joined: boolean, ownKey: boolean }>} */
    state: () => ask(""),
    /**
     * Sends the person to the provider: the page is left.
     * @param {"sign-in" | "sign-up" | "join"} purpose @param {{ displayName?: string, invite?: string }} [who]
     */
    async start(purpose, who = {}) {
      go((await ask("/start", { purpose, ...who })).url);
    },
    /** Takes the common account off this app's account. Refused while the person has no passkey here. */
    async leave() {
      await ask("/leave", {});
    },
    /** What the round trip gave, taken off the address so that a reload does not say it again; null when there was none. */
    outcome() {
      const url = new URL((options.location ?? globalThis.location).href);
      const code = url.searchParams.get("common");
      if (code === null || !Object.hasOwn(COMMON_OUTCOME_TEXTS, code)) return null;
      url.searchParams.delete("common");
      replace(url.pathname + url.search + url.hash);
      return { code, text: /** @type {Record<string, string>} */ (say)[code] };
    },
  };
}
