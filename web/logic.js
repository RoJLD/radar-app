// Radar's page logic without the DOM: what the feed, the follows and the digest show. Tested by tests/web.test.ts.

export const CATS = {
  oeuvre: { n: 'Œuvres', c: 'var(--blue)', hex: '#4d8bff' },
  personne: { n: 'Personnes', c: 'var(--red)', hex: '#ff5a52' },
  lieu: { n: 'Lieux', c: 'var(--amber)', hex: '#ffb400' },
  theme: { n: 'Thèmes', c: 'var(--green)', hex: '#2fd38a' },
};
export const PRIO = { now: 'Maintenant', week: 'Cette semaine', later: 'Peut attendre' };
export const PRIO_ORDER = ['now', 'week', 'later'];

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The reward mode's lock (SPEC §5.5). With the App Focus bridge on and a server that reads the hub's bus, a completed
 * App Focus session opens the feed (`reward` is GET /api/reward); otherwise the page's own 25-minute Pomodoro does,
 * as before. `skipped`: « Débloquer » pressed on this page. {locked, mode: 'off'|'focus'|'local', note}.
 */
export function rewardLock(settings, reward, skipped) {
  if (!settings || !settings.reward) return { locked: false, mode: 'off', note: '' };
  const bridge = reward && reward.bridge;
  if (settings.focusBridge && bridge && bridge.available) {
    return { locked: !skipped && !reward.unlocked, mode: 'focus', note: bridge.connected ? '' : 'Le bus du hub ne répond pas : reconnexion en cours.' };
  }
  const why = bridge ? bridge.why : 'serveur injoignable';
  return { locked: !skipped, mode: 'local', note: settings.focusBridge ? `Pont App Focus indisponible (${why}) : le minuteur de la page prend le relais.` : '' };
}

