// « Publier »: the user's own channel, what they make and think, written by them. Apart from the watch: no follow, no
// source and no report comes here. All of it is private.
import { esc } from './logic.js';
import { WRITTEN } from './api.js';
import { smallPhoto } from './photo.js';
import { setupYear, TYPES } from './year.js';
import { quickFields, sharedPhotos, sharedWords } from './quick.js';

export const MAX_PHOTOS = 10; // as the server's (src/core/creations.ts)

const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** « Application · Théâtre · 3 janvier 2027 · corrigé le 5 janvier 2027 ». */
export const creationLine = (c) => [TYPES[c.type], c.theme, day(c.createdAt), c.updatedAt && `corrigé le ${day(c.updatedAt)}`].filter(Boolean).join(' · ');

/** « Brouillon · Idée ou avis · écrit le 3 janvier 2027 ». */
export const draftLine = (c) => ['Brouillon', TYPES[c.type], c.theme, `écrit le ${day(c.updatedAt || c.createdAt)}`].filter(Boolean).join(' · ');

const fold = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/’/g, "'").toLowerCase();

/** The publications that hold every word asked, in any field, the accents and the case aside. */
export function searched(list, asked) {
  const words = fold(asked).split(/\s+/).filter(Boolean);
  return list.filter((c) => {
    const text = fold([c.title, c.body, c.url, creationLine(c)].filter(Boolean).join(' '));
    return words.every((w) => text.includes(w));
  });
}

/** What names a draft, which may have no title yet. */
export const draftName = (c) => c.title || c.body.split('\n', 1)[0].slice(0, 80) || c.url || 'Sans titre';

/** The themes already used, each once, for the field to offer. */
export const themesOf = (list) => [...new Set(list.map((c) => c.theme).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));

