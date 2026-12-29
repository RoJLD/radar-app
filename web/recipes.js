// The guided recipes of the Suivis tab and the dates not to miss above the feed: a part of the page of its own, that
// app.js starts and refreshes.
import { esc } from './logic.js';

export const RECIPES = [
  {
    id: 'entreprise',
    label: 'Une entreprise que je vise',
    name: 'Son nom',
    precision: 'Un mot qui la distingue, si son nom est courant (facultatif)',
    pages: 'Ses pages à surveiller, une adresse par ligne (facultatif)',
    hint: 'Radar suit ses actualités : direction, résultats, recrutements, social. Il ne lit pas les offres d’emploi une par une.',
  },
  {
    id: 'droits',
    label: 'Un droit, une aide, une formation',
    name: 'Le sujet, en deux ou trois mots',
    precision: 'Une précision, comme ta région (facultatif)',
    pages: 'Les pages officielles à surveiller, une adresse par ligne (facultatif)',
    hint: 'Radar suit les lois, aides, formations et appels à projets sur ce sujet. Il relève les dates limites écrites sur les pages.',
  },
  {
    id: 'question',
    label: 'Une question, dans le temps',
    name: 'Ta question',
    about: 'De quoi elle parle : des mots équivalents, séparés par des virgules',
    on: 'Et surtout de : des mots équivalents, séparés par des virgules',
    hint: 'Exemple : « L’IA change-t-elle le rôle des managers ? », avec « IA, intelligence artificielle » puis « manager, encadrement ». Chaque mois, un rapport fait le point. Si l’IA des résumés est activée, elle rédige une réponse et dit ce qui a changé ; sinon tu as les articles, triés.',
  },
  {
    id: 'outils',
    label: 'Les outils d’une app',
    name: 'Le nom de l’app',
    list: 'Son package.json ou son requirements.txt, collé en entier, ou une liste : npm:nom, pypi:nom, github:propriétaire/dépôt',
    hint: 'Radar annonce les nouvelles versions, sans les simples correctifs, et les failles connues des versions que tu utilises (npm et PyPI). Il n’envoie que le nom et la version de chaque outil à npm, PyPI, OSV ou GitHub, jamais ton fichier.',
  },
  {
    id: 'savoir',
    label: 'Les études et les livres sur un sujet',
    name: 'Le nom que tu lui donnes',
    about: 'Les mots du titre, séparés par des virgules',
    on: 'Et aussi un de ces mots, séparés par des virgules (facultatif, pour resserrer)',
    english: 'Les mots en anglais, pour les prépublications d’arXiv (facultatif)',
    hint: 'Exemple : « management, encadrement », avec « équipe, travail ». Radar cherche une fois par jour dans HAL, l’archive ouverte de la recherche française, et dans le catalogue de la BnF. Il leur envoie ces mots, rien d’autre. Pour les conférences, choisis « Ce qui se passe près de chez moi, ou dans mon métier » et donne leur agenda.',
  },
  {
    id: 'agenda',
    label: 'Ce qui se passe près de chez moi, ou dans mon métier',
    name: 'Le nom que tu lui donnes',
    pages: 'Les agendas publics à lire, une adresse par ligne',
    match: 'Ne garder que ce qui cite un de ces mots, séparés par des virgules (facultatif)',
    hint: 'Concerts, expos, associations, conférences : cherche le lien « s’abonner à l’agenda » ou « iCal » (.ics) de ta ville, d’une salle ou d’une association. Beaucoup de pages d’événements marchent aussi telles quelles. Pour les travaux et les avis de ta mairie, choisis « Un droit, une aide, une formation » et donne sa page.',
  },
  {
    id: 'prix',
    label: 'Le prix d’un produit',
    name: 'Le produit',
    pages: 'Sa page chez un ou plusieurs marchands, une adresse par ligne',
    target: 'Me prévenir à partir de ce prix seulement (facultatif)',
    hint: 'Radar te prévient quand le prix baisse. Il lit le prix que le marchand écrit pour les moteurs de recherche ; certains marchands refusent la lecture automatique, et Radar te le dira.',
  },
  {
    id: 'annonces',
    label: 'Un produit sur leboncoin, Dealabs et idealo',
    name: 'Le produit, en quelques mots',
    target: 'Ton prix maximum',
    without: 'Sans ces mots (facultatif)',
    hint: 'Crée d’abord l’alerte e-mail sur leboncoin (« Mes recherches », puis l’enveloppe) et sur Dealabs, avec les mêmes mots, et une alerte de prix sur idealo. Un seul site suffit. Radar lit ces e-mails, jamais leurs pages. Un prix très bas est marqué « à vérifier » : sur leboncoin, c’est souvent une arnaque ou un objet abîmé.',
  },
  {
    id: 'erreurs',
    label: 'Les erreurs de prix signalées sur Dealabs',
    hint: 'Crée d’abord sur Dealabs une alerte e-mail avec le mot-clé « erreur de prix ». Radar la lit dans les dix minutes qui suivent l’e-mail. Ce sont des signalements : vérifie avant d’acheter.',
  },
  {
    id: 'bien',
    label: 'Un bien immobilier',
    name: 'Ce que tu cherches',
    pages: 'Les pages d’agences ou de notaires à surveiller, une adresse par ligne',
    hint: 'Radar dit ce qui a été ajouté ou retiré sur ces pages. Les grands sites d’annonces interdisent souvent la lecture automatique : pour eux, crée plutôt une alerte chez eux.',
  },
  {
    id: 'abonnement',
    label: 'Un abonnement à ne pas laisser filer',
    name: 'Son nom',
    date: 'Son prochain renouvellement',
    every: 'Il se renouvelle tous les combien de mois ?',
    notice: 'Son préavis, en jours',
    price: 'Son prix (facultatif)',
    hint: 'Le dernier jour pour résilier apparaît dans les dates à ne pas manquer. À partir de trois mois d’engagement, Radar te le dit aussi deux semaines avant. Rien ne sort de Radar.',
  },
];
const SHOWN = 3;
const FIELDS = ['name', 'precision', 'about', 'on', 'pages', 'list', 'target', 'date', 'every', 'notice', 'price', 'match', 'english', 'without'];

