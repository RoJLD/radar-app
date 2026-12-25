// The page's side of the opening setting (@hub/web-kit/opening), served under /kit/opening.js (hub-apps
// ADR-2026-12-25-kit-opening-setting).
//
//   import { createOpeningClient } from "/kit/opening.js";
//   const opening = createOpeningClient();
//   await opening.enter();                       // at load: signs in with the key of an invitation's link, if there is one
//   const { level, owner, people } = await opening.state();
//   const { link } = await opening.set("private", { origin: "https://pc.example.ts.net", name: "Alice" });
//   const { link } = await opening.invite("Bo");   // to send to Bo, good for seven days and one use

/** @param {{ fetch?: typeof fetch, location?: { hash: string, pathname: string, search: string }, replace?: (url: string) => void, failed?: (status: number) => string }} [options] */
export function createOpeningClient(options = {}) {
  const call = options.fetch ?? ((/** @type {any} */ url, /** @type {any} */ init) => fetch(url, init));
  const replace = options.replace ?? ((url) => globalThis.history.replaceState(globalThis.history.state, "", url));
  const failed = options.failed ?? ((status) => `Le serveur a répondu ${status}.`);

  /** @param {string} path @param {unknown} [body] */
  const ask = async (path, body) => {
    const res = await call(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || failed(res.status)), { status: res.status, code: json.code });
    return json;
  };

  return {
    /**
     * Uses the key of the address (`#key=`) and takes it off the address first, so that it stays in no history. Answers
     * null when there is none, else `{ user, passkeys }`: with no passkey yet, the page offers `register()` at once.
     */
    async enter() {
      const at = options.location ?? globalThis.location;
      const key = /^#key=([A-Za-z0-9_-]+)$/.exec(at.hash)?.[1];
      if (!key) return null;
      replace(at.pathname + at.search);
      return ask("/auth/key", { key });
    },
    /** @returns {Promise<{ level: "me" | "private" | "internet", origin: string | null, owner: boolean, people?: { id: string, name: string, owner: boolean, ready: boolean }[] }>} */
    state: () => ask("/api/opening"),
    /**
     * Opens or closes the app. Opened from this computer, it answers `link`: the owner's own way in at the new address.
     * @param {"me" | "private" | "internet"} level @param {{ origin?: string, name?: string }} [more]
     */
    set: (level, more = {}) => ask("/api/opening", { level, ...more }),
    /** @param {string} name */
    invite: (name) => ask("/api/opening/people", { name }),
    /** A new link for someone already here (a lost phone, an ended invitation). @param {string} id */
    inviteAgain: (id) => ask("/api/opening/people", { id }),
    /** @param {string} id */
    remove: (id) => ask("/api/opening/people/remove", { id }),
  };
}