/** The follows « À voir » (status `watchlist`, not started yet), oldest first: the order the reward suggests them in. */
export function watchlist(follows) {
  return follows.filter((f) => f.status === 'watchlist').sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

/** The follows being followed (everything but « À voir »). */
export const following = (follows) => follows.filter((f) => f.status !== 'watchlist');

/**
 * Whether a session earned the reward (ADR « Radar's watchlist »): with the bridge, a completed App Focus session's
 * unlock lasting; with the page's timer, its 25 minutes run to their end (`timerDone`). « Débloquer » earns nothing.
 */
export function rewardEarned(settings, reward, timerDone) {
  const lock = rewardLock(settings, reward, false);
  if (lock.mode === 'off') return false;
  return lock.mode === 'focus' ? !lock.locked : Boolean(timerDone);
}

/**
 * The « À voir » entry the reward suggests: the one shown (`currentId`) while it is still « À voir », else the oldest;
 * `next` (« Autre ») moves to the one after it, back to the oldest after the last. Null with an empty watchlist.
 */
export function rewardPick(follows, currentId, next = false) {
  const list = watchlist(follows);
  if (!list.length) return null;
  const i = list.findIndex((f) => f.id === currentId);
  if (i < 0) return list[0];
  return next ? list[(i + 1) % list.length] : list[i];
}

export const fmtClock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

const followIndex = (follows) => new Map(follows.map((f) => [f.id, f]));

/** The unseen items whose follow still exists. */
export function unseen(items, follows) {
  const byId = followIndex(follows);
  return items.filter((i) => !i.seen && byId.has(i.followId));
}

/**
 * The feed for a filter ('all' or a category): the unseen items grouped by priority (now, week, later), then the
 * seen ones; groups without items are left out.
 */
export function feedView(items, follows, filter) {
  const byId = followIndex(follows);
  const list = items.filter((i) => {
    const f = byId.get(i.followId);
    return f && (filter === 'all' || f.category === filter);
  });
  const groups = PRIO_ORDER.map((p) => ({ priority: p, label: PRIO[p], items: list.filter((i) => !i.seen && i.priority === p) })).filter(
    (g) => g.items.length,
  );
  return { groups, seen: list.filter((i) => i.seen), empty: list.length === 0, allSeen: list.length > 0 && !groups.length };
}

/** « 45 min », « 1 h 05 ». */
export const lasts = (minutes) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`);

/** An item's small line: its detail, else its follow; then its relevance when its follow sorts by it. */
export function itemLine(item, follow) {
  const line = [item.detail || `${follow.name} · ${follow.kind || CATS[follow.category].n}`, item.minutes && lasts(item.minutes)].filter(Boolean).join(' · ');
  return Number.isInteger(item.score) ? `${line} · pertinence ${item.score}` : line;
}

/** The ready-made themes still to add (GET /api/packs): those the user does not follow, the trades apart (start.js). */
export const packsToAdd = (packs, follows) => (packs || []).filter((p) => !p.trade && !follows.some((f) => f.category === 'theme' && f.name === p.name));

/** Keywords typed in one field, separated by commas or lines. */
export const keywordsOf = (text) => [...new Set(String(text).split(/[,\n]/).map((w) => w.trim()).filter(Boolean))];

/** A follow's sort by relevance as its form shows it, and the body the form gives back (PATCH /api/follows/:id). */
export function relevanceForm(r) {
  const list = (l) => (l || []).join(', ');
  return { topics: list(r && r.topics), context: list(r && r.context), excluded: list(r && r.excluded), minimum: String(r ? r.minimum : 4) };
}
export function relevanceBody(v) {
  return { topics: keywordsOf(v.topics), context: keywordsOf(v.context), excluded: keywordsOf(v.excluded), minimum: Number(v.minimum) };
}

const EVERY = { weekly: 'chaque semaine', monthly: 'chaque mois' };
/** The report's choice as the form shows it. */
export const reportEvery = (f) => (f.report ? f.report.every : 'off');

/** The library: the items kept, newest kept first, those whose title or source has every word asked. */
export function libraryView(items, follows, query = '') {
  const flat = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const words = flat(query).split(/\s+/).filter(Boolean);
  const byId = followIndex(follows);
  return items
    .filter((i) => i.savedAt && byId.has(i.followId))
    .filter((i) => {
      const text = flat(`${i.title} ${i.detail} ${byId.get(i.followId).name}`);
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
}

/** A report in the list: its follow, its period, how much it holds. */
export function reportLine(r) {
  const o = { timeZone: 'Europe/Paris' };
  const when =
    r.every === 'monthly'
      ? new Date(r.start).toLocaleDateString('fr-FR', { ...o, month: 'long', year: 'numeric' })
      : `semaine du ${new Date(r.start).toLocaleDateString('fr-FR', { ...o, day: 'numeric', month: 'long', year: 'numeric' })}`;
  const n = r.content.found;
  const mail = r.mail ? (r.mail.sentAt ? ' · envoyé par e-mail' : r.mail.error ? ` · e-mail refusé : ${r.mail.error}` : ' · e-mail à venir') : '';
  return { title: `${r.content.name} : ${when}`, text: `${n} contenu${n > 1 ? 's' : ''} retenu${n > 1 ? 's' : ''}${r.final ? '' : ' · période en cours'}${mail}` };
}

/** The e-mail's state in words (GET /api/mail); `can`: a trial may be asked. */
export function mailView(state, here = false) {
  if (!state) return { text: 'Indisponible hors ligne.', can: false };
  if (!state.allowed) return { text: 'Les e-mails de ce serveur sont ceux d’un autre compte.', can: false };
  if (state.missing.length && here) return { text: 'Pas encore activé : donne la boîte qui envoie, dans l’onglet Digest, sous « Branchements ».', can: false };
  if (state.missing.length) return { text: `Pas encore activé. Pour la personne qui a installé Radar : il manque ${state.missing.join(', ')}.`, can: false };
  return { text: `Les rapports qui le demandent partent vers ${state.to}, et vers aucune autre adresse.`, can: true };
}

/** The follows that have reports, with when they come. */
/** An address given to read elsewhere: its name and its last use. */
export const accessLine = (a) => `${a.name} · ${a.lastUsedAt ? `lu le ${new Date(a.lastUsedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'jamais lu'}`;

/** What a new address opens, as the page shows it once: [{label, url}]. */
export function accessUrls(origin, { access, token }) {
  const base = `${origin}/api/flux/${token}`;
  const key = { label: access.projectId ? 'Clé, à coller dans la fiche du projet' : 'Jeton pour l’API', url: token };
  return [...(access.projectId ? [key] : []), ...(access.channelId ? [{ label: 'La page à partager', url: base }] : []), { label: 'Flux RSS', url: `${base}/feed.xml` }, { label: 'Flux JSON', url: `${base}/feed.json` }, ...(access.projectId ? [] : [key])];
}

export const reported = (follows) => following(follows).filter((f) => f.report).map((f) => ({ id: f.id, name: f.name, when: EVERY[f.report.every] }));

/** A follow's line under its name: its progress, or its kind and « alertes actives ». */
export function followLine(f) {
  if (f.status === 'watchlist') return { text: `À voir · ${f.kind || CATS[f.category].n}`, percent: null, behind: 0 };
  if (!f.progress) return { text: `${f.kind || CATS[f.category].n} · alertes actives`, percent: null, behind: 0 };
  const { done, total, unit } = f.progress;
  const behind = total - done;
  return {
    text: `${behind ? `${behind} ${unit} de retard` : 'À jour'} · ${done}/${total}`,
    percent: Math.round((done / total) * 100),
    behind,
  };
}

const SUMMARY = { weekly: 'résumé du lundi', daily: 'résumé chaque jour', off: 'digest désactivé' };

/** The digest of the unseen items: counts by priority and the first three « now »; its frequency names the summary. */
export function digestView(items, follows, frequency = 'weekly') {
  const u = unseen(items, follows);
  const n = following(follows).length; // « À voir » is not followed yet
  const counts = { now: 0, week: 0, later: 0 };
  for (const i of u) counts[i.priority]++;
  return {
    total: u.length,
    counts,
    top: u.filter((i) => i.priority === 'now').slice(0, 3),
    title: u.length ? `${u.length} nouveauté${u.length > 1 ? 's' : ''} pour toi` : 'Rien de neuf cette semaine',
    sub: `Suivi de ${n} élément${n > 1 ? 's' : ''} · ${SUMMARY[frequency] || SUMMARY.weekly}`,
  };
}

const DAY_FMT = { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' };
const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', DAY_FMT);

/**
 * The stored digest of GET /api/digest ({frequency, digest, nextAt}) as the Digest screen shows it: its counts as
 * stored, its items as they are now (those of a follow since removed left out), the first three « now » on top.
 * Null when there is none (the frequency off, or an offline copy from before the digest): the screen then counts
 * the unseen items (digestView).
 */
export function storedDigestView(answer, items, follows) {
  if (!answer || !answer.digest) return null;
  const { digest, frequency, nextAt } = answer;
  const byId = new Map(items.map((i) => [i.id, i]));
  const known = followIndex(follows);
  const list = digest.itemIds.map((id) => byId.get(id)).filter((i) => i && known.has(i.followId));
  const total = PRIO_ORDER.reduce((n, p) => n + (digest.counts[p] || 0), 0);
  const weekly = frequency !== 'daily';
  const when = weekly ? 'la semaine dernière' : 'hier';
  const lastDay = new Date(new Date(digest.periodEnd).getTime() - 1).toISOString();
  const span = weekly ? `Du ${day(digest.periodStart)} au ${day(lastDay)}` : `Le ${day(digest.periodStart)}`;
  return {
    heading: weekly ? 'Ton digest de la semaine' : 'Ton digest du jour',
    title: total ? `${total} nouveauté${total > 1 ? 's' : ''} ${when}` : `Rien de neuf ${when}`,
    sub: `${span}${nextAt ? ` · le prochain ${day(nextAt)}` : ''}`,
    counts: { now: 0, week: 0, later: 0, ...digest.counts },
    top: list.filter((i) => i.priority === 'now').slice(0, 3),
    list,
    listTitle: weekly ? 'Toute la semaine' : 'Toute la journée',
  };
}

/** The hub's other apps' notices ([{title, body, app, at}]) as the digest shows them, newest first; '' when none. */
export function hubNotices(list) {
  return [...(list || [])]
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .map((n) => `<div class="card"><span class="dot" style="background:var(--mute)"></span><div><b>${esc(n.title)}</b><small>${esc([n.body, day(n.at)].filter(Boolean).join(' · '))}</small></div></div>`)
    .join('');
}

/** The radar's blips: one per unseen item, its angle in its category's quadrant. */
export function blips(items, follows) {
  const byId = followIndex(follows);
  const keys = Object.keys(CATS);
  return unseen(items, follows).map((n, i) => {
    const cat = byId.get(n.followId).category;
    const a = ((keys.indexOf(cat) * 90 + 20 + ((i * 37) % 55)) * Math.PI) / 180;
    const r = 26 + ((i * 23) % 48);
    return { x: +(84 + r * Math.cos(a)).toFixed(1), y: +(84 + r * Math.sin(a)).toFixed(1), color: CATS[cat].hex, delay: i * 0.3 };
  });
}

const STEP = /:(ep|ch)(\d{1,6})(?:\.\d+)?$/;
const UNIT_OF = { ep: 'épisodes', ch: 'chapitres' };
const stepOfUnit = (u) => (/^(é|e)p/i.test(u || '') ? 'ep' : /^ch/i.test(u || '') ? 'ch' : null);

/**
 * « Où tu en es »: the progress after typing where the user stands (n, in a unit). The total is at least what the
 * follow's items show released in that unit (core/progress.ts does the same on « Vu » and on each check).
 */
export function progressAt(f, items, n, unit) {
  const step = stepOfUnit(unit);
  let released = 0;
  for (const i of items) {
    const m = i.followId === f.id ? STEP.exec(i.externalId || '') : null;
    if (m && m[1] === step) released = Math.max(released, Number(m[2]));
  }
  const keep = f.progress && stepOfUnit(f.progress.unit) === step ? f.progress.total : 0;
  return { done: n, total: Math.max(n, released, keep, 1), unit };
}

/** The unit to offer in « Où tu en es »: the follow's own, else the step its items count in, else episodes. */
export function unitFor(f, items) {
  if (f.progress && f.progress.unit) return f.progress.unit;
  const m = items.filter((i) => i.followId === f.id).map((i) => STEP.exec(i.externalId || '')).find(Boolean);
  return UNIT_OF[m ? m[1] : 'ep'];
}

/** « Reprendre » names the next one when the follow counts in episodes or chapters. */
export function resumeLabel(f) {
  if (!f.progress) return 'Ouvrir';
  const step = stepOfUnit(f.progress.unit);
  return step ? `Reprendre · ${step === 'ep' ? 'ép.' : 'ch.'} ${f.progress.done + 1}` : 'Reprendre';
}

/** The source kinds to offer for a follow: those suited to its category first, in the API's order, then the others. */
export function kindsFor(kinds, category) {
  const suited = kinds.filter((k) => k.families.includes(category));
  return [...suited, ...kinds.filter((k) => !suited.includes(k))];
}

const ago = (iso, now) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 1) return 'à l’instant';
  if (m < 60) return `il y a ${m} min`;
  if (m < 1440) return `il y a ${Math.round(m / 60)} h`;
  return `il y a ${Math.round(m / 1440)} j`;
};

/** Whether one of a follow's sources can say where to watch or read it (its kind has `links`, GET /api/source-kinds). */
export function offersLinks(sources, kinds) {
  return sources.some((s) => (kinds.find((k) => k.id === s.source) || {}).links);
}

const LANGUAGES = { French: 'français', English: 'anglais', Japanese: 'japonais', German: 'allemand', Spanish: 'espagnol', Italian: 'italien', Portuguese: 'portugais', Korean: 'coréen', Chinese: 'chinois' };

/** An offered link's label (GET /api/follows/:id/links): the platform, and its language in French when the source says. */
export const offerLabel = (o) => (o.language ? `${o.site} (${LANGUAGES[o.language] || o.language})` : o.site);

/** A source in the « Sources » dialog: its kind's label, its reference, how its checks go (GET /api/follows/:id/sources). */
export function sourceLine(src, kinds, now = Date.now()) {
  const kind = kinds.find((k) => k.id === src.source);
  const status = src.lastError
    ? `En échec (${src.errorCount || 1}) : ${src.lastError}`
    : src.lastCheckedAt
      ? `Vérifiée ${ago(src.lastCheckedAt, now)}`
      : 'Pas encore vérifiée';
  return { label: src.name || (kind ? kind.label : src.source), ref: src.ref, status, failing: Boolean(src.lastError) };
}

/**
 * How « Remplacer » replaces a source: the new one added first, then the old one removed, so a refused address loses
 * nothing; the old one removed first when both have the same kind and address (the store refuses a second one).
 */
export function replacePlan(old, body) {
  return old.source === body.source && old.ref === body.ref ? 'remove-first' : 'add-first';
}

/** The body of POST /api/follows/:id/sources: the reference trimmed, only the settings filled in. */
export function sourceBody(kind, ref, values) {
  const settings = {};
  for (const f of kind.fields || []) {
    const v = String(values[f.key] ?? '').trim();
    if (v) settings[f.key] = v;
  }
  return { source: kind.id, ref: String(ref).trim(), settings };
}

/**
 * « Sauvegarde GitHub » (SPEC §8.1): what the account screen says of the private export, from GET /api/export/github
 * ({repo, branch, missing, allowed, account}); null when the server does not answer it (offline, an older server).
 */
export function githubExportView(state) {
  if (!state) return { text: 'Indisponible hors ligne.', can: false };
  if (!state.allowed) return { text: 'La sauvegarde GitHub de ce serveur est celle d’un autre compte.', can: false };
  if (state.missing && state.missing.length) {
    const account = state.missing.includes('RADAR_GITHUB_ACCOUNT') ? ` (ton compte : ${state.account})` : '';
    return { text: `Pas encore activée. Pour la personne qui a installé Radar : il manque ${state.missing.join(', ')}${account}.`, can: false };
  }
  return { text: `Vers ${state.repo} (branche ${state.branch}), un commit par export.`, can: true };
}

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** The toast after an export: the commit made, or nothing new. */
export function githubExportDone(r) {
  return r.changed ? `Exporté vers GitHub : ${plural(r.counts.follows, 'suivi')}, ${plural(r.counts.seen, 'vu')}, commit ${r.commit.slice(0, 7)}` : 'Rien de nouveau depuis le dernier export';
}
