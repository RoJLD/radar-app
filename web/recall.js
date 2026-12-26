// « Interroger ta veille », at the top of the Gardés tab: a question in plain words, the articles that answer it, and
// the AI's answer from them when the user asks for it.
import { esc } from './logic.js';

export const SCOPES = { mine: 'Ce que j’ai lu ou gardé', saved: 'Ce que j’ai gardé', all: 'Tout Radar' };
const SHOWN = 10;

const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).replace(/^1 /, '1er ');
const many = (n, one, more = `${one}s`) => `${n} ${n > 1 ? more : one}`;

/** What was understood of the question, so that the user can put it right. */
export function understood(r) {
  const p = r.period && { from: day(r.period.start), to: day(new Date(Date.parse(r.period.end) - 1).toISOString()) };
  return [
    many(r.total, 'article'),
    r.words.length ? `mots cherchés : ${r.words.join(', ')}` : 'tous les sujets',
    p && (p.from === p.to ? `le ${p.from}` : `du ${p.from} au ${p.to}`),
  ].filter(Boolean).join(' · ');
}

/** An answer as HTML, each [n] a link to its source. */
export const answerHtml = (text) => esc(text).replace(/\[(\d+)\]/g, '<a href="#rc-$1" data-source="$1" aria-label="Source $1">[$1]</a>');

export function recallView(r, { answer = null, busy = false, all = false } = {}) {
  const notes = [
    r.missing.length && r.total && `Aucun article ne contient : ${r.missing.join(', ')}.`,
    r.undated && `${many(r.undated, 'article')} sans date de lecture connue : ${r.undated > 1 ? 'ils ne sont pas comptés' : 'il n’est pas compté'} dans cette période. Radar la note depuis peu.`,
  ].filter(Boolean);
  const wide = r.elsewhere ? `<button type="button" class="btn" data-recall="wide">Chercher dans tout Radar (${r.elsewhere} de plus)</button>` : '';
  const said = answer
    ? `<div class="sum answer"><p>${answerHtml(answer.text)}</p><p class="tag">${answer.cited.length ? 'Écrit par une IA d’après les titres et les extraits numérotés ci-dessous : ouvre la source avant de t’y fier.' : 'Écrit par une IA, sans citer de source : ne t’y fie pas sans vérifier.'}</p></div>`
    : r.ai && r.total
      ? `<div class="row"><button type="button" class="btn primary" data-recall="answer"${busy ? ' disabled' : ''}>${busy ? 'L’IA lit tes articles…' : 'Rédiger une réponse'}</button><span class="tag">Envoie à l’IA ta question et les titres et extraits des ${Math.min(r.total, 20)} premiers articles.</span></div>`
      : '';
  const cited = answer ? Math.max(0, ...answer.cited) : 0;
  const shown = all ? r.sources : r.sources.slice(0, Math.max(SHOWN, cited));
  const cards = shown.map((s, n) => {
    const title = /^https?:\/\//i.test(s.url || '') ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : esc(s.title);
    const mine = s.savedAt ? `gardé le ${day(s.savedAt)}` : s.readAt ? `lu le ${day(s.readAt)}` : '';
    const from = [...new Set([s.publisher, s.follow])].filter(Boolean);
    return `<div class="card source" id="rc-${n + 1}" tabindex="-1"><span class="n">${n + 1}</span><div><b>${title}</b><small>${esc([...from, `paru le ${day(s.date)}`, mine].filter(Boolean).join(' · '))}</small>${s.excerpt ? `<small>${esc(s.excerpt)}</small>` : ''}</div></div>`;
  });
  const more = r.sources.length - shown.length;
  return [
    `<p class="tag">${esc(understood(r))}</p>`,
    ...notes.map((n) => `<p class="tag">${esc(n)}</p>`),
    said,
    r.total ? cards.join('') : `<div class="empty">${r.scope === 'all' ? 'Rien dans Radar sur cette question.' : 'Rien dans ce que tu as lu ou gardé.'}</div>`,
    more > 0 ? `<button type="button" class="btn" data-recall="more">Voir la suite (${more})</button>` : '',
    wide,
  ].join('');
}

export function setupRecall({ api, failed }) {
  const at = document.createElement('div');
  at.className = 'recall';
  at.innerHTML = `<h2>Interroger ta veille</h2>
    <form class="account-box"><input name="q" type="search" required maxlength="300" autocomplete="off" placeholder="Qu’ai-je lu sur le feedback cette année ?" aria-label="Ta question"><select name="scope" aria-label="Où chercher">${Object.entries(SCOPES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select><button class="btn primary">Chercher</button></form>
    <div data-found aria-live="polite"></div>`;
  document.getElementById('v-gardes').prepend(at);
  const form = at.querySelector('form');
  const found = at.querySelector('[data-found]');
  const [q, scope] = ['q', 'scope'].map((n) => form.elements.namedItem(n));
  let last = null; // {q, r, answer, busy, all}: the question the page shows
  let chosen = false; // the user picked where to look: the question no longer decides

  const render = () => (found.innerHTML = last ? recallView(last.r, last) : '');

  async function ask() {
    const asked = q.value.trim();
    if (!asked) return;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const r = await api.recall(asked, chosen ? scope.value : undefined);
      last = { q: asked, r, answer: null, busy: false, all: false };
      scope.value = r.scope;
      render();
    } catch (err) {
      failed(err);
    } finally {
      button.disabled = false;
    }
  }

  async function answer() {
    const mine = last;
    mine.busy = true;
    render();
    try {
      const { text, cited, ...r } = await api.recallAnswer(mine.q, mine.r.scope);
      Object.assign(mine, { r, answer: { text, cited } });
    } catch (err) {
      failed(err);
    } finally {
      mine.busy = false;
      if (last === mine) render(); // another question may have taken its place
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    ask();
  });
  scope.addEventListener('change', () => {
    chosen = true;
    if (last) ask();
  });
  q.addEventListener('input', () => {
    if (!q.value) {
      last = null;
      chosen = false;
      scope.value = 'mine';
      render();
    }
  });
  found.addEventListener('click', (e) => {
    const cite = e.target.closest('[data-source]');
    if (cite) {
      e.preventDefault();
      const card = document.getElementById(`rc-${cite.dataset.source}`);
      card.scrollIntoView({ block: 'center' });
      return card.focus({ preventScroll: true });
    }
    const what = e.target.closest('[data-recall]')?.dataset.recall;
    if (what === 'answer') answer();
    if (what === 'more') {
      last.all = true;
      render();
    }
    if (what === 'wide') {
      chosen = true;
      scope.value = 'all';
      q.value = last.q;
      ask();
    }
  });
}
