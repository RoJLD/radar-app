// « Reprendre des données »: a file chosen, what it would add shown, then added (src/api/import.ts).
import { esc } from './logic.js';

const $ = (id) => document.getElementById(id);
const many = (n, one, more = `${one}s`) => `${n} ${n > 1 ? more : one}`;
const NAMES = 8;

/** What the file brings, line by line. */
export function importLines(r) {
  const names = r.follows.added.slice(0, NAMES).join(', ');
  const rest = r.follows.added.length - NAMES;
  const more = r.more || {};
  return [
    r.follows.added.length && `${many(r.follows.added.length, 'suivi')} : ${names}${rest > 0 ? ` et ${many(rest, 'autre')}` : ''}`,
    r.follows.updated.length && `${many(r.follows.updated.length, 'suivi complété', 'suivis complétés')} : ${r.follows.updated.slice(0, NAMES).join(', ')}`,
    r.sources.added && many(r.sources.added, 'source'),
    r.items.added && many(r.items.added, 'contenu'),
    r.items.marked && `${many(r.items.marked, 'contenu')} à marquer comme vu${r.items.marked > 1 ? 's' : ''}`,
    more.reports && many(more.reports, 'rapport'),
    more.projects && many(more.projects, 'projet'),
    more.actions && many(more.actions, 'chose à faire', 'choses à faire'),
    more.trials && many(more.trials, 'essai'),
    more.ideas && many(more.ideas, 'idée'),
    r.settings && 'tes réglages du fil et tes recettes',
  ].filter(Boolean);
}

export function importView(r) {
  const lines = importLines(r);
  const left = r.refused ? `<p class="tag">${many(r.refused, 'entrée illisible laissée', 'entrées illisibles laissées')} de côté${r.kind === 'opml' ? ' : une adresse que Radar ne lit pas, ou une chaîne YouTube alors qu’aucune clé n’est réglée' : ''}.</p>` : '';
  if (!lines.length) return `<p><b>Rien à ajouter</b> : ton Radar a déjà tout ce que contient ce fichier.</p>${left}`;
  return `<p><b>${r.applied ? 'Ajouté' : 'Ce fichier ajouterait'} :</b></p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${left}`;
}

/** @param {{ api: any, toast: (m: string) => void, done: () => void }} deps */
export function setupImport({ api, toast, done }) {
  let text = null;
  const button = () => $('imp-form').querySelector('[type=submit]');
  const say = (html) => ($('imp-said').innerHTML = html);
  const trouble = (e) => say(`<p>${esc(e.status === 413 ? 'Ce fichier est trop gros pour la page. Sur le PC : pnpm restore -- --from-file, suivi de son nom.' : e.message)}</p>`);

  $('imp-file').addEventListener('change', async () => {
    const file = $('imp-file').files[0];
    text = null;
    button().disabled = true;
    say(file ? '<p>Lecture du fichier…</p>' : '');
    if (!file) return;
    try {
      const read = await file.text();
      const seen = await api.importData(read, false);
      if ($('imp-file').files[0] !== file) return; // another one was chosen meanwhile
      text = read;
      say(importView(seen));
      button().disabled = seen.nothing;
    } catch (e) {
      trouble(e);
    }
  });
  $('imp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (text === null) return;
    button().disabled = true;
    try {
      const r = await api.importData(text, true);
      $('imp-dlg').close();
      toast(r.follows.added.length ? `Repris : ${many(r.follows.added.length, 'suivi')} et ${many(r.items.added, 'contenu')}` : 'Données reprises');
      done();
    } catch (err) {
      trouble(err);
      button().disabled = false;
    }
  });
  $('imp-close').addEventListener('click', () => $('imp-dlg').close());

  return {
    open() {
      text = null;
      $('imp-form').reset();
      button().disabled = true;
      say('');
      $('imp-dlg').showModal();
    },
  };
}
