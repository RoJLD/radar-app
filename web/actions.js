// « Préparer » under an article: a task, an event or a message, a draft the user finishes and carries themselves.
// The « À faire » list, « Mes projets » and the week's ideas for them are in the Gardés tab. Nothing is sent without a
// click, but what a project's ideas need, on a project where the user turned them on.
import { esc } from './logic.js';

export const KINDS = { task: 'Tâche', event: 'Rendez-vous', message: 'Message' };

const today = (now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** « Rendez-vous · 3 mars à 14:00 · Mon projet ». */
export function actionLine(a, project, now = new Date()) {
  const [y, m, d] = (a.day || '').split('-').map(Number);
  const day = a.day && new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(y !== now.getFullYear() && { year: 'numeric' }) });
  const when = day && `${a.kind === 'task' ? 'pour le ' : ''}${day}${a.time ? ` à ${a.time}` : ''}`;
  return [KINDS[a.kind], when, !a.doneAt && a.day && a.day < today(now) && 'en retard', project].filter(Boolean).join(' · ');
}

/** The action as a text to paste in the Brain, a chat or a list. */
export const actionText = (a, project) => [`${a.title}${project ? ` (projet ${project})` : ''}`, a.day && `Pour le ${a.day.split('-').reverse().join('/')}${a.time ? ` à ${a.time}` : ''}`, a.note, a.url].filter(Boolean).join('\n');

/** The message in the user's own mail app: no recipient, and it leaves only when they send it there. */
export const mailLink = (a) => `mailto:?subject=${encodeURIComponent(a.title)}&body=${encodeURIComponent([a.note, a.url].filter(Boolean).join('\n\n').replace(/\r?\n/g, '\r\n'))}`;

/** The decisions of the brain that hold the article's word: shown, never judged. */
const rereadList = (list) =>
  list && list.length
    ? `<details class="story"><summary>${list.length > 1 ? `${list.length} décisions` : 'Une décision'} à relire</summary><ul>${list.map((d) => `<li>${esc(d.title)}<small>${esc(d.date.split('-').reverse().join('/'))} · parle aussi de « ${esc(d.word)} »</small>${d.line ? `<small>${esc(d.line)}</small>` : ''}</li>`).join('')}</ul></details>`
    : '';

