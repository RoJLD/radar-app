// What the user's other apps propose to publish (« Publier »), and the switches that say which apps may (Digest tab,
// with the other settings). Nothing is published from here: « Relire et publier » opens the form, already filled.
import { esc } from './logic.js';

/** « App Focus · 28 décembre 2026 ». */
export const proposalLine = (p) => `${p.appName} · ${new Date(p.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`;

/** What the Publier tab says above the list: nothing where Radar runs without the hub. */
export function proposalsHtml(read) {
  if (!read?.available) return '';
  const on = read.apps.filter((a) => a.allowed);
  const choose = '<button class="btn" id="pr-choose">Choisir mes apps</button>';
  const cards = read.proposals
    .map(
      (p) =>
        `<div class="card action"><span class="dot" style="background:var(--green)"></span><div><b>${esc(p.title)}</b>${p.body ? `<p class="said">${esc(p.body)}</p>` : ''}<small>${esc(proposalLine(p))}</small></div><div class="row"><button class="btn primary" data-pr-use="${esc(p.ref)}" aria-label="Relire et publier ${esc(p.title)}">Relire et publier</button><button class="btn" data-pr-drop="${esc(p.ref)}" aria-label="Écarter ${esc(p.title)}">Écarter</button></div></div>`,
    )
    .join('');
  const empty = !on.length
    ? 'Aucune app ne peut te faire de proposition pour l’instant.'
    : read.problem
      ? 'Le journal de tes apps ne répond pas sur ce PC. Les propositions reviendront avec lui.'
      : 'Rien à proposer pour l’instant.';
  return `<h3 class="group">Proposé par tes apps</h3>${cards || `<div class="empty">${empty}</div>`}<div class="row">${choose}</div>`;
}

export const appsHtml = (read) =>
  read.apps
    .map((a) => `<label class="switch"><span><b>${esc(a.name)}</b></span><input type="checkbox" data-pr-app="${esc(a.id)}"${a.allowed ? ' checked' : ''}></label>`)
    .join('');

export function setupProposals({ api, toast, failed, publish, goToSettings }) {
  const list = document.getElementById('cr-proposals');
  const settings = document.getElementById('pr-settings');
  let read = null;

  function draw() {
    list.innerHTML = proposalsHtml(read);
    settings.hidden = !read?.available;
    document.getElementById('pr-apps').innerHTML = read?.available ? appsHtml(read) : '';
  }
  async function refresh() {
    try {
      read = await api.proposals();
    } catch {
      read = null; // offline, or an older server
    }
    draw();
  }

  async function dismiss(ref, dismissed) {
    try {
      await api.dismissProposal(ref, dismissed);
      await refresh();
      toast(dismissed ? 'Ne sera plus proposé' : 'De nouveau proposé', dismissed ? () => dismiss(ref, false) : undefined);
    } catch (e) {
      failed(e);
    }
  }

  list.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.id === 'pr-choose') {
      goToSettings();
      settings.scrollIntoView({ block: 'start' });
    }
    if (b?.dataset.prUse) publish(read.proposals.find((p) => p.ref === b.dataset.prUse));
    if (b?.dataset.prDrop) void dismiss(b.dataset.prDrop, true);
  });
  settings.addEventListener('change', async (e) => {
    const { prApp } = e.target.dataset;
    if (!prApp) return;
    const allowed = e.target.checked;
    const name = read.apps.find((a) => a.id === prApp)?.name ?? prApp;
    try {
      await api.allowApp(prApp, allowed);
      toast(allowed ? `${name} peut te faire des propositions` : `${name} ne propose plus rien`);
    } catch (err) {
      failed(err);
    }
    await refresh();
    settings.querySelector(`[data-pr-app="${prApp}"]`)?.focus();
  });

  return { refresh };
}
