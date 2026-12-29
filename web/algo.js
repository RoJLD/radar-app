// The feed's algorithm, the user's own: a sum of criteria each one can read and set, computed here in the page, so a
// slider moves the feed before anything is saved. It knows what the user follows and what they said on a click
// (« utile », « pas pour moi »); it never counts their time nor their clicks. Tested by tests/algo.test.ts.
import { CATS } from './logic.js';
import { plain, tokens } from './words.js';

/** The criteria, in the order the page shows them (src/core/algorithm.ts checks the same ranges). */
export const CRITERIA = [
  { key: 'urgency', label: 'Urgence', help: 'La suite d’une œuvre d’abord, puis les nouveautés de la semaine.', min: 0, max: 5 },
  { key: 'relevance', label: 'Pertinence', help: 'La note du tri par mots-clés de tes thèmes.', min: 0, max: 5 },
  { key: 'taste', label: 'Mes goûts', help: 'Ce que tes « Utile » et « Pas pour moi » disent d’un suivi, d’une source ou d’un mot des titres.', min: 0, max: 5 },
  { key: 'fresh', label: 'Fraîcheur', help: 'Le plus récent d’abord ; l’effet s’éteint en 30 jours.', min: 0, max: 5 },
  { key: 'length', label: 'Durée des épisodes', help: 'Vers la gauche les courts, vers la droite les longs.', min: -5, max: 5 },
  { key: 'diversity', label: 'Diversité', help: 'Baisse une source déjà présente plus haut.', min: 0, max: 5 },
  { key: 'surprise', label: 'Surprise', help: 'La part du fil réservée à ce que tes goûts ne poussent pas.', min: 0, max: 5 },
];

const profile = (name, urgency, relevance, taste, fresh, length, diversity, surprise) => ({ name, weights: { urgency, relevance, taste, fresh, length, diversity, surprise } });
export const DEFAULT_ALGORITHM = {
  on: false,
  active: 'Équilibré',
  profiles: [profile('Équilibré', 3, 3, 3, 2, 0, 2, 1), profile('Travail', 1, 5, 3, 2, -1, 1, 0), profile('Détente', 4, 0, 4, 1, 2, 2, 1), profile('Surprends-moi', 0, 1, 1, 1, 0, 4, 5)],
  tastes: {},
};

export const activeProfile = (algo) => algo.profiles.find((p) => p.name === algo.active) || algo.profiles[0];

/** The items shown before « Voir la suite »: the feed has an end. */
export const FEED_END = 20;
export const TASTE_MAX = 5;
/**
 * How the tastes are learned. `halfLifeDays`: an answer counts half after that long, so an old taste fades by itself.
 * `words`: how many more « utile » than « pas pour moi » (or the reverse) a title's word needs before it is one.
 */
export const LEARN = { halfLifeDays: 180, words: 2 };