/** Under a card's line: the projects its title touches, and their decisions to read again. */
export function touchLine(item, { projects = [], touches = {}, decisions = {} } = {}) {
  const names = (touches[item.id] || []).map((id) => projects.find((p) => p.id === id)?.name).filter(Boolean);
  return names.length ? `<small class="touch">Touche : ${esc(names.join(', '))}</small>${rereadList(decisions[item.id])}` : '';
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/** What a project's people and words brought these last days, newest first: the items the server says touch it. */
export function newsOf(projectId, items, touches, now = new Date(), days = 14) {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const at = (i) => i.publishedAt || i.createdAt;
  return items.filter((i) => (touches[i.id] || []).includes(projectId) && i.feedback !== 'not' && at(i) >= since).sort((a, b) => at(b).localeCompare(at(a)));
}

/** « 3 idées à trier · 2 prises sur 10 »: enough to judge whether they are worth it. */
export function ideasLine(ideas) {
  const answered = ideas.filter((i) => i.answer);
  const taken = answered.filter((i) => i.answer === 'taken').length;
  return [`${plural(ideas.length - answered.length, 'idée', 'idées')} à trier`, answered.length && `${plural(taken, 'prise', 'prises')} sur ${plural(answered.length, 'déjà triée', 'déjà triées')}`].filter(Boolean).join(' · ');
}

const NEWS_SHOWN = 10;

const words = (s) => s.split(',').map((w) => w.trim()).filter(Boolean);

export function setupActions({ api, toast, failed, changed, follows, items, accesses, canOpen }) {
  const at = document.createElement('div');
  at.innerHTML = `<div id="idea-list"></div><h2>À faire</h2><div id="act-list"></div>
    <details class="rel" id="prj-box"><summary>Mes projets</summary>
      <p class="tag">Radar rassemble sous un projet ce que publient les personnes et les thèmes que tu y relies, et les articles dont le titre contient un de ses mots.</p>
      <div id="prj-list"></div>
      <form class="src-form" id="prj-form"><label class="field"><span>Nom du projet</span><input name="name" required maxlength="80" autocomplete="off" list="prj-names"></label><datalist id="prj-names"></datalist>
      <p class="tag" id="prj-brain" hidden>Choisis un projet de ton Brain dans la liste, et Radar montrera aussi ses décisions qui parlent des mêmes mots. Il lit ton Brain sur ce PC, sans rien y écrire.</p>
      <label class="field"><span>Mots qui le concernent, séparés par des virgules</span><input name="words" maxlength="1000" autocomplete="off"></label>
      <fieldset class="field"><legend>Qui et quoi suivre pour ce projet</legend><div class="checks" id="prj-follows"></div></fieldset>
      <label class="field"><span>Ce que c’est, et ce que tu veux améliorer</span><textarea name="about" rows="3" maxlength="600" placeholder="Je publie des extraits courts de longues vidéos. Je cherche de meilleures accroches."></textarea></label>
      <div class="checks"><label><input type="checkbox" name="ideas"> Me proposer jusqu’à trois idées par semaine</label></div>
      <p class="tag" id="prj-ai"></p>
      <div class="row end"><button class="btn primary">Enregistrer</button></div></form></details>`;
  document.getElementById('v-gardes').prepend(at);
  const dlg = document.createElement('dialog');
  dlg.id = 'act-dlg';
  dlg.setAttribute('aria-labelledby', 'act-h');
  dlg.innerHTML = `<form class="src-form"><h3 id="act-h">Préparer une action</h3><p class="tag">Un brouillon : Radar n’envoie rien.</p>
    <label class="field"><span>Quoi</span><select name="kind">${Object.entries(KINDS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
    <label class="field"><span data-title></span><input name="title" required maxlength="300" autocomplete="off"></label>
    <label class="field"><span data-note></span><textarea name="note" rows="5" maxlength="2000"></textarea></label>
    <label class="field"><span data-day></span><input name="day" type="date"></label>
    <label class="field"><span>Heure (vide : toute la journée)</span><input name="time" type="time"></label>
    <label class="field"><span>Projet</span><select name="projectId"></select></label>
    <p class="src-error" role="alert" hidden></p>
    <div class="row end"><button type="button" class="btn" data-close>Annuler</button><button class="btn primary">Garder ce brouillon</button></div></form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  const field = (n) => form.elements.namedItem(n);
  const list = at.querySelector('#act-list');
  let state = { projects: [], touches: {}, actions: null, ideas: [] };
  const project = at.querySelector('#prj-form');
  const chosen = () => [...project.querySelectorAll('[name=follows]:checked')].map((c) => c.value);

  /** The people first: they are what a project follows most. */
  function offerFollows(ticked) {
    const all = [...follows()].sort((a, b) => (b.category === 'personne') - (a.category === 'personne') || a.name.localeCompare(b.name, 'fr'));
    at.querySelector('#prj-follows').innerHTML = all.map((f) => `<label><input type="checkbox" name="follows" value="${esc(f.id)}"${ticked.includes(f.id) ? ' checked' : ''}> ${esc(f.name)}</label>`).join('') || '<span class="tag">Ajoute d’abord une personne ou un thème dans l’onglet Suivis.</span>';
  }
  at.querySelector('#prj-box').addEventListener('toggle', () => offerFollows(chosen()));
  let target = null; // {itemId}, or {id} of the action being changed

  const nameOf = (a) => state.projects.find((p) => p.id === a.projectId)?.name;

  function shape() {
    const kind = field('kind').value;
    form.querySelector('[data-title]').textContent = kind === 'message' ? 'Objet' : 'Titre';
    form.querySelector('[data-note]').textContent = kind === 'message' ? 'Message (le lien de l’article est ajouté à la fin)' : 'Note';
    form.querySelector('[data-day]').textContent = kind === 'event' ? 'Jour' : 'Pour le (facultatif)';
    field('day').required = kind === 'event';
    field('day').parentElement.hidden = kind === 'message';
    field('time').parentElement.hidden = kind !== 'event';
  }
  field('kind').addEventListener('change', shape);
  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());

  function open(draft, to) {
    target = to;
    field('projectId').innerHTML = `<option value="">Aucun</option>${state.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}`;
    for (const k of ['kind', 'title', 'note', 'day', 'time', 'projectId']) field(k).value = draft[k] || '';
    form.querySelector('.src-error').hidden = true;
    shape();
    dlg.showModal();
  }

  function render() {
    const card = (a) => {
      const b = (what, label, cls = 'btn') => `<button class="${cls}" data-act="${what}" data-id="${esc(a.id)}">${label}</button>`;
      const title = a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a>` : esc(a.title);
      const go = a.kind === 'event' ? `<a class="btn" href="/api/actions/${esc(a.id)}/event.ics" download="radar.ics">Vers mon agenda</a>` : a.kind === 'message' ? `<a class="btn" href="${esc(mailLink(a))}">Ouvrir dans ma messagerie</a>` : '';
      return `<div class="card action${a.doneAt ? ' seen' : ''}"><span class="dot" style="background:var(--blue)"></span><div><b>${title}</b><small>${esc(actionLine(a, nameOf(a)))}</small></div><div class="row">${a.doneAt ? b('undo', 'À refaire') : `${go}${b('copy', 'Copier')}${b('edit', 'Modifier')}${b('done', 'Fait')}`}${b('drop', 'Supprimer')}</div></div>`;
    };
    const todo = (state.actions || []).filter((a) => !a.doneAt);
    const done = (state.actions || []).filter((a) => a.doneAt);
    list.innerHTML =
      (todo.map(card).join('') || `<div class="empty">${state.actions ? 'Rien à faire : le bouton « Préparer » d’un article met ici une tâche, un rendez-vous ou un message.' : 'Indisponible hors ligne.'}</div>`) +
      (done.length ? `<details class="rel"><summary>Déjà fait (${done.length})</summary>${done.map(card).join('')}</details>` : '');
    const waiting = state.ideas.filter((i) => !i.answer);
    at.querySelector('#idea-list').innerHTML = waiting.length
      ? `<h2>Idées pour tes projets</h2><p class="tag">${esc(ideasLine(state.ideas))}. Écrites par une IA d’après le titre et la légende seulement : ouvre le post avant de décider.</p>${waiting
          .map((i) => `<div class="card action"><span class="dot" style="background:var(--blue)"></span><div><b>${esc(i.title)}</b>${i.test ? `<small>À tester : ${esc(i.test)}</small>` : ''}<small>${esc(state.projects.find((p) => p.id === i.projectId)?.name || '')} · d’après ${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.article)}</a>` : esc(i.article)}</small></div><div class="row"><button class="btn" data-idea="taken" data-id="${esc(i.id)}">Je la prends</button><button class="btn" data-idea="refused" data-id="${esc(i.id)}">Non merci</button></div></div>`)
          .join('')}`
      : '';
    const news = (p) => {
      const list = newsOf(p.id, items(), state.touches);
      const line = (i) => `<li>${/^https?:/i.test(i.url || '') ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>` : esc(i.title)}<small>${esc(follows().find((f) => f.id === i.followId)?.name || '')}</small></li>`;
      return list.length ? `<details class="story"><summary>${plural(list.length, 'nouveauté', 'nouveautés')} en deux semaines</summary><ul>${list.slice(0, NEWS_SHOWN).map(line).join('')}</ul></details>` : '';
    };
    at.querySelector('#prj-list').innerHTML = state.projects
      .map((p) => `<div class="access"><span><b>${esc(p.name)}</b><br><span class="tag">${esc(p.words.join(', '))}${p.ideas ? ' · idées chaque semaine' : ''}</span>${news(p)}</span><span class="row"><button class="btn" data-open-project="${esc(p.id)}" data-name="${esc(p.name)}"${canOpen() ? '' : ' disabled'}>Montrer ailleurs</button><button class="btn" data-prj="edit" data-id="${esc(p.id)}">Modifier</button><button class="btn" data-prj="drop" data-id="${esc(p.id)}" aria-label="Retirer ${esc(p.name)}">Retirer</button></span></div>${accesses(p.id)}`)
      .join('');
  }

  /** Reads all again; the feed's « Touche » lines follow. */
  async function refresh() {
    try {
      const [p, actions, brain, ideas, ai] = await Promise.all([api.projects(), api.actions(), api.brain(), api.ideas(), api.ai()]);
      at.querySelector('#prj-ai').textContent = ai.available ? 'Pour ces idées, Radar envoie à l’IA des résumés le titre et la légende de ce qui touche le projet, et sa description. Rien d’autre.' : 'Ces idées demandent l’IA des résumés, qui n’est pas activée sur ce Radar : lance tools\\settings.ps1 sur le PC.';
      at.querySelector('#prj-names').innerHTML = brain.map((b) => `<option value="${esc(b.id)}">${esc(b.title.slice(0, 90))}</option>`).join('');
      at.querySelector('#prj-brain').hidden = !brain.length;
      state = { ...p, actions, ideas };
    } catch {
      state = { projects: [], touches: {}, actions: null, ideas: [] }; // offline, or an older server
    }
    render();
    changed(state);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('.primary');
    button.disabled = true;
    try {
      const f = Object.fromEntries(new window.FormData(form));
      await (target.id ? api.patchAction(target.id, f) : api.addAction({ ...f, itemId: target.itemId }));
      dlg.close();
      await refresh();
      toast(target.id ? 'Modifié' : 'Brouillon gardé, dans « Gardés »');
    } catch (err) {
      const p = form.querySelector('.src-error');
      p.textContent = err && err.status ? `Refusé : ${err.message}` : 'Hors ligne : réessaie quand la connexion revient';
      p.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  at.querySelector('#prj-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [name, said] = ['name', 'words'].map((n) => e.target.elements.namedItem(n));
    try {
      await api.saveProject({ name: name.value, words: words(said.value), follows: chosen(), about: e.target.elements.namedItem('about').value, ideas: e.target.elements.namedItem('ideas').checked });
      e.target.reset();
      offerFollows([]);
      await refresh();
      const n = Object.values(state.touches).length;
      const m = Object.keys(state.decisions || {}).length;
      toast(n ? `Projet gardé : ${n} article${n > 1 ? 's' : ''} du fil touche${n > 1 ? 'nt' : ''} tes projets${m ? `, dont ${m} avec des décisions à relire` : ''}` : 'Projet gardé');
    } catch (err) {
      failed(err);
    }
  });

  at.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-id]');
    if (!b) return;
    const { id, act, prj, idea } = b.dataset;
    const a = (state.actions || []).find((x) => x.id === id);
    try {
      if (idea) {
        await api.answerIdea(id, idea);
        await refresh();
        return toast(idea === 'taken' ? 'Ajoutée à « À faire »' : 'Écartée');
      }
      if (act === 'edit') return open(a, { id });
      if (act === 'copy') {
        await navigator.clipboard.writeText(actionText(a, nameOf(a)));
        return toast('Copié : colle-le où tu veux');
      }
      if (prj === 'edit') {
        const p = state.projects.find((x) => x.id === id);
        const f = at.querySelector('#prj-form').elements;
        f.namedItem('name').value = p.name;
        f.namedItem('words').value = p.words.join(', ');
        f.namedItem('about').value = p.about || '';
        f.namedItem('ideas').checked = Boolean(p.ideas);
        offerFollows(p.follows || []);
        return f.namedItem('words').focus();
      }
      if (act === 'done' || act === 'undo') await api.patchAction(id, { done: act === 'done' });
      else {
        if (!window.confirm(act ? 'Supprimer cette action ?' : 'Retirer ce projet ? Ses actions restent.')) return;
        await (act ? api.deleteAction(id) : api.deleteProject(id));
      }
      await refresh();
    } catch (err) {
      failed(err);
    }
  });

  return {
    refresh,
    /** Draws again what is known, when the addresses given changed. */
    draw: render,
    /** « Préparer » on an article. */
    async prepare(itemId) {
      try {
        open(await api.draft(itemId), { itemId });
      } catch (err) {
        failed(err);
      }
    },
  };
}
