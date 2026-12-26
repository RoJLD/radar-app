// One fact, several publishers (GET /api/stories): the feed shows one card for it, with the others folded under.
import { esc } from './logic.js';

/**
 * A feed's entries with each story once, on its first entry: [{entry, story}], `story` {others, publishers, disputed, figures}
 * or null. `all` are the user's items, `itemOf` gives an entry's item.
 */
export function foldStories(entries, stories, all, itemOf = (x) => x) {
  const of = new Map(stories.flatMap((s) => s.ids.map((id) => [id, s])));
  const byId = new Map(all.map((i) => [i.id, i]));
  const told = new Set();
  const out = [];
  for (const entry of entries) {
    const id = itemOf(entry).id;
    const s = of.get(id);
    if (s && told.has(s)) continue;
    if (s) told.add(s);
    const others = s ? s.ids.filter((x) => x !== id && byId.has(x)).map((x) => byId.get(x)) : [];
    out.push({ entry, story: others.length ? { others, publishers: s.publishers, disputed: s.disputed, figures: s.figures || [] } : null });
  }
  return out;
}

/** Under a card's title: how many publishers tell it, and the other articles once opened. */
export function storyLine(story) {
  if (!story) return '';
  const list = story.others.map((i) => `<li>${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>` : esc(i.title)}<small>${esc(i.detail)}</small></li>`).join('');
  return `<details class="story"><summary>${story.publishers.length} médias en parlent${story.disputed ? ' · un titre évoque un démenti ou un désaccord' : ''}${story.figures && story.figures.length ? ' · les chiffres diffèrent' : ''}</summary>${(story.figures || []).map((l) => `<p class="tag">${esc(l)}</p>`).join('')}<ul>${list}</ul></details>`;
}