const lines = (s) => s.split('\n').map((p) => p.trim()).filter(Boolean);

/** The form's values as the API takes them. */
export const recipeBody = (recipe, { name = '', precision = '', pages = '', about = '', on = '', list = '', target = '', date = '', every = '', notice = '', price = '', match = '', english = '', without = '' }) => {
  const base = { recipe, name: name.trim() };
  if (recipe === 'outils') return { ...base, list };
  if (recipe === 'question') return { ...base, about: about.trim(), on: on.trim() };
  if (recipe === 'prix') return { ...base, pages: lines(pages), target: target.trim() };
  if (recipe === 'annonces') return { ...base, target: target.trim(), without: without.trim() };
  if (recipe === 'erreurs' || recipe === 'produits') return { recipe };
  if (recipe === 'savoir') return { ...base, about: about.trim(), on: on.trim(), english: english.trim() };
  if (recipe === 'agenda') return { ...base, pages: lines(pages), match: match.trim() };
  if (recipe === 'bien') return { ...base, pages: lines(pages) };
  if (recipe === 'abonnement') return { ...base, date, every, notice, price: price.trim() };
  return { ...base, precision: precision.trim(), pages: lines(pages) };
};

const dayNumber = (iso) => Date.UTC(...iso.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) / 86400000;

/** « aujourd’hui », « demain », « dans 12 jours »; the days are the reader's. */
export function daysLeft(date, now = new Date()) {
  const n = dayNumber(date) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  return n <= 0 ? 'aujourd’hui' : n === 1 ? 'demain' : `dans ${n} jours`;
}

