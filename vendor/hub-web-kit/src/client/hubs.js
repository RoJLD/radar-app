// The way back to Hub d'apps, for the page of another hub (hub-apps ADR-2026-12-20-hubs-way-back): a browser module,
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