export function setupCreations({ api, toast, failed, accesses, canOpen, published = () => {} }) {
  const at = document.getElementById('v-publier');
  at.innerHTML = `<h2>Mes publications</h2>
    <p class="tag">Ce que tu fais et ce que tu penses, écrit par toi. Tout est privé, et rien de ta veille n’arrive ici.</p>
    <form class="src-form quick" id="cr-quick">
      <label class="field"><span>Qu’as-tu fait ou pensé ?</span><textarea name="said" rows="3" maxlength="10000" placeholder="La première ligne sert de titre."></textarea></label>
      <label class="field"><span>Des photos (facultatif)</span><input name="photo" type="file" multiple accept="image/*,.heic,.heif"></label>
      <p class="src-error" role="alert" hidden></p>
      <div class="row"><button class="btn primary">Publier</button><button type="button" class="btn" id="cr-keep">Garder en brouillon</button><button type="button" class="btn" id="cr-new">Plus de détails</button></div>
    </form>
    <div id="cr-drafts"></div>
    <div id="cr-proposals"></div>
    <div class="row find" id="cr-find" hidden><input id="cr-q" type="search" maxlength="200" autocomplete="off" placeholder="Chercher dans mes publications" aria-label="Chercher dans mes publications"><button class="btn" id="cr-year">Mon année</button></div>
    <p class="tag" id="cr-found" role="status"></p>
    <div id="cr-list"></div>
    <h3 class="group">Lire cette chaîne dans tes outils</h3>
    <div class="channel"><p class="tag">Une adresse secrète, à garder pour toi, donne ces publications à un lecteur de flux ou à un de tes outils.</p><div id="cr-accesses"></div><div class="row"><button class="btn" id="cr-open">Créer une adresse</button></div></div>`;
  const dlg = document.createElement('dialog');
  dlg.id = 'cr-dlg';
  dlg.setAttribute('aria-labelledby', 'cr-h');
  dlg.innerHTML = `<form class="src-form" id="cr-form"><h3 id="cr-h"></h3>
    <label class="field"><span>Quoi</span><select name="type">${Object.entries(TYPES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
    <label class="field"><span>Titre</span><input name="title" required maxlength="200" autocomplete="off"></label>
    <label class="field" data-photo><span data-photo-label></span><input name="photo" type="file" multiple accept="image/*,.heic,.heif"></label>
    <div class="album" id="cr-kept" data-photo></div>
    <p class="tag" data-photo>Radar garde une copie réduite de chaque photo, sans le lieu ni la date de prise de vue. Tes originaux ne bougent pas.</p>
    <label class="field"><span data-body></span><textarea name="body" rows="5" maxlength="10000"></textarea></label>
    <label class="field"><span data-url></span><input name="url" type="url" maxlength="2000" autocomplete="off" placeholder="https://…"></label>
    <label class="field"><span>Thème (facultatif)</span><input name="theme" maxlength="60" autocomplete="off" list="cr-themes"></label><datalist id="cr-themes"></datalist>
    <p class="src-error" role="alert" hidden></p>
    <div class="row end"><button type="button" class="btn" id="cr-close">Annuler</button><button type="button" class="btn" id="cr-draft">Garder en brouillon</button><button class="btn primary" id="cr-save"></button></div></form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  const field = (n) => form.elements.namedItem(n);
  const quick = at.querySelector('#cr-quick');
  const said = quick.elements.namedItem('said');
  const quickPhoto = quick.elements.namedItem('photo');
  let list = null; // null: not read yet, or offline
  let drafts = [];
  let kept = []; // the places of the photos that stay in the publication being corrected
  let editing = null; // the id of the one being corrected, or of the draft taken up
  let proposal = null; // the reference of the app's proposal the form was filled with

  function shape() {
    const photo = field('type').value === 'photo';
    for (const e of form.querySelectorAll('[data-photo]')) e.hidden = !photo;
    form.querySelector('[data-photo-label]').textContent = kept.length ? 'Ajouter des photos (facultatif)' : 'La photo, ou plusieurs';
    field('photo').required = photo && !kept.length;
    const c = [...(list || []), ...drafts].find((x) => x.id === editing);
    form.querySelector('#cr-kept').innerHTML = c ? kept.map((place) => `<figure>${photoAt(c, place, `Photo ${place + 1}`)}<button type="button" class="btn" data-cr-unphoto="${place}" aria-label="Retirer la photo ${place + 1}">Retirer</button></figure>`).join('') : '';
    form.querySelector('[data-body]').textContent = photo ? 'Quelques lignes (facultatif)' : field('type').value === 'note' ? 'Quelques lignes (facultatif)' : 'Quelques lignes (facultatif s’il y a un lien)';
    form.querySelector('[data-url]').textContent = photo ? 'Lien vers l’original dans Immich (facultatif)' : field('type').value === 'note' ? 'Lien (facultatif)' : 'Lien (facultatif s’il y a un texte)';
  }
  field('type').addEventListener('change', shape);

  const addressOf = (c, place) => `/api/creations/${esc(c.id)}/photo?place=${place}&${esc(c.updatedAt || '')}`;
  const photoAt = (c, place, name) => `<img class="photo" src="${addressOf(c, place)}" width="${c.photos[place].width}" height="${c.photos[place].height}" alt="${esc(name)}" loading="lazy">`;
  /** One photo whole, or an album of small ones, each opening whole. */
  const photosOf = (c, name) =>
    c.photos.length > 1
      ? `<div class="album">${c.photos.map((_, i) => `<a href="${addressOf(c, i)}" target="_blank" rel="noopener">${photoAt(c, i, `${name} (${i + 1} sur ${c.photos.length})`)}</a>`).join('')}</div>`
      : c.photos.length ? photoAt(c, 0, name) : '';

  function draw() {
    at.querySelector('#cr-drafts').innerHTML = drafts.length
      ? `<h3 class="group">Brouillons</h3>${drafts
          .map((c) => {
            const name = draftName(c);
            return `<div class="card action"><span class="dot" style="background:var(--mute)"></span><div><b>${esc(name)}</b>${photosOf(c, name)}${c.body && c.body !== name ? `<p class="said">${esc(c.body)}</p>` : ''}<small>${esc(draftLine(c))}</small></div><div class="row"><button class="btn primary" data-cr-resume="${esc(c.id)}" aria-label="Reprendre ${esc(name)}">Reprendre</button><button class="btn" data-cr-discard="${esc(c.id)}" aria-label="Supprimer ${esc(name)}">Supprimer</button></div></div>`;
          })
          .join('')}<h3 class="group">Publiées</h3>`
      : '';
    const q = at.querySelector('#cr-q').value.trim();
    const shown = searched(list || [], q);
    at.querySelector('#cr-find').hidden = !list?.length;
    at.querySelector('#cr-found').textContent = q && list?.length ? `${shown.length || 'Aucune'} publication${shown.length > 1 ? 's' : ''} pour « ${q} »` : '';
    at.querySelector('#cr-list').innerHTML = list?.length
      ? shown
          .map((c) => {
            const title = c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.title)}</a>` : esc(c.title);
            return `<div class="card action"><span class="dot" style="background:var(--blue)"></span><div><b>${title}</b>${photosOf(c, c.title)}${c.body ? `<p class="said">${esc(c.body)}</p>` : ''}<small>${esc(creationLine(c))}</small></div><div class="row"><button class="btn" data-cr-edit="${esc(c.id)}" aria-label="Corriger ${esc(c.title)}">Corriger</button><button class="btn" data-cr-drop="${esc(c.id)}" aria-label="Retirer ${esc(c.title)}">Retirer</button></div></div>`;
          })
          .join('')
      : `<div class="empty">${list ? 'Rien encore : écris une ligne au-dessus, ou choisis une photo.' : 'Indisponible hors ligne.'}</div>`;
    at.querySelector('#cr-accesses').innerHTML = accesses();
    at.querySelector('#cr-open').disabled = !canOpen();
  }

  async function refresh() {
    try {
      [list, drafts] = await Promise.all([api.creations(), api.creationDrafts()]);
    } catch {
      list = null; // offline, or an older server
      drafts = [];
    }
    for (const b of quick.querySelectorAll('button')) b.disabled = !list;
    draw();
  }

  /** `from`: an app's proposal, {ref, type, title, body, url}, which fills the form and is answered once kept; or the quick words. */
  function open(c, from = null) {
    const published = Boolean(c && list.includes(c));
    editing = c?.id ?? null;
    kept = (c?.photos || []).map((_, place) => place);
    proposal = from?.ref ?? null;
    fromQuick = false;
    form.reset();
    const filled = c || from;
    for (const k of filled ? ['type', 'title', 'body', 'url', 'theme'] : []) field(k).value = filled[k] || '';
    shape();
    dlg.querySelector('#cr-h').textContent = published ? 'Corriger' : 'Publier dans ma chaîne';
    dlg.querySelector('#cr-save').textContent = published ? 'Enregistrer' : 'Publier';
    dlg.querySelector('#cr-draft').hidden = published;
    dlg.querySelector('#cr-themes').innerHTML = themesOf(list || []).map((t) => `<option value="${esc(t)}"></option>`).join('');
    form.querySelector('.src-error').hidden = true;
    dlg.showModal();
  }

  function refuse(on, text) {
    const p = on.querySelector('.src-error');
    p.textContent = text;
    p.hidden = false;
  }

  /** Sends one form, `f` being its fields, `files` its new photos and `stay` the places of those it keeps; true once it is kept. */
  async function send(on, id, f, files, { draft = false, ref = null, stay = [] } = {}) {
    const photo = f.type === 'photo';
    on.querySelector('.src-error').hidden = true;
    if (draft ? !f.title.trim() && !f.body.trim() && !f.url.trim() && !(photo && files.length + stay.length) : f.type !== 'note' && !photo && !f.body.trim() && !f.url.trim()) {
      refuse(on, draft ? 'Ce brouillon est vide : écris au moins un mot.' : 'Ajoute quelques lignes ou un lien.');
      return false;
    }
    if (f.url.trim() && !(photo ? /^https?:\/\//i : /^https:\/\//i).test(f.url.trim())) {
      refuse(on, `Le lien doit commencer par ${photo ? 'http:// ou ' : ''}https://`);
      return false;
    }
    if (photo && files.length + stay.length > MAX_PHOTOS) {
      refuse(on, `${MAX_PHOTOS} photos au plus dans une publication.`);
      return false;
    }
    const buttons = [...on.querySelectorAll('button')].filter((b) => !b.disabled && b.id !== 'cr-close');
    for (const b of buttons) b.disabled = true;
    try {
      const body = { ...f, ...(draft && { draft }), ...(ref && { proposal: ref }) };
      if (photo) {
        try {
          body.photos = [...stay];
          for (const file of files) body.photos.push(await smallPhoto(file)); // one at a time: a phone has little memory
        } catch {
          refuse(on, 'Cet appareil ne sait pas lire une de ces photos : choisis un JPEG ou un PNG.');
          return false;
        }
      }
      await api.saveCreation(id, body);
      return true;
    } catch (err) {
      refuse(on, err && err.status ? `Refusé : ${err.message}` : 'Hors ligne : réessaie quand la connexion revient');
      return false;
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  }

  const DONE = { draft: 'Gardé en brouillon', published: 'Publié dans ta chaîne, en privé', corrected: 'Corrigé' };
  let fromQuick = false; // the form was opened with the quick words, which go once it is kept

  async function save(draft) {
    const f = Object.fromEntries(new window.FormData(form));
    delete f.photo;
    const corrected = (list || []).some((c) => c.id === editing);
    const ref = proposal;
    if (!(await send(form, editing, f, [...field('photo').files], { draft, ref, stay: kept }))) return;
    if (fromQuick) clearQuick();
    dlg.close();
    await refresh();
    if (ref) published();
    toast(DONE[draft ? 'draft' : corrected ? 'corrected' : 'published']);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void save(false);
  });
  dlg.querySelector('#cr-draft').addEventListener('click', () => void save(true));

  // --- the quick words, kept on this device while they are written: a phone that closes the page loses nothing ---
  const keepWords = () => {
    try {
      if (said.value) window.localStorage.setItem(WRITTEN, said.value);
      else window.localStorage.removeItem(WRITTEN);
    } catch {
      /* storage full or refused: the words stay in the page */
    }
  };
  function clearQuick() {
    quick.reset();
    keepWords();
  }
  said.addEventListener('input', keepWords);

  async function saveQuick(draft) {
    const files = [...quickPhoto.files];
    if (!said.value.trim() && !files.length) return refuse(quick, 'Écris une ligne, ou choisis une photo.');
    if (!(await send(quick, null, quickFields(said.value, files.length), files, { draft }))) return;
    clearQuick();
    await refresh();
    toast(DONE[draft ? 'draft' : 'published']);
  }
  quick.addEventListener('submit', (e) => {
    e.preventDefault();
    void saveQuick(false);
  });

  try {
    said.value = window.localStorage.getItem(WRITTEN) || '';
  } catch {
    /* nothing kept */
  }
  function write(words) {
    if (words) said.value = [said.value, words].filter(Boolean).join('\n\n');
    keepWords();
    said.focus();
  }
  const shared = sharedWords(window.location.search);
  if (shared) {
    window.history.replaceState(null, '', '/?v=publier');
    if (shared.photo)
      sharedPhotos()
        .then((photos) => {
          const files = new window.DataTransfer();
          for (const photo of photos) files.items.add(photo);
          quickPhoto.files = files.files;
        })
        .catch(() => refuse(quick, 'La photo partagée n’est pas arrivée : choisis-la ici.'));
    write(shared.text);
  }

  dlg.querySelector('#cr-close').addEventListener('click', () => dlg.close());

  dlg.querySelector('#cr-kept').addEventListener('click', (e) => {
    const { crUnphoto } = e.target.closest('button')?.dataset ?? {};
    if (!crUnphoto) return;
    kept = kept.filter((place) => place !== Number(crUnphoto)); // gone once the form is saved
    shape();
  });
  at.querySelector('#cr-q').addEventListener('input', draw);
  const year = setupYear({ photoAt });

  at.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (b?.id === 'cr-year') return year.open(list);
    if (b?.id === 'cr-keep') return saveQuick(true);
    if (b?.id === 'cr-new') {
      const { files } = quickPhoto;
      const some = said.value.trim() || files.length;
      open(null, some ? quickFields(said.value, files.length) : null);
      if (files.length) field('photo').files = quickPhoto.files;
      fromQuick = Boolean(some);
      return;
    }
    if (b?.dataset.crResume) return open(drafts.find((c) => c.id === b.dataset.crResume));
    if (b?.dataset.crDiscard) {
      if (!window.confirm('Supprimer ce brouillon ? Il n’en restera rien.')) return;
      try {
        await api.deleteCreation(b.dataset.crDiscard);
        await refresh();
        toast('Brouillon supprimé');
      } catch (err) {
        failed(err);
      }
      return;
    }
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

  return { refresh, draw, propose: (p) => open(null, p), write };
}
