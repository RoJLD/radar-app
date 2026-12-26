// « Au démarrage et en arrière-plan »: whether Radar starts with Windows, and what it does by itself.
const $ = (id) => document.getElementById(id);

const TEXTS = {
  startup: ['Démarrer avec Windows', 'Caché, à l’ouverture de ta session et chaque matin à 7 h 30. Éteint, Radar démarre quand tu l’ouvres par son raccourci.'],
  sources: ['Relever mes sources tout seul', 'Éteint, rien de nouveau n’arrive dans le fil, sauf si tu le demandes.'],
  reports: ['Préparer mes rapports', 'Éteint, Radar n’envoie plus ni rapport, ni e-mail, ni notification.'],
  ai: ['Écrire les synthèses avec l’IA', 'Pour les suivis où tu l’as choisi. Éteint, leurs rapports arrivent sans synthèse.'],
};

/** The rows to show: {id, title, help, on}. A start that another Radar holds, or that this device cannot change, has none. */
export function serviceRows(services, startup) {
  const rows = [];
  if (startup === 'on' || startup === 'off' || startup === 'absent') rows.push(['startup', startup === 'on']);
  for (const id of ['sources', 'reports', 'ai']) if (services && typeof services[id] === 'boolean') rows.push([id, services[id]]);
  return rows.map(([id, on]) => ({ id, on, title: TEXTS[id][0], help: TEXTS[id][1] }));
}

/** @param {{ api: { services: () => Promise<any>, setService: (id: string, on: boolean) => Promise<any>, readSources: () => Promise<any>, startup: () => Promise<any>, setStartup: (on: boolean) => Promise<any> }, toast: (m: string) => void, failed: (e: unknown) => void }} deps */
export function setupServices({ api, toast, failed }) {
  let services = null;
  let startup = null;

  async function change(id, on, input) {
    input.disabled = true;
    try {
      if (id === 'startup') startup = (await api.setStartup(on)).state;
      else services = await api.setService(id, on);
      toast('Réglage enregistré');
    } catch (e) {
      failed(e);
    }
    draw();
    $(`svc-${id}`)?.focus();
  }

  function row({ id, on, title, help }) {
    const label = Object.assign(document.createElement('label'), { className: 'switch' });
    const words = document.createElement('span');
    words.append(
      Object.assign(document.createElement('b'), { textContent: title }),
      document.createElement('br'),
      Object.assign(document.createElement('span'), { className: 'tag', textContent: help }),
    );
    const input = Object.assign(document.createElement('input'), { type: 'checkbox', id: `svc-${id}`, checked: on });
    input.addEventListener('change', () => change(id, input.checked, input));
    label.append(words, input);
    return label;
  }

  function draw() {
    const rows = serviceRows(services, startup);
    $('services').hidden = !rows.length;
    const box = rows.map(row);
    if (services?.unsure) box.unshift(Object.assign(document.createElement('p'), { className: 'tag', textContent: 'Tes choix n’ont pas pu être relus. Par prudence, les rapports et l’IA sont éteints : rallume ce que tu veux garder.' }));
    if (services?.sources === false) {
      const now = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: 'Relever maintenant' });
      now.addEventListener('click', async () => {
        try {
          await api.readSources();
          toast('Relevé lancé : les nouveautés arrivent dans le fil');
        } catch (e) {
          failed(e);
        }
      });
      now.style.marginTop = '12px';
      box.splice(box.findIndex((x) => x.querySelector('#svc-sources')) + 1, 0, now);
    }
    $('services-box').replaceChildren(...box);
  }

  return {
    async refresh() {
      services = await api.services().catch(() => null); // offline, or an older server
      draw();
      // Windows takes a few seconds to answer: the rest is there first.
      startup = await api.startup().then((r) => r.state, () => null);
      draw();
    },
  };
}
