// « Ce qui monte » and « Où tes sources ne sont pas d’accord » in the Digest tab (GET /api/signals): the subjects the
// titles hold more than before, the contested facts and the opposite views, each with its articles.
import { esc } from './logic.js';
import { HIDDEN, tastesOf, withTaste } from './algo.js';

const SHOWN = 5;
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Links to the first of these items, those the page still has. */
export function itemLinks(ids, byId) {
  return ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .slice(0, SHOWN)
    .map((i) => `<li>${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>` : esc(i.title)}<small>${esc(i.detail)}</small></li>`)
    .join('');
}

export function risingView(answer, items) {
  if (!answer) return '<div class="empty">Indisponible hors ligne.</div>';
  if (!answer.enough) return '<div class="empty">Pas encore assez de recul : Radar compare les titres récents à ceux des semaines d’avant.</div>';
  if (!answer.rising.length) return '<div class="empty">Aucun sujet ne sort du lot en ce moment.</div>';
  const byId = new Map(items.map((i) => [i.id, i]));
  return answer.rising
    .map((s) => {
      const line = `${plural(s.count, 'fait')} chez ${plural(s.publishers.length, 'média')} · avant : ${s.before || 'aucun'}`;
      return `<div class="card"><span class="dot" style="background:var(--${s.yours ? 'green' : 'amber'})"></span><div><b>${esc(s.term)}</b><small>${esc(line)}</small><small>${s.yours ? 'Un de tes mots-clés' : 'Hors de tes mots-clés'}</small><details class="story"><summary>Les articles</summary><ul>${itemLinks(s.ids, byId)}</ul></details></div><button class="btn" data-hide="${esc(s.key)}" data-term="${esc(s.term)}" aria-label="Masquer ${esc(s.term)}">Masquer</button></div>`;
    })
    .join('');
}

/** The contested facts, then the subjects seen from both sides; '' when the sources agree. */
export function debatesView(answer, items) {
  const { contested = [], debates = [] } = answer || {};
  if (!contested.length && !debates.length) return '';
  const byId = new Map(items.map((i) => [i.id, i]));
  const card = (title, body) => `<div class="card"><span class="dot" style="background:var(--red)"></span><div><b>${esc(title)}</b>${body}</div></div>`;
  const facts = contested.map((s) => {
    const why = [...(s.disputed ? ['Un titre évoque un démenti ou un désaccord'] : []), ...s.figures.map((l) => `Les chiffres diffèrent : ${l}`)];
    return card(s.title, `${why.map((l) => `<small>${esc(l)}</small>`).join('')}<details class="story"><summary>${plural(s.publishers.length, 'média')}</summary><ul>${itemLinks(s.ids, byId)}</ul></details>`);
  });
  const views = debates.map((d) => card(d.subject, `<div class="story"><b>Plutôt pour</b><ul>${itemLinks(d.for, byId)}</ul><b>Plutôt contre</b><ul>${itemLinks(d.against, byId)}</ul></div>`));
  return `<h3 class="group">Où tes sources ne sont pas d’accord</h3><p class="tag">Repéré aux mots des titres, sans dire qui a raison : lis les deux côtés.</p>${facts.join('')}${views.join('')}`;
}

/** The subjects the user hid, each to put back. */
export function hiddenView(tastes) {
  const list = tastes.filter((t) => t.fixed && t.value === HIDDEN && t.key.startsWith('stem:'));
  if (!list.length) return '';
  return `<details class="story"><summary>${plural(list.length, 'mot masqué', 'mots masqués')}</summary><p class="tag">Ils ne montent plus ici, et passent après le reste dans « Mon algorithme ».</p>${list.map((t) => `<div class="access"><span>${esc(t.label)}</span><button class="btn" data-unhide="${esc(t.key)}">Remettre</button></div>`).join('')}</details>`;
}

/** `algorithm` gives the one saved, `keepAlone` saves one change to it; `follows` and `items` are the page's. */
export function setupSignals({ api, items, follows, algorithm, keepAlone, toast }) {
  const box = document.getElementById('signals');
  const help = document.getElementById('signals-help');
  const hide = async (key, value) => {
    await keepAlone((algo) => withTaste(algo, key, value));
    await refresh();
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-hide],[data-unhide]');
    if (!b) return;
    if (b.dataset.unhide) return hide(b.dataset.unhide, null);
    const key = `stem:${b.dataset.hide}`;
    await hide(key, HIDDEN);
    toast(`« ${b.dataset.term} » masqué`, () => hide(key, null));
  });
  async function refresh() {
      const answer = await api.signals();
      help.textContent = answer ? `Les titres des ${answer.recentDays} derniers jours, comparés aux ${Math.round(answer.beforeDays / 7)} semaines d’avant. Radar compte des mots : à toi de juger.` : '';
      box.innerHTML = risingView(answer, items());
      document.getElementById('debates').innerHTML = debatesView(answer, items());
    document.getElementById('signals-hidden').innerHTML = hiddenView(tastesOf(items(), follows(), algorithm().tastes));
  }
  return { refresh };
}
