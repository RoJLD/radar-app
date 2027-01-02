// « Mon année »: what the user published in a year, month by month. Counted in the page from the list it has: no AI, no
// score, and nothing of a draft.
import { esc } from './logic.js';

export const TYPES = { app: 'Application', code: 'Code', artifact: 'Artefact', note: 'Idée ou avis', photo: 'Photo' };
const yearOf = (c) => new Date(c.createdAt).getFullYear();

/** The years with a publication, the last one first. */
export const yearsOf = (list) => [...new Set(list.map(yearOf))].sort((a, b) => b - a);

/** [[name, how many]], the most first. */
function counted(names) {
  const n = new Map();
  for (const name of names.filter(Boolean)) n.set(name, (n.get(name) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
}

/** {total, types, themes, months: [{name, items}]}, the months and what they hold in their order. */
export function yearView(list, year) {
  const its = list.filter((c) => yearOf(c) === year).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const months = Array.from({ length: 12 }, (_, m) => ({
    name: new Date(year, m, 1).toLocaleDateString('fr-FR', { month: 'long' }),
    items: its.filter((c) => new Date(c.createdAt).getMonth() === m),
  })).filter((m) => m.items.length);
  return { total: its.length, types: counted(its.map((c) => TYPES[c.type])), themes: counted(its.map((c) => c.theme)), months };
}

const said = (counts) => counts.map(([name, n]) => `${name} : ${n}`).join(' · ');

export function yearHtml(view, photoAt) {
  const months = view.months
    .map(({ name, items }) => {
      const photos = items.filter((c) => c.photos.length).map((c) => photoAt(c, 0, c.title)).join('');
      return `<h4>${esc(name[0].toUpperCase() + name.slice(1))}</h4>${photos && `<div class="album">${photos}</div>`}<ul>${items.map((c) => `<li>${esc(c.title)} <small>${esc([TYPES[c.type], c.theme].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul>`;
    })
    .join('');
  return `<p><b>${view.total} publication${view.total > 1 ? 's' : ''}</b></p><p class="tag">${esc(said(view.types))}</p>${view.themes.length ? `<p class="tag">Thèmes : ${esc(said(view.themes))}</p>` : ''}${months}`;
}

/** `photoAt(publication, place, name)`: the photo's HTML. */
export function setupYear({ photoAt }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'year-dlg';
  dlg.setAttribute('aria-labelledby', 'year-h');
  dlg.innerHTML = '<div class="src-form year"><h3 id="year-h">Mon année</h3><label class="field"><span>Année</span><select id="year-of"></select></label><div id="year-in"></div><div class="row end"><button type="button" class="btn" id="year-close">Fermer</button></div></div>';
  document.body.append(dlg);
  const choice = dlg.querySelector('#year-of');
  let list = [];
  const draw = () => (dlg.querySelector('#year-in').innerHTML = yearHtml(yearView(list, Number(choice.value)), photoAt));
  choice.addEventListener('change', draw);
  dlg.querySelector('#year-close').addEventListener('click', () => dlg.close());
  return {
    open(publications) {
      list = publications;
      choice.innerHTML = yearsOf(list).map((y) => `<option>${y}</option>`).join('');
      draw();
      dlg.showModal();
    },
  };
}
