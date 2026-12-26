// « Vidéos à voir », in the Gardés tab: the videos not seen yet, from the channels followed and the links kept, those
// that fit the time one has first in line. Pure but for setupVideos, that app.js refreshes.
import { esc } from './logic.js';

const SITES = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|arte\.tv)$/i;
const SOURCES = new Set(['youtube', 'peertube']);
export const TIMES = [
  { id: '0', label: 'Toutes', max: Infinity },
  { id: '10', label: '10 min', max: 10 },
  { id: '30', label: '30 min', max: 30 },
  { id: '60', label: '1 h', max: 60 },
];
const SHOWN = 10;

/** Whether an item is a video: its source says so, or it is a link to a video site. */
export function isVideo(item) {
  if (SOURCES.has(item.source) || item.minutes) return true;
  try {
    return item.source === 'link' && SITES.test(new URL(item.url).hostname);
  } catch {
    return false;
  }
}

/**
 * The videos to see within `max` minutes: the ones kept first, then the newest. With a limit, a video whose length is
 * not known is left out, and counted.
 */
export function videosView(items, follows, max = Infinity) {
  const known = new Set(follows.map((f) => f.id));
  const all = items.filter((i) => !i.seen && known.has(i.followId) && isVideo(i));
  const when = (i) => i.publishedAt || i.createdAt || '';
  const list = all.filter((i) => max === Infinity || (i.minutes && i.minutes <= max)).sort((a, b) => Number(Boolean(b.savedAt)) - Number(Boolean(a.savedAt)) || when(b).localeCompare(when(a)));
  return { total: all.length, list, unknown: max === Infinity ? 0 : all.filter((i) => !i.minutes).length };
}

export function setupVideos({ card, items, follows }) {
  const box = document.createElement('section');
  document.getElementById('lib').after(box);
  let time = TIMES[0];
  let all = false;
  const render = () => {
    const v = videosView(items(), follows(), time.max);
    box.hidden = !v.total;
    if (!v.total) return;
    const shown = all ? v.list : v.list.slice(0, SHOWN);
    const more = v.list.length - shown.length;
    box.innerHTML =
      `<h3 class="group">Vidéos à voir</h3><div class="chips" role="group" aria-label="Le temps que tu as">${TIMES.map((t) => `<button class="chip" data-video-time="${t.id}" aria-pressed="${t === time}">${esc(t.label)}</button>`).join('')}</div>` +
      (shown.map((i) => card(i)).join('') || '<div class="empty">Aucune vidéo aussi courte.</div>') +
      (more > 0 ? `<button class="btn" data-video-more>Voir la suite (${more})</button>` : '') +
      (v.unknown ? `<p class="tag">${v.unknown > 1 ? `${v.unknown} vidéos dont la durée n’est pas connue sont` : 'Une vidéo dont la durée n’est pas connue est'} dans « Toutes ».</p>` : '');
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.videoTime) {
      time = TIMES.find((t) => t.id === b.dataset.videoTime);
      all = false;
    } else if ('videoMore' in b.dataset) all = true;
    else return;
    render();
  });
  return { render };
}
