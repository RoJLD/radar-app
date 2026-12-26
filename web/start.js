// The first start: three steps above the empty feed (one's trade, one thing of one's own, what happens next), and the
// recipes by trade, always at hand in the Suivis tab. Nothing is followed without a click.
import { esc } from './logic.js';

const DONE = 'radar:start-done';
/** What the second step offers: a recipe of the guided form (recipes.js). */
export const IDEAS = [
  { recipe: 'agenda', label: 'Ce qui se passe près de chez moi' },
  { recipe: 'savoir', label: 'Les études et les livres sur un sujet' },
  { recipe: 'droits', label: 'Un droit, une aide, une formation' },
  { recipe: 'prix', label: 'Le prix d’un produit' },
  { recipe: 'abonnement', label: 'Un abonnement à ne pas laisser filer' },
  { recipe: 'outils', label: 'Les outils d’une app' },
];

/** The trades still to add: those the user does not follow. */
export const tradesToAdd = (packs, follows) => (packs || []).filter((p) => p.trade && !follows.some((f) => f.category === 'theme' && f.name === p.name));

/** Whether the first start is shown: nothing followed yet and not put aside, or already under way. */
export const startShown = ({ step, follows, offline, done }) => !offline && !done && (step > 1 || !follows.length);

/** « Mon métier : manager » as a choice. */
const short = (name) => {
  const s = name.replace(/^Mon métier : /, '');
  return s[0].toUpperCase() + s.slice(1);
};

export function startView(step, packs) {
  const head = (title, text) => `<p class="tag">Étape ${step} sur 3</p><h2>${title}</h2><p>${text}</p>`;
  const row = (inside) => `<div class="row">${inside}</div>`;
  const skip = '<button class="btn" type="button" data-start-skip>Passer</button>';
  if (step === 1) {
    const trades = (packs || []).filter((p) => p.trade);
    return `${head('Bienvenue sur Radar', 'Radar lit pour toi ce que tu suis, le trie et t’en fait un résumé. Pour commencer, choisis ton métier : ses sources publiques sont déjà prêtes.')}<div class="checks">${trades.map((p) => `<label><input type="checkbox" value="${esc(p.id)}"><span><b>${esc(short(p.name))}</b><br><small>${esc(p.description)}</small></span></label>`).join('')}</div>${row('<button class="btn primary" type="button" data-start-next>Continuer</button>' + skip)}`;
  }
  if (step === 2) return `${head('Et une chose à toi ?', 'Un exemple parmi d’autres. Tu pourras en ajouter autant que tu veux dans l’onglet Suivis.')}<div class="start-ideas">${IDEAS.map((i) => `<button class="btn" type="button" data-start-idea="${i.recipe}">${esc(i.label)}</button>`).join('')}</div>${row('<button class="btn primary" type="button" data-start-next>Continuer</button>' + skip)}`;
  return `${head('C’est prêt', 'Radar lit tes sources maintenant, puis toutes les trois heures. Les premières nouveautés arrivent ici dans quelques minutes.')}<ul><li><b>Utile</b> et <b>Pas pour moi</b>, sous chaque nouveauté, règlent le tri.</li><li><b>Garder</b> la range dans l’onglet Gardés.</li><li>Un résumé t’attend chaque lundi dans l’onglet Digest.</li></ul>${row('<button class="btn primary" type="button" data-start-next>Voir mon fil</button>')}`;
}

export function setupStart({ api, state, follows, openRecipe, added, toast, failed, storage = window.localStorage }) {
  const box = document.createElement('section');
  box.className = 'start';
  box.hidden = true;
  document.getElementById('feed').before(box);
  const list = document.createElement('details');
  list.className = 'rel recipe';
  list.innerHTML = '<summary>Partir d’un métier</summary><div></div>';
  document.getElementById('packs').before(list);

  let step = 1;
  let drawn = '';
  const isDone = () => {
    try {
      return storage.getItem(DONE) === '1';
    } catch {
      return false;
    }
  };
  const finish = () => {
    try {
      storage.setItem(DONE, '1');
    } catch {
      /* not kept: it comes back only while nothing is followed */
    }
    step = 0;
    render();
  };
  const go = (n) => {
    step = n;
    render();
    box.querySelector('h2')?.scrollIntoView({ block: 'nearest' });
  };

  function render() {
    const { packs, offline } = state();
    box.hidden = step === 0 || !packs || !startShown({ step, follows: follows(), offline, done: isDone() });
    // Drawn once a step, so that a refresh keeps the boxes ticked.
    const html = box.hidden ? '' : startView(step, packs);
    if (html !== drawn) box.innerHTML = drawn = html;
    const trades = tradesToAdd(packs, follows());
    list.hidden = !trades.length;
    list.querySelector('div').innerHTML = trades.map((p) => `<div class="card pack"><span class="dot" style="background:var(--green)"></span><div><b>${esc(short(p.name))}</b><small>${esc(p.description)}</small></div><button class="btn" data-pack="${esc(p.id)}">Ajouter les ${p.sources} sources</button></div>`).join('');
  }

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('startSkip' in b.dataset) return finish();
    if (b.dataset.startIdea) {
      go(3);
      return openRecipe(b.dataset.startIdea);
    }
    if (!('startNext' in b.dataset)) return;
    if (step === 3) return finish();
    if (step === 1) {
      const ids = [...box.querySelectorAll('input:checked')].map((i) => i.value);
      b.disabled = true;
      try {
        for (const id of ids) added((await api.addPack(id)).follow);
        if (ids.length) toast(ids.length > 1 ? 'Métiers suivis' : 'Métier suivi');
      } catch (err) {
        b.disabled = false;
        return failed(err);
      }
    }
    go(step + 1);
  });
  return { render };
}