const DAY = 86400000;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const round = (n) => Math.round(n * 10) / 10;
const patterns = new Map(); // one pattern per keyword: a slider asks thousands of times
function has(text, word) {
  if (!patterns.has(word)) patterns.set(word, new RegExp(`(?<![\\p{L}\\p{N}_])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
  return patterns.get(word).test(text);
}

const LENGTH = / · (?:(\d+) h (\d\d)|(\d+) min)$/;
/** An episode's minutes, from its detail (« Show · 1 h 02 »); null for the rest. */
export function minutesOf(item) {
  const m = item.audioUrl ? LENGTH.exec(item.detail || '') : null;
  return m ? (m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2])) : null;
}

/** Who published an item: its detail without an episode's length when it comes from a shared theme, else its follow. */
export const publisherOf = (item, follow) => (follow.category === 'theme' && item.detail ? item.detail.replace(LENGTH, '') : follow.name);

const wordCache = new Map(); // the words of the titles already read
function titleWords(title) {
  if (!wordCache.has(title)) {
    if (wordCache.size > 5000) wordCache.clear();
    const list = tokens(title).filter((t) => !/^\d+$/.test(t.stem));
    const pairs = list.slice(1).map((t, i) => ({ stem: `${list[i].stem} ${t.stem}`, text: `${list[i].text} ${t.text}`, pair: true }));
    wordCache.set(title, [...new Map([...list, ...pairs].map((t) => [t.stem, t])).values()]);
  }
  return wordCache.get(title);
}

/**
 * What a taste may be about, for an item: its follow, its publisher, the theme's keywords in its title; and the title's
 * other words, whose key is `stem:`, a pair of neighbours too (a subject on the rise that the user hid).
 */
export function tasteKeys(item, follow) {
  const keys = [{ key: `follow:${follow.id}`, label: follow.name, about: 'suivi' }];
  const by = publisherOf(item, follow);
  if (by !== follow.name) keys.push({ key: `by:${by}`, label: by, about: 'source' });
  const title = plain(item.title);
  const topics = ((follow.relevance && follow.relevance.topics) || []).filter((word) => has(title, plain(word)));
  for (const word of topics) keys.push({ key: `word:${plain(word)}`, label: word, about: 'mot' });
  for (const t of titleWords(item.title)) if (t.pair || !topics.some((word) => has(plain(t.text), plain(word)))) keys.push({ key: `stem:${t.stem}`, label: t.text, about: 'mot des titres', pair: Boolean(t.pair) });
  return keys;
}

/**
 * What the feed learned: per follow, publisher, keyword and word of the titles, the « utile » less the « pas pour moi »,
 * the old ones for less (LEARN; at most ±5), or the value the user set by hand (`fixed`). Strongest first.
 */
export function tastesOf(items, follows, fixed = {}, now = Date.now()) {
  const byId = new Map(follows.map((f) => [f.id, f]));
  const out = new Map();
  for (const i of items) {
    const f = byId.get(i.followId);
    if (!f) continue;
    if (!i.feedback && !Object.keys(fixed).length) continue;
    const age = Math.max(0, now - Date.parse(i.seenAt || i.publishedAt || i.createdAt)) / DAY;
    for (const k of tasteKeys(i, f)) {
      if (!i.feedback && !(k.key in fixed)) continue;
      const t = out.get(k.key) || { ...k, useful: 0, not: 0, sum: 0 };
      if (i.feedback) {
        t[i.feedback]++;
        t.sum += (i.feedback === 'useful' ? 1 : -1) * 0.5 ** (age / LEARN.halfLifeDays);
      }
      out.set(k.key, t);
    }
  }
  // set by hand on what no title holds any more: still there to be seen, and taken back
  for (const key of Object.keys(fixed)) if (!out.has(key) && !key.startsWith('follow:')) out.set(key, { key, label: key.slice(key.indexOf(':') + 1), about: ABOUT[key.split(':')[0]] || 'mot', useful: 0, not: 0, sum: 0 });
  return [...out.values()]
    .filter((t) => t.key in fixed || !t.key.startsWith('stem:') || (!t.pair && Math.abs(t.useful - t.not) >= LEARN.words))
    .map((t) => {
      const learned = clamp(Math.round(t.sum), -TASTE_MAX, TASTE_MAX) || 0;
      return { ...t, learned, fixed: t.key in fixed, value: t.key in fixed ? fixed[t.key] : learned };
    })
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.label.localeCompare(b.label, 'fr'));
}

const ABOUT = { by: 'source', stem: 'mot des titres' };

const URGENCY = { now: 1, week: 0.5, later: 0 };
const PRIO_WORDS = { now: 'à voir maintenant', week: 'de cette semaine', later: 'peut attendre' };
const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** An item's points, one line per criterion that counts, whatever stands above it. */
function pointsOf(item, follow, w, tastes, now) {
  const why = [];
  const add = (key, share, detail) => {
    const points = round(w[key] * share);
    if (points) why.push({ key, label: CRITERIA.find((c) => c.key === key).label, points, detail });
  };
  add('urgency', URGENCY[item.priority] || 0, PRIO_WORDS[item.priority]);
  if (Number.isInteger(item.score)) add('relevance', clamp(item.score / 10, 0, 1), `note ${item.score} dans « ${follow.name} »`);
  const { mine, sum } = tasteOf(item, follow, tastes);
  add('taste', sum / TASTE_MAX, mine.map((t) => `${t.label} ${signed(t.value)}`).join(', '));
  const age = Math.max(0, (now - Date.parse(item.publishedAt || item.createdAt)) / DAY);
  add('fresh', clamp(1 - age / 30, 0, 1), age < 1 ? 'd’aujourd’hui' : `il y a ${Math.floor(age)} j`);
  const minutes = minutesOf(item);
  if (minutes !== null) add('length', clamp((minutes - 30) / 30, -1, 1), `${minutes} min`);
  return why;
}

/** An item's tastes among those learned (a Map by key), and their sum. */
function tasteOf(item, follow, tastes) {
  const mine = tasteKeys(item, follow).map((k) => tastes.get(k.key)).filter((t) => t && t.value);
  return { mine, sum: clamp(mine.reduce((n, t) => n + t.value, 0), -TASTE_MAX, TASTE_MAX) };
}

/** What the tastes add to an item elsewhere than in the feed (a report): 0 while the algorithm is off. */
export function tasteScorer(items, follows, algo, now = Date.now()) {
  if (!algo || !algo.on) return () => 0;
  const byId = new Map(follows.map((f) => [f.id, f]));
  const tastes = new Map(tastesOf(items, follows, algo.tastes, now).map((t) => [t.key, t]));
  const w = activeProfile(algo).weights.taste / 5;
  return (item) => (byId.has(item.followId) ? round(w * tasteOf(item, byId.get(item.followId), tastes).sum) : 0);
}

/** A subject on the rise the user hid (its key, src/core/signals.ts): their taste for it is the lowest. */
export const HIDDEN = -TASTE_MAX;
export const isHidden = (algo, key) => Boolean(algo) && algo.tastes[`stem:${key}`] === HIDDEN;

const total = (why) => round(why.reduce((n, p) => n + p.points, 0));

/**
 * The items in the algorithm's order: [{item, points, why, surprise}]. One at a time, the one with the most points,
 * less what diversity takes from a publisher already above; and at the surprise's places, one the user's tastes and
 * themes push the least, said so.
 */
export function rank(items, follows, algo, now = Date.now()) {
  const byId = new Map(follows.map((f) => [f.id, f]));
  const w = activeProfile(algo).weights;
  const tastes = new Map(tastesOf(items, follows, algo.tastes, now).map((t) => [t.key, t]));
  const left = items
    .filter((i) => !i.seen && byId.has(i.followId))
    .map((item) => {
      const follow = byId.get(item.followId);
      const why = pointsOf(item, follow, w, tastes, now);
      const pushed = why.filter((p) => p.key === 'taste' || p.key === 'relevance').reduce((n, p) => n + p.points, 0);
      return { item, by: publisherOf(item, follow), why, points: total(why), pushed, fresh: item.publishedAt || item.createdAt };
    });
  const every = w.surprise ? Math.round(10 / w.surprise) : 0; // 1: one in ten; 5: one in two
  const above = new Map();
  const out = [];
  const minus = (x) => round(-Math.min(above.get(x.by) || 0, 4) * w.diversity * 0.4);
  while (left.length) {
    const surprise = every > 0 && (out.length + 1) % every === 0 && left.length > 1;
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      const [a, b] = [left[i], left[best]];
      const by = surprise ? b.pushed - a.pushed || (above.get(b.by) || 0) - (above.get(a.by) || 0) : a.points + minus(a) - (b.points + minus(b));
      if (by > 0 || (by === 0 && a.fresh > b.fresh)) best = i;
    }
    const [x] = left.splice(best, 1);
    const less = minus(x);
    const n = above.get(x.by) || 0;
    const why = less ? [...x.why, { key: 'diversity', label: 'Diversité', points: less, detail: `${x.by} déjà ${n} fois plus haut` }] : x.why;
    above.set(x.by, n + 1);
    out.push({ item: x.item, points: total(why), why, surprise });
  }
  return out;
}

/** « Pourquoi je vois ça ? »: the lines under an item. */
export function whyLines(r, follow) {
  const lines = [`Tu suis « ${follow.name} » (${CATS[follow.category].n.toLowerCase()})`];
  if (r.surprise) lines.push('Place « surprise » : choisi parce que tes goûts ne le poussent pas');
  for (const p of r.why) lines.push(`${p.label} ${signed(p.points)} : ${p.detail}`);
  return lines;
}

/**
 * The proposals (GET /api/suggestions) in the algorithm's order, with their reasons: how much their source recommends
 * them, and with « Mes goûts » what the user thinks of the follows they come from. A disliked follow's go last.
 */
export function rankSuggestions(suggestions, items, follows, algo) {
  const w = activeProfile(algo).weights;
  const byId = new Map(follows.map((f) => [f.id, f]));
  const tastes = new Map(tastesOf(items, follows, algo.tastes).map((t) => [t.key, t]));
  const most = Math.max(1, ...suggestions.map((s) => s.reasons.reduce((n, r) => n + r.strength, 0)));
  return suggestions
    .map((s) => {
      const lines = s.reasons.flatMap((r) => r.why);
      const liked = s.reasons.map((r) => tastes.get(`follow:${r.followId}`)).filter((t) => t && t.value && byId.has(t.key.slice(7)));
      for (const t of liked) lines.push(`Ton goût pour « ${t.label} » : ${signed(t.value)}`);
      const taste = clamp(liked.reduce((n, t) => n + t.value, 0), -TASTE_MAX, TASTE_MAX) / TASTE_MAX;
      return { suggestion: s, lines, points: round((3 * s.reasons.reduce((n, r) => n + r.strength, 0)) / most + w.taste * taste) };
    })
    .sort((a, b) => b.points - a.points);
}

/** The algorithm (its `profiles` are what the page calls « recettes ») with a profile's weight, a taste or a profile changed: a copy, the saved one untouched. */
export const withWeight = (algo, key, value) => ({ ...algo, profiles: algo.profiles.map((p) => (p.name === activeProfile(algo).name ? { ...p, weights: { ...p.weights, [key]: value } } : p)) });
/** The same algorithm, whatever the order of its keys. */
const sameAlgorithm = (a, b) => {
  const flat = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, flat(v[k])])) : Array.isArray(v) ? v.map(flat) : v);
  return JSON.stringify(flat(a)) === JSON.stringify(flat(b));
};

/**
 * Saves the algorithm, one save after the other, each on top of the last. `draft` is what the page shows when it is not
 * what is saved; `tried()` is the draft the person is trying, null when it only waits for an answer.
 * - `all()`: « Enregistrer », the draft as it is;
 * - `alone(change)`: one change kept at once (« Par urgence », a taste, a recipe), without the settings being tried,
 *   which go on being tried. The page changes first, so offline too; refused, the change stays on the page and leaves
 *   with the next one saved;
 * - `cancel()`: « Annuler », back to what is saved: the refused changes are forgotten.
 */
export function algorithmKeeper({ saved, draft, show, save, failed }) {
  let asked = null; // the last algorithm asked to be saved, until its answer
  let refused = []; // the changes the page shows and the server did not take
  let round = 0; // counts « Annuler »: a change asked before it is not sent again
  let turn = Promise.resolve();
  const tried = () => (draft() && !sameAlgorithm(draft(), asked ?? saved()) ? draft() : null);
  const send = (next, change) => {
    asked = next;
    const sent = round;
    turn = turn.then(async () => {
      try {
        await save(next);
        refused = [];
        if (asked === next) asked = null;
        show(draft() && sameAlgorithm(draft(), next) ? null : draft()); // else something is being tried: it goes on
      } catch (err) {
        if (change && sent === round) refused.push(change);
        if (asked === next) asked = null;
        failed(err);
      }
    });
    return turn;
  };
  return {
    tried,
    cancel() {
      refused = [];
      round += 1;
      show(null);
    },
    all: () => (draft() ? send(draft()) : turn),
    alone(change) {
      const trying = tried();
      const next = change(asked ?? refused.reduce((algo, was) => was(algo), saved()));
      show(trying ? change(trying) : next);
      return send(next, change);
    },
  };
}
export function withTaste(algo, key, value) {
  const tastes = { ...algo.tastes };
  if (value === null) delete tastes[key];
  else tastes[key] = clamp(value, -TASTE_MAX, TASTE_MAX);
  return { ...algo, tastes };
}
export function withProfile(algo, name) {
  const n = String(name).trim().slice(0, 40);
  if (!n || algo.profiles.some((p) => p.name === n)) return algo;
  return { ...algo, active: n, profiles: [...algo.profiles, { name: n, weights: { ...activeProfile(algo).weights } }] };
}
export function withoutProfile(algo) {
  const profiles = algo.profiles.filter((p) => p.name !== activeProfile(algo).name);
  return profiles.length ? { ...algo, profiles, active: profiles[0].name } : algo;
}
