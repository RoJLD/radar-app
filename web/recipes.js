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
    hint: 'Radar annonce les nouvelles versions, sans les simples correctifs, et les failles connues des versions npm que tu utilises. Il n’envoie que le nom et la version de chaque outil à npm, PyPI ou GitHub, jamais ton fichier.',
  },
];
const SHOWN = 3;
const FIELDS = ['name', 'precision', 'about', 'on', 'pages', 'list'];

/** The form's values as the API takes them. */
export const recipeBody = (recipe, { name, precision = '', pages = '', about = '', on = '', list = '' }) =>
  recipe === 'outils'
    ? { recipe, name: name.trim(), list }
    : recipe === 'question'
    ? { recipe, name: name.trim(), about: about.trim(), on: on.trim() }
    : { recipe, name: name.trim(), precision: precision.trim(), pages: pages.split('\n').map((p) => p.trim()).filter(Boolean) };

const dayNumber = (iso) => Date.UTC(...iso.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) / 86400000;

/** « aujourd’hui », « demain », « dans 12 jours »; the days are the reader's. */
export function daysLeft(date, now = new Date()) {
  const n = dayNumber(date) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  return n <= 0 ? 'aujourd’hui' : n === 1 ? 'demain' : `dans ${n} jours`;
}

const longDay = (date) => new Date(dayNumber(date) * 86400000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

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
  box.innerHTML = `<summary>Suivre une entreprise, un droit, une question ou des outils</summary>
    <form class="src-form">
      <label class="field"><span>Ce que tu veux suivre</span><select name="recipe">${RECIPES.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}</select></label>
      <p class="tag" data-hint></p>
      <label class="field"><span data-for="name"></span><input name="name" required maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="precision"></span><input name="precision" maxlength="80" autocomplete="off"></label>
      <label class="field"><span data-for="about"></span><input name="about" maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="on"></span><input name="on" maxlength="200" autocomplete="off"></label>
      <label class="field"><span data-for="pages"></span><textarea name="pages" rows="2" inputmode="url" placeholder="https://…"></textarea></label>
      <label class="field"><span data-for="list"></span><textarea name="list" rows="5" spellcheck="false"></textarea></label>
      <div class="row end"><button class="btn primary">Suivre</button></div>
    </form>`;
  document.getElementById('packs').after(box);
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
    for (const n of ['about', 'on', 'list']) field(n).required = Boolean(r[n]);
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

  let list = [];
  due.addEventListener('click', (e) => {
    if (e.target.closest('button')) due.innerHTML = deadlinesView(list, new Date(), true);
  });
  return {
    async refresh() {
      try {
        list = await api.deadlines();
      } catch {
        list = []; // offline, or an older server
      }
      due.innerHTML = deadlinesView(list);
    },
  };
}
