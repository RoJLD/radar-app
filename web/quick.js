// « Publier » in one go, from a phone first: a few words or a photo, and Radar finds the title, the text and the link.
// What another app shares to Radar (the manifest's share_target, which web/sw.js receives) only fills this box: nothing
// is published without the user's tap.

const MAX_TITLE = 200;
const SHARED = 'radar-shared'; // web/sw.js leaves the shared photos there, for the page to take

const day = (date) => date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** {type, title, body, url} from what was written and how many photos there are: the first line is the title, the rest the text, the only https link the link. */
export function quickFields(said, photo, now = new Date()) {
  let text = said.trim();
  const links = photo ? [] : [...new Set((text.match(/https:\/\/[^\s<>"«»]+/g) || []).map((l) => l.replace(/[.,;:!?]+$/, '')))];
  const url = links.length === 1 ? links[0] : '';
  // a line that is the link alone says nothing more
  if (url) text = text.split('\n').filter((l) => l.trim() !== url).join('\n').trim();
  const [first] = text.split('\n', 1);
  const fields = { type: photo ? 'photo' : 'note', url };
  if (!first) return { ...fields, title: photo ? `Photo${photo > 1 ? 's' : ''} du ${day(now)}` : url && new URL(url).hostname.replace(/^www\./, ''), body: '' };
  const title = first.trim();
  if (title.length <= MAX_TITLE) return { ...fields, title, body: text.slice(first.length).trim() };
  const cut = title.slice(0, MAX_TITLE - 1);
  return { ...fields, title: `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length).trimEnd()}…`, body: text };
}

/** What the page's address says another app shared, or that the home screen's shortcut asks: {text, photo}; null for neither. */
export function sharedWords(search) {
  const p = new URLSearchParams(search);
  if (p.get('v') !== 'publier') return null;
  const parts = ['title', 'text', 'url'].map((k) => (p.get(k) || '').trim()).filter(Boolean);
  // some apps repeat the title or the link in the text
  const text = parts.filter((s, i) => !parts.some((o, j) => j !== i && o.includes(s) && (o !== s || j < i))).join('\n');
  return text || p.has('photo') || p.has('ecrire') ? { text, photo: p.has('photo') } : null;
}

/** The photos another app shared, taken out of where the service worker left them. */
export async function sharedPhotos() {
  if (!('caches' in window)) return [];
  const kept = await (await window.caches.open(SHARED)).matchAll();
  const blobs = await Promise.all(kept.map((r) => r.blob()));
  await window.caches.delete(SHARED);
  return blobs.map((b, i) => new window.File([b], `photo-${i + 1}`, { type: b.type }));
}
