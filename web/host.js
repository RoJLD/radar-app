// « L’IA de Radar » and « Branchements »: what the owner plugs in from this computer (src/api/host-settings.ts). The
// server sends back whether a key or a password is there, never the thing itself.
const $ = (id) => document.getElementById(id);

const FIELDS = { youtube: [], mail: ['user', 'to', 'host', 'port'], inbox: ['user', 'folder', 'host', 'port'] };
const IDS = { mail: 'smtp', inbox: 'imap' };

/** Where a plug stands, in words. */
export function plugState(part, v) {
  if (!v.on) return 'Pas branché.';
  const what = part === 'mail' ? `${v.user} vers ${v.to || v.user}` : part === 'inbox' ? v.user : 'Clé enregistrée';
  return v.kept ? `${what}.` : `${what}, réglé en dehors de cette page.`;
}

/** The hub's switch: {checked, can, text}. */
export function hubState({ on, kept, seen }) {
  if (seen) return { checked: kept, can: true, text: kept ? 'Radar retrouve le hub à chaque démarrage, même ouvert par son raccourci ou après une mise à jour.' : 'Le lien marche maintenant, mais seulement parce que le hub a démarré Radar. Allumé, Radar le garde.' };
  if (kept) return { checked: true, can: true, text: on ? 'Radar utilise le lien gardé. Si le hub est absent, tout le reste marche.' : 'Le lien gardé reviendra au prochain démarrage.' };
  return { checked: false, can: false, text: on ? 'Lien éteint : il s’arrêtera au prochain démarrage.' : 'Radar marche seul. Pour le relier, ouvre-le une fois depuis le hub, puis reviens ici.' };
}

/** The kit's words, said to « tu » as the rest of Radar. */
export const AI_WORDS = {
  own: '{app} utilise l’IA réglée sur ce PC en dehors de cette page.',
  leaves: 'Ce que tu lui demandes part chez {name} ({to}).',
  keyKept: 'Déjà enregistrée : laisse vide pour la garder',
  'note.lmstudio': 'Gratuit, sans compte. Ouvre LM Studio, charge un modèle et démarre son serveur.',
  'note.mistral': 'Payant à l’usage, avec une clé. Avec une offre gratuite, vérifie si tes demandes peuvent servir à entraîner les modèles.',
  'note.gemini': 'Payant à l’usage, avec une clé. Avec une offre gratuite, vérifie si tes demandes peuvent servir à améliorer les produits.',
  'no.key': 'Cette clé est à vérifier : colle-la en entier, sans espace.',
  'no.model': 'Choisis un modèle.',
  'no.provider.model': 'Rien ne répond à cette adresse comme prévu : vérifie-la.',
  'no.provider.down': 'Le fournisseur a un souci de son côté. Réessaie plus tard.',
  'no.server': '{app} n’a pas répondu. Réessaie dans un moment.',
};

/** @param {{ api: any, toast: (m: string) => void, failed: (e: unknown) => void, loadAi: () => Promise<any>, changed: () => void }} deps `changed`: what the page shows depends on it. */
export function setupHost({ api, toast, failed, loadAi, changed }) {
  let view = null;
  let ai = null;

  function draw({ fill = false } = {}) {
    $('host').hidden = !view;
    if (!view) return;
    for (const part of Object.keys(FIELDS)) {
      const v = view[part];
      $(`host-${part}-state`).textContent = plugState(part, v);
      $(`host-${part}-off`).hidden = !v.kept;
      if (part === 'inbox') $('host-inbox-test').hidden = !v.on;
      if (!fill) continue;
      for (const f of FIELDS[part]) $(`${IDS[part]}-${f}`).value = v[f];
      const secret = $(part === 'youtube' ? 'yt-key' : `${IDS[part]}-password`);
      secret.value = '';
      secret.placeholder = v.on ? (part === 'youtube' ? 'Déjà enregistrée : colle la nouvelle pour la changer' : 'Déjà enregistré : laisse vide pour le garder') : '';
    }
    const hub = hubState(view.hub);
    $('host-hub').checked = hub.checked;
    $('host-hub').disabled = !hub.can;
    $('host-hub-state').textContent = hub.text;
  }

  async function act(button, ask, said) {
    button.disabled = true;
    try {
      view = await ask();
      toast(said);
      draw({ fill: true });
      changed();
    } catch (e) {
      failed(e);
      draw();
    }
    button.disabled = false;
    if (button.id === 'host-hub') draw();
  }

  for (const part of Object.keys(FIELDS)) {
    const form = $(`host-${part}`);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void act(form.querySelector('[type=submit]'), () => api.saveHost(part, Object.fromEntries(new FormData(form))), 'Enregistré sur ce PC');
    });
    $(`host-${part}-off`).addEventListener('click', (e) => void act(e.currentTarget, () => api.forgetHost(part), 'Réglage effacé'));
  }
  $('host-hub').addEventListener('change', (e) => {
    const box = e.currentTarget;
    const { checked } = box;
    void act(box, () => (checked ? api.saveHost('hub', {}) : api.forgetHost('hub')), 'Réglage enregistré');
  });
  $('host-inbox-test').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await api.testInbox();
      toast('La boîte répond');
    } catch (err) {
      failed(err);
    }
    button.disabled = false;
  });

  return {
    async refresh() {
      const first = !view;
      view = await api.host().catch(() => null); // offline, or an older server
      draw({ fill: first }); // never over what is being typed
      ai ??= await loadAi()
        .then(({ mountAiChoice }) => mountAiChoice('#ai-choice', { app: 'Radar', text: AI_WORDS, onChange: changed }))
        .catch(() => null);
      $('ai-box').hidden = !ai || $('ai-choice').hidden;
      if ($('ai-choice').hidden) ai = null; // asked again at the next load
    },
  };
}
