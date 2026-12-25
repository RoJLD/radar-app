// The feed's algorithm, the user's own: a sum of criteria each one can read and set, computed here in the page, so a
// slider moves the feed before anything is saved. It knows what the user follows and what they said on a click
// (« utile », « pas pour moi »); it never counts their time nor their clicks. Tested by tests/algo.test.ts.
import { CATS } from './logic.js';

/** The criteria, in the order the page shows them (src/core/algorithm.ts checks the same ranges). */
export const CRITERIA = [
  { key: 'urgency', label: 'Urgence', help: 'La suite d’une œuvre d’abord, puis les nouveautés de la semaine.', min: 0, max: 5 },
  { key: 'relevance', label: 'Pertinence', help: 'La note du tri par mots-clés de tes thèmes.', min: 0, max: 5 },
  { key: 'taste', label: 'Mes goûts', help: 'Ce que tes « Utile » et « Pas pour moi » disent d’un suivi, d’une source ou d’un mot.', min: 0, max: 5 },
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

const DAY = 86400000;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const round = (n) => Math.round(n * 10) / 10;
const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'");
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

/** What a taste may be about, for an item: its follow, its publisher, the theme's keywords in its title. */
export function tasteKeys(item, follow) {
  const keys = [{ key: `follow:${follow.id}`, label: follow.name, about: 'suivi' }];
  const by = publisherOf(item, follow);
  if (by !== follow.name) keys.push({ key: `by:${by}`, label: by, about: 'source' });
  const title = plain(item.title);
  for (const word of (follow.relevance && follow.relevance.topics) || []) if (has(title, plain(word))) keys.push({ key: `word:${plain(word)}`, label: word, about: 'mot' });
  return keys;
}

/**
 * What the feed learned: per follow, publisher and keyword, the « utile » less the « pas pour moi » (at most ±5), or
 * the value the user set by hand (`fixed`). Strongest first.
 */
export function tastesOf(items, follows, fixed = {}) {
  const byId = new Map(follows.map((f) => [f.id, f]));
  const out = new Map();
  for (const i of items) {
    const f = byId.get(i.followId);
    if (!f) continue;
    for (const k of tasteKeys(i, f)) {
      if (!i.feedback && !(k.key in fixed)) continue;
      const t = out.get(k.key) || { ...k, useful: 0, not: 0 };
      if (i.feedback) t[i.feedback]++;
      out.set(k.key, t);
    }
  }
  return [...out.values()]
    .map((t) => {
      const learned = clamp(t.useful - t.not, -TASTE_MAX, TASTE_MAX);
      return { ...t, learned, fixed: t.key in fixed, value: t.key in fixed ? fixed[t.key] : learned };
    })
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.label.localeCompare(b.label, 'fr'));
}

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
  const mine = tasteKeys(item, follow).map((k) => tastes.get(k.key)).filter((t) => t && t.value);
  const sum = clamp(mine.reduce((n, t) => n + t.value, 0), -TASTE_MAX, TASTE_MAX);
  add('taste', sum / TASTE_MAX, mine.map((t) => `${t.label} ${signed(t.value)}`).join(', '));
  const age = Math.max(0, (now - Date.parse(item.publishedAt || item.createdAt)) / DAY);
  add('fresh', clamp(1 - age / 30, 0, 1), age < 1 ? 'd’aujourd’hui' : `il y a ${Math.floor(age)} j`);
  const minutes = minutesOf(item);
  if (minutes !== null) add('length', clamp((minutes - 30) / 30, -1, 1), `${minutes} min`);
  return why;
}

const total = (why) => round(why.reduce((n, p) => n + p.points, 0));

/**
 * The items in the algorithm's order: [{item, points, why, surprise}]. One at a time, the one with the most points,
 * less what diversity takes from a publisher already above; and at the surprise's places, one the user's tastes and
 * themes push the least, said so.
 */
export function rank(items, follows, algo, now = Date.now()) {
  const byId = new Map(follows.map((f) => [f.id, f]));
  const w = activeProfile(algo).weights;
  const tastes = new Map(tastesOf(items, follows, algo.tastes).map((t) => [t.key, t]));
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
