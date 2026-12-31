// The way back to Hub d'apps, for the page of another hub (ADR-2026-12-20-hubs-way-back): a browser module,
// served under /kit/hubs.js. Hub d'apps' page has a random port and a token per start, so no link can lead to it: this
// asks the app's own server (@hub/web-kit/hub/switch) to have hub.ps1 open it, or bring its open window forward.

/**
 * Opens Hub d'apps at its home or, when its window is already open, as it is; at a place when one is given: one of its
 * routes (`accueil`, `catalogue`, `atlas`, `reglages`, `labo`, `dev`, `app/<id>`, `machine/<name>`).
 * @param {string} [place]
 * @returns {Promise<string>} "" once it is open, else why it is not (what the menu says: `hubui.hubs(b, { open: openHub })`)
 */
export async function openHub(place) {
  try {
    const r = await fetch("/api/hub/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(place ? { place } : {}) });
    const d = await r.json();
    return d.ok ? "" : `Hub d'apps ne s'est pas ouvert : ${d.why || r.status}`;
  } catch {
    return "Hub d'apps ne s'est pas ouvert : ce serveur ne répond pas.";
  }
}

/**
 * The hub's name, in its bar, opens the menu of hubs (ui/hubs.js). Nothing is loaded or asked before the first click; a
 * click later than that is the menu's own. A load that fails is said on the button, and the next click tries again.
 * @param {HTMLElement | null} button
 * @param {{ current: string }} options `current`: this hub's id in the list
 */
export function hubMenu(button, { current }) {
  if (!button) return;
  const name = button.getAttribute("aria-label") ?? "";
  const first = async () => {
    if (button.hasAttribute("aria-busy")) return;
    button.setAttribute("aria-busy", "true");
    try {
      const ui = /** @type {any} */ (globalThis);
      if (!ui.hubui?.hubs) await script("/ui/hubs.js");
      ui.hubui.hubs(button, { src: "/api/hub/hubs", current, open: openHub }).showPopover();
      button.removeEventListener("click", first);
      button.setAttribute("aria-label", name);
    } catch {
      button.setAttribute("aria-label", `${name} : le menu ne s'est pas chargé, clique encore`);
    }
    button.removeAttribute("aria-busy");
  };
  button.addEventListener("click", first);
}

const script = (/** @type {string} */ src) =>
  new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => { s.remove(); no(new Error(src)); };
    document.head.append(s);
  });
