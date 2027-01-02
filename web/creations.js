// « Publier »: the user's own channel, what they make and think, written by them. Apart from the watch: no follow, no
// source and no report comes here. All of it is private.
import { esc } from './logic.js';
import { smallPhoto } from './photo.js';

const TYPES = { app: 'Application', code: 'Code', artifact: 'Artefact', note: 'Idée ou avis', photo: 'Photo' };

const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** « Application · Théâtre · 3 janvier 2027 · corrigé le 5 janvier 2027 ». */
export const creationLine = (c) => [TYPES[c.type], c.theme, day(c.createdAt), c.updatedAt && `corrigé le ${day(c.updatedAt)}`].filter(Boolean).join(' · ');

/** The themes already used, each once, for the field to offer. */
export const themesOf = (list) => [...new Set(list.map((c) => c.theme).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));

export function setupCreations({ api, toast, failed, accesses, canOpen, published = () => {} }) {
  const at = document.getElementById('v-publier');
  at.innerHTML = `<h2>Mes publications</h2>
    <p class="tag">Ce que tu fais et ce que tu penses, écrit par toi. Tout est privé, et rien de ta veille n’arrive ici.</p>
    <div class="row"><button class="btn primary" id="cr-new">Publier</button></div>
    <div id="cr-proposals"></div>
    <div id="cr-list" style="margin-top:12px"></div>
    <h3 class="group">Lire cette chaîne dans tes outils</h3>
    <div class="channel"><p class="tag">Une adresse secrète, à garder pour toi, donne ces publications à un lecteur de flux ou à un de tes outils.</p><div id="cr-accesses"></div><div class="row"><button class="btn" id="cr-open">Créer une adresse</button></div></div>`;
  const dlg = document.createElement('dialog');
  dlg.id = 'cr-dlg';
  dlg.setAttribute('aria-labelledby', 'cr-h');
  dlg.innerHTML = `<form class="src-form" id="cr-form"><h3 id="cr-h"></h3>
    <label class="field"><span>Quoi</span><select name="type">${Object.entries(TYPES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
    <label class="field"><span>Titre</span><input name="title" required maxlength="200" autocomplete="off"></label>
    <label class="field" data-photo><span data-photo-label></span><input name="photo" type="file" accept="image/*,.heic,.heif"></label>
    <p class="tag" data-photo>Radar en garde une copie réduite, sans le lieu ni la date de prise de vue. Ton original ne bouge pas.</p>
    <label class="field"><span data-body></span><textarea name="body" rows="5" maxlength="10000"></textarea></label>
    <label class="field"><span data-url></span><input name="url" type="url" maxlength="2000" autocomplete="off" placeholder="https://…"></label>
    <label class="field"><span>Thème (facultatif)</span><input name="theme" maxlength="60" autocomplete="off" list="cr-themes"></label><datalist id="cr-themes"></datalist>
    <p class="src-error" role="alert" hidden></p>
    <div class="row end"><button type="button" class="btn" id="cr-close">Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  const field = (n) => form.elements.namedItem(n);
  let list = null; // null: not read yet, or offline
  let editing = null; // the id of the one being corrected
  let proposal = null; // the reference of the app's proposal the form was filled with

  function shape() {
    const photo = field('type').value === 'photo';
    for (const e of form.querySelectorAll('[data-photo]')) e.hidden = !photo;
    const kept = photo && (list || []).some((c) => c.id === editing && c.photo);
    form.querySelector('[data-photo-label]').textContent = kept ? 'Une autre photo (facultatif)' : 'La photo';
    field('photo').required = photo && !kept;
    form.querySelector('[data-body]').textContent = photo ? 'Quelques lignes (facultatif)' : 'Quelques lignes (facultatif s’il y a un lien)';
    form.querySelector('[data-url]').textContent = photo ? 'Lien vers l’original dans Immich (facultatif)' : 'Lien (facultatif s’il y a un texte)';
  }
  field('type').addEventListener('change', shape);

  function draw() {
    at.querySelector('#cr-list').innerHTML = list?.length
      ? list
          .map((c) => {
            const title = c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.title)}</a>` : esc(c.title);
            return `<div class="card action"><span class="dot" style="background:var(--blue)"></span><div><b>${title}</b>${c.photo ? `<img class="photo" src="/api/creations/${esc(c.id)}/photo?${esc(c.updatedAt || '')}" width="${c.photo.width}" height="${c.photo.height}" alt="${esc(c.title)}" loading="lazy">` : ''}${c.body ? `<p class="said">${esc(c.body)}</p>` : ''}<small>${esc(creationLine(c))}</small></div><div class="row"><button class="btn" data-cr-edit="${esc(c.id)}" aria-label="Corriger ${esc(c.title)}">Corriger</button><button class="btn" data-cr-drop="${esc(c.id)}" aria-label="Retirer ${esc(c.title)}">Retirer</button></div></div>`;
          })
          .join('')
      : `<div class="empty">${list ? 'Rien encore : commence par une chose que tu as faite, avec son lien.' : 'Indisponible hors ligne.'}</div>`;
    at.querySelector('#cr-accesses').innerHTML = accesses();
    at.querySelector('#cr-open').disabled = !canOpen();
  }

  async function refresh() {
    try {
      list = await api.creations();
    } catch {
      list = null; // offline, or an older server
    }
    at.querySelector('#cr-new').disabled = !list;
    draw();
  }

  /** `from`: an app's proposal, {ref, type, title, body, url}, which fills the form and is answered once published. */
  function open(c, from = null) {
    editing = c?.id ?? null;
    proposal = from?.ref ?? null;
    form.reset();
    const filled = c || from;
    for (const k of filled ? ['type', 'title', 'body', 'url', 'theme'] : []) field(k).value = filled[k] || '';
    shape();
    dlg.querySelector('#cr-h').textContent = c ? 'Corriger' : 'Publier dans ma chaîne';
    dlg.querySelector('#cr-themes').innerHTML = themesOf(list || []).map((t) => `<option value="${esc(t)}"></option>`).join('');
    form.querySelector('.src-error').hidden = true;
    dlg.showModal();
  }

  function refuse(text) {
    const p = form.querySelector('.src-error');
    p.textContent = text;
    p.hidden = false;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { photo: file, ...f } = Object.fromEntries(new window.FormData(form));
    const photo = f.type === 'photo';
    if (!photo && !f.body.trim() && !f.url.trim()) return refuse('Ajoute quelques lignes ou un lien.');
    if (f.url.trim() && !(photo ? /^https?:\/\//i : /^https:\/\//i).test(f.url.trim())) return refuse(`Le lien doit commencer par ${photo ? 'http:// ou ' : ''}https://`);
    const button = form.querySelector('.primary');
    button.disabled = true;
    try {
      if (photo && file?.size) {
        try {
          f.photo = await smallPhoto(file);
        } catch {
          return refuse('Cet appareil ne sait pas lire cette photo : choisis un JPEG ou un PNG.');
        }
      }
      if (proposal) f.proposal = proposal;
      await api.saveCreation(editing, f);
      dlg.close();
      await refresh();
      if (proposal) published();
      toast(editing ? 'Corrigé' : 'Publié dans ta chaîne, en privé');
    } catch (err) {
      refuse(err && err.status ? `Refusé : ${err.message}` : 'Hors ligne : réessaie quand la connexion revient');
    } finally {
      button.disabled = false;
    }
  });
  dlg.querySelector('#cr-close').addEventListener('click', () => dlg.close());

  at.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (b?.id === 'cr-new') return open(null);
    if (b?.dataset.crEdit) return open(list.find((c) => c.id === b.dataset.crEdit));
    if (!b?.dataset.crDrop) return;
    if (!window.confirm('Retirer cette publication ? Son contenu est effacé. Un outil qui l’a déjà lue peut en garder une copie.')) return;
    try {
      await api.deleteCreation(b.dataset.crDrop);
      await refresh();
      toast('Retirée');
    } catch (err) {
      failed(err);
    }
  });

  return { refresh, draw, propose: (p) => open(null, p) };
}
