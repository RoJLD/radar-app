// From reading to doing: « Essayer » on a report, the question on its day above the feed, and the balance under the
// reports.
import { esc } from './logic.js';

const OUTCOMES = { worked: 'Ça a marché', partly: 'En partie', failed: 'Ça n’a pas marché' };
const WAIT_DAYS = 14;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const inDays = (n, now = new Date()) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
const dayName = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

/** The trials to ask about: their day came. */
export const toAsk = (trials, now = new Date()) => trials.filter((t) => !t.answeredAt && t.askOn <= iso(now));

const n = (count, one, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;

/** « décembre 2026 : 42 vus, 5 gardés, 3 appliqués (2 actions faites, 1 essai tenté) ». */
export function balanceLine(m) {
  const month = new Date(new Date(m.start).getTime() + 5 * 86400000).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const applied = m.done + m.tried;
  const how = [m.done && n(m.done, 'action faite', 'actions faites'), m.tried && n(m.tried, 'essai tenté', 'essais tentés'), m.worked && `${m.worked} qui ${m.worked > 1 ? 'ont' : 'a'} marché`].filter(Boolean).join(', ');
  return { month, text: `${n(m.seen, 'vu')}, ${n(m.kept, 'gardé')}, ${n(applied, 'appliqué')}${how ? ` (${how})` : ''}` };
}

/** On a report's card: « Essayer », or that it is under way. */
export function trialButton(report, trials) {
  if (!report.content.trial || !trials) return '';
  return trials.some((t) => t.reportId === report.id && t.article === report.content.trial.title) ? '' : `<button class="btn" data-try="${esc(report.id)}">Essayer</button>`;
}

export function setupTrials({ api, toast, failed, changed }) {
  const ask = document.createElement('div');
  document.getElementById('feed').before(ask);
  const at = document.createElement('div');
  at.innerHTML = '<h3 class="group">De la veille à l’action</h3><div id="tr-list"></div><div id="tr-balance"></div>';
  document.getElementById('rp-list').after(at);
  const dlg = document.createElement('dialog');
  dlg.id = 'try-dlg';
  dlg.setAttribute('aria-labelledby', 'try-h');
  dlg.innerHTML = `<form class="src-form"><h3 id="try-h">Une chose à essayer</h3><p class="tag" data-from></p>
    <label class="field"><span>Ce que tu vas essayer avec ton équipe</span><textarea name="title" rows="3" required maxlength="300" placeholder="Ouvrir la prochaine réunion par un tour de table d’une minute"></textarea></label>
    <label class="field"><span>Radar te demande si ça a marché le</span><input name="askOn" type="date" required></label>
    <p class="src-error" role="alert" hidden></p>
    <div class="row end"><button type="button" class="btn" data-close>Annuler</button><button class="btn primary">Je l’essaie</button></div></form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  const field = (name) => form.elements.namedItem(name);
  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  let trials = null;
  let balance = [];
  let reportId = null;

  const from = (t) => `D’après ${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.article)}</a>` : esc(t.article)}`;

  function render() {
    // not drawn again under the user's fingers
    if (!ask.contains(document.activeElement)) {
      const typed = new Map([...ask.querySelectorAll('form')].map((f) => [f.dataset.trial, f.elements.namedItem('lesson').value]));
      ask.innerHTML = toAsk(trials || [])
        .map((t) => `<form class="ask src-form" data-trial="${esc(t.id)}"><b>As-tu essayé : ${esc(t.title)}</b><p class="tag">${from(t)}</p><label class="field"><span>Ce que tu en retiens (facultatif)</span><input name="lesson" maxlength="1000" autocomplete="off" value="${esc(typed.get(t.id) ?? t.lesson ?? '')}"></label><div class="row">${Object.entries(OUTCOMES).map(([k, l]) => `<button class="btn" value="${k}">${l}</button>`).join('')}<button class="btn" value="later">Pas encore</button></div></form>`)
        .join('');
    }
    const drop = (t) => `<button class="btn" data-drop-trial="${esc(t.id)}" aria-label="Supprimer l’essai ${esc(t.title)}">Supprimer</button>`;
    const card = (t) => `<div class="card"><span class="dot" style="background:var(--blue)"></span><div><b>${esc(t.title)}</b><small>${t.outcome ? OUTCOMES[t.outcome] : `Radar te redemande le ${dayName(t.askOn)}`}</small>${t.lesson ? `<small>${esc(t.lesson)}</small>` : ''}<small>${from(t)}</small></div>${drop(t)}</div>`;
    const running = (trials || []).filter((t) => !t.answeredAt);
    const answered = (trials || []).filter((t) => t.answeredAt);
    at.querySelector('#tr-list').innerHTML = !trials
      ? '<div class="empty">Indisponible hors ligne.</div>'
      : (running.map(card).join('') || '<div class="empty">Aucun essai en cours : un rapport en propose un quand un article s’y prête, avec « Essayer ».</div>') + (answered.length ? `<details class="rel"><summary>Déjà essayé (${answered.length})</summary>${answered.map(card).join('')}</details>` : '');
    at.querySelector('#tr-balance').innerHTML = balance.length
      ? `<h3 class="group">Ton bilan</h3>${balance.map(balanceLine).map((m) => `<p><b>${esc(m.month)}</b> : ${esc(m.text)}</p>`).join('')}<p class="tag">D’après tes « Vu », « Garder » et « Fait », et tes réponses. Les « Vu » comptent depuis cette version.</p>`
      : '';
  }

  async function refresh() {
    try {
      [trials, balance] = await Promise.all([api.trials(), api.balance()]);
    } catch {
      trials = null; // offline, or an older server
      balance = [];
    }
    render();
    changed(trials);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const error = form.querySelector('.src-error');
    try {
      await api.addTrial({ reportId, title: field('title').value, askOn: field('askOn').value });
      dlg.close();
      await refresh();
      toast(`C’est noté : on en reparle le ${dayName(field('askOn').value)}`);
    } catch (err) {
      error.textContent = err && err.status ? `Refusé : ${err.message}` : 'Hors ligne : réessaie quand la connexion revient';
      error.hidden = false;
    }
  });

  ask.addEventListener('submit', async (e) => {
    e.preventDefault();
    const how = e.submitter && e.submitter.value;
    if (!how) return;
    try {
      await api.patchTrial(e.target.dataset.trial, { ...(how === 'later' ? { askOn: inDays(WAIT_DAYS / 2) } : { outcome: how }), lesson: e.target.elements.namedItem('lesson').value });
      document.activeElement?.blur();
      await refresh();
      toast(how === 'later' ? 'D’accord, on en reparle dans une semaine' : 'Noté dans ton bilan');
    } catch (err) {
      failed(err);
    }
  });
  // « Entrée » in the text field answers nothing: the browser would press the first button
  ask.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.name === 'lesson') e.preventDefault();
  });

  at.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-drop-trial]');
    if (!b || !window.confirm('Supprimer cet essai ?')) return;
    try {
      await api.deleteTrial(b.dataset.dropTrial);
      await refresh();
    } catch (err) {
      failed(err);
    }
  });

  return {
    refresh,
    /** « Essayer » on a report. */
    open(report) {
      const idea = report.content.trial;
      reportId = report.id;
      form.querySelector('[data-from]').innerHTML = `${from({ article: idea.title, url: idea.url })}${idea.idea ? '<br>Proposé par une IA, à toi de l’ajuster.' : ''}`;
      field('title').value = idea.idea || '';
      field('askOn').value = inDays(WAIT_DAYS);
      field('askOn').min = inDays(1);
      form.querySelector('.src-error').hidden = true;
      dlg.showModal();
    },
  };
}