const longDay = (date) => new Date(dayNumber(date) * 86400000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** What the app Erreurs de prix follows and Radar does not: shown, changed over there; empty when there is none. */
export function productsView(list) {
  if (!list.length) return '';
  const lines = list.map((p) => `<li>${esc(p.name)} <small>jusqu’à ${esc(p.most.toLocaleString('fr-FR'))} €</small></li>`).join('');
  return `<details class="rel"><summary>Suivi dans Erreurs de prix (${list.length})</summary><ul>${lines}</ul><p class="tag">Radar peut les chercher dans tes alertes leboncoin, Dealabs et idealo. La liste se change dans Erreurs de prix.</p><div class="row end"><button class="btn" type="button" data-theirs>Les suivre ici aussi</button></div></details>`;
}

/** The dates not to miss: the soonest ones, the others behind a button; empty when there is none. */
export function deadlinesView(list, now = new Date(), all = false) {
  if (!list.length) return '';
  const cards = (all ? list : list.slice(0, SHOWN)).map(
    (d) =>
      `<div class="card due"><span class="dot"></span><div><b>${d.url ? `<a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a>` : esc(d.title)}</b><small>${esc([longDay(d.date), d.followName].join(' · '))}</small></div><span class="left">${esc(daysLeft(d.date, now))}</span></div>`,
  );
  const more = all ? 0 : list.length - SHOWN;
  return `<h3 class="group">Dates à ne pas manquer</h3>${cards.join('')}${more > 0 ? `<button class="btn" type="button">Voir la suite (${more})</button>` : ''}`;
}

export function setupRecipes({ api, toast, failed, added }) {
  const box = document.createElement('details');
  box.className = 'rel recipe';
  box.innerHTML = `<summary>Suivre une entreprise, un droit, un prix…</summary>
    <form class="src-form">
      <label class="field"><span>Ce que tu veux suivre</span><select name="recipe">${RECIPES.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}</select></label>
      <p class="tag" data-hint></p>
      <label class="field"><span data-for="name"></span><input name="name" required maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="precision"></span><input name="precision" maxlength="80" autocomplete="off"></label>
      <label class="field"><span data-for="about"></span><input name="about" maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="on"></span><input name="on" maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="english"></span><input name="english" maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="pages"></span><textarea name="pages" rows="2" inputmode="url" placeholder="https://…"></textarea></label>
      <label class="field"><span data-for="list"></span><textarea name="list" rows="5" spellcheck="false"></textarea></label>
      <label class="field"><span data-for="match"></span><input name="match" maxlength="200" autocomplete="off" placeholder="jazz, exposition, vide-grenier"></label>
      <label class="field"><span data-for="target"></span><input name="target" inputmode="decimal" maxlength="20" autocomplete="off"></label>
      <label class="field"><span data-for="without"></span><input name="without" maxlength="200" autocomplete="off" placeholder="housse, pour pièces"></label>
      <label class="field"><span data-for="date"></span><input name="date" type="date"></label>
      <label class="field"><span data-for="every"></span><input name="every" type="number" min="1" max="120" placeholder="12"></label>
      <label class="field"><span data-for="notice"></span><input name="notice" type="number" min="0" max="365" placeholder="0"></label>
      <label class="field"><span data-for="price"></span><input name="price" maxlength="40" autocomplete="off" placeholder="12,99 € par mois"></label>
      <div class="row end"><button class="btn primary">Suivre</button></div>
    </form>`;
  document.getElementById('packs').after(box);
  const theirs = document.createElement('div');
  box.after(theirs);
  const due = document.createElement('div');
  document.getElementById('feed').before(due);
  const form = box.querySelector('form');
  const field = (name) => form.elements.namedItem(name);

  const describe = () => {
    const r = RECIPES.find((x) => x.id === field('recipe').value);
    box.querySelector('[data-hint]').textContent = r.hint;
    for (const s of box.querySelectorAll('[data-for]')) {
      s.textContent = r[s.dataset.for] || '';
      s.parentElement.hidden = !r[s.dataset.for];
    }
    field('pages').required = ['prix', 'bien', 'agenda'].includes(r.id);
    field('name').required = Boolean(r.name);
    field('target').required = r.id === 'annonces';
    for (const n of ['about', 'on', 'list', 'date']) field(n).required = Boolean(r[n]) && !(n === 'on' && r.id === 'savoir');
  };
  field('recipe').addEventListener('change', describe);
  describe();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = form.querySelector('button');
    b.disabled = true;
    try {
      const r = await api.addRecipe(recipeBody(field('recipe').value, Object.fromEntries(FIELDS.map((n) => [n, field(n).value]))));
      for (const n of FIELDS) field(n).value = '';
      added(r.follows);
      toast(r.added ? `${r.follows[0].name} : suivi, lu au prochain passage du radar` : `${r.follows[0].name} : déjà suivi`);
    } catch (err) {
      failed(err);
    } finally {
      b.disabled = false;
    }
  });

  theirs.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-theirs]');
    if (!b) return;
    b.disabled = true;
    try {
      const r = await api.addRecipe({ recipe: 'produits' });
      added(r.follows);
      toast(r.added ? 'Suivis ici aussi, lus au prochain passage du radar' : 'Déjà suivis ici');
    } catch (err) {
      failed(err);
    } finally {
      b.disabled = false;
    }
  });

  /** Opens the form on a recipe. */
  const open = (id) => {
    box.open = true;
    field('recipe').value = id;
    describe();
    box.scrollIntoView({ block: 'start' });
    field('name').focus({ preventScroll: true });
  };

  let list = [];
  due.addEventListener('click', (e) => {
    if (e.target.closest('button')) due.innerHTML = deadlinesView(list, new Date(), true);
  });
  return {
    open,
    async refresh() {
      try {
        list = await api.deadlines();
      } catch {
        list = []; // offline, or an older server
      }
      due.innerHTML = deadlinesView(list);
      theirs.innerHTML = productsView(await api.products().catch(() => []));
    },
  };
}
