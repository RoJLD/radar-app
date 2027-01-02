// Radar's page: the prototype's three screens (Fil, Suivis, Digest) on the user API, offline on its last copy.
import { ApiError, createApi } from './api.js';
import { CATS, accessLine, accessUrls, PRIO, PRIO_ORDER, blips, digestView, esc, feedView, fmtClock, followLine, following, hubNotices, itemLine, libraryView, packsToAdd, relevanceBody, relevanceForm, reportEvery, reportLine, reported, githubExportDone, githubExportView, kindsFor, mailView, offerLabel, offersLinks, progressAt, unitFor, replacePlan, resumeLabel, rewardEarned, rewardLock, rewardPick, sourceBody, sourceLine, storedDigestView, unseen, watchlist } from './logic.js';
import { CRITERIA, DEFAULT_ALGORITHM, FEED_END, activeProfile, rank, rankSuggestions, algorithmKeeper, tastesOf, whyLines, withProfile, withTaste, withWeight, withoutProfile } from './algo.js';
import { setupActions, touchLine } from './actions.js';
import { setupCreations } from './creations.js';
import { setupProposals } from './proposals.js';
import { setupTrials, trialButton } from './trials.js';
import { setupLinks, sharedLink } from './links.js';
import { foldStories, storyLine } from './stories.js';
import { setupRecall } from './recall.js';
import { setupAudio } from './audio.js';
import { setupSignals } from './signals.js';
import { setupVideos } from './videos.js';
import { setupStart } from './start.js';
import { setupRecipes } from './recipes.js';
import { setupDoor } from './door.js';
import { setupServices } from './services.js';
import { deviceLabel, passkeysAvailable, registerPasskey, signInWithPasskey } from './passkey.js';

const api = createApi();
const $ = (id) => document.getElementById(id);

const S = { follows: [], items: [], settings: { filter: 'all', reward: false, digestFrequency: 'weekly', focusBridge: false, algorithm: null, discover: false }, digest: null, reward: null, offline: false, savedAt: null, me: null, github: null, packs: null, reports: null, mail: null, ai: null, suggestions: null, channels: null, sharing: null, hub: [], stories: [], links: {}, trials: null };
const pendingDeletes = new Map(); // follow id -> timer: hidden now, deleted after the toast unless undone
const VIEWS = ['fil', 'suivis', 'digest', 'rapports', 'gardes', 'publier'];
// a notification opens /?v=rapports
const asked = new URLSearchParams(window.location.search).get('v');
let view = VIEWS.includes(asked) ? asked : sharedLink(window.location.search) ? 'gardes' : 'fil';
let draft = null; // the algorithm being set: the feed follows it, « Enregistrer » keeps it
let algoOpen = false;
let allTastes = false; // the panel lists the strongest tastes first, all of them on demand
const TASTES_SHOWN = 15;
let feedLimit = FEED_END;
let unlocked = false;
let timer = null;
let left = 1500;
let timerDone = false; // the page's Pomodoro ran to its end: a reward earned (« Débloquer » earns none)
let pickId = null; // the « À voir » entry the reward suggests (« Autre » moves it)
let lastUndo = null;

const visibleFollows = () => S.follows.filter((f) => !pendingDeletes.has(f.id));
const fol = (id) => visibleFollows().find((f) => f.id === id);

function banner(text) {
  const b = $('banner');
  b.hidden = !text;
  b.textContent = text || '';
}

function toast(msg, undo) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="btn" id="undo" style="min-height:36px">Annuler</button>' : ''}`;
  t.classList.add('on');
  lastUndo = undo || null;
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 4000);
}

const failure = (e) =>
  e instanceof ApiError && e.status === 0 ? 'Hors ligne : réessaie quand la connexion revient' : e && e.message ? `Refusé : ${e.message}` : 'L’action n’a pas abouti. Recharge la page, puis réessaie.';

function failed(e) {
  toast(failure(e));
}

// --- screens ---

function renderScope() {
  const follows = visibleFollows();
  const u = unseen(S.items, follows);
  let g = '<circle cx="84" cy="84" r="80" class="disc"/>';
  [60, 40, 20].forEach((r) => (g += `<circle cx="84" cy="84" r="${r}" class="ring"/>`));
  g += '<path d="M84 4V164M4 84H164" class="ring"/>';
  g += '<g class="sweep"><path d="M84 84L84 4A80 80 0 0 1 140.6 27.4Z" class="beam"/><path d="M84 84L84 4" class="edge"/></g>';
  for (const b of blips(S.items, follows)) g += `<circle class="blip" style="animation-delay:${b.delay}s" cx="${b.x}" cy="${b.y}" r="5" fill="${b.color}"/>`;
  $('scope').innerHTML = g;
  $('count').textContent = u.length;
  $('legend').innerHTML = Object.keys(CATS)
    .map((k) => `<span><i style="background:${CATS[k].hex}"></i>${CATS[k].n} ${u.filter((n) => fol(n.followId).category === k).length}</span>`)
    .join('');
}

/** Under an item: what the user says of it, and why the algorithm put it there (`ranked`, rank()'s entry). */
const rateLine = (n, ranked) => {
  const b = (what, label, on) => `<button data-rate="${what}" data-item="${esc(n.id)}" aria-pressed="${on}">${label}</button>`;
  const why = ranked ? `<details><summary>Pourquoi je vois ça ?</summary><ul>${whyLines(ranked, fol(n.followId)).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>` : '';
  return `<div class="rate">${b('useful', 'Utile', n.feedback === 'useful')}${b('not', 'Pas pour moi', n.feedback === 'not')}${b('saved', n.savedAt ? 'Gardé' : 'Garder', Boolean(n.savedAt))}<button data-prepare="${esc(n.id)}">Préparer</button>${why}</div>`;
};

const itemCard = (n, ranked = null, story = null) => {
  const f = fol(n.followId);
  const title = n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title);
  const listen = n.audioUrl ? `<a class="btn" href="${esc(n.audioUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Écouter ${esc(n.title)}">Écouter</a>` : '';
  return `<div class="card${n.seen ? ' seen' : ''}"><span class="dot" style="background:${CATS[f.category].c}"></span><div><b>${title}</b><small>${esc(itemLine(n, f))}</small>${touchLine(n, S.links)}${storyLine(story)}</div><div class="acts">${listen}${openLink(f)}<button class="btn" data-seen="${esc(n.id)}"${story ? ' data-story' : ''}>${n.seen ? 'Revoir' : 'Vu'}</button></div>${rateLine(n, ranked)}</div>`;
};

/** « Ouvrir »: where the user reads or watches a follow, opened on their click (Radar never reads it). */
const openLink = (f) =>
  f.link ? `<a class="btn" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(resumeLabel(f))} : ${esc(f.name)}, là où tu le suis">${esc(resumeLabel(f))}</a>` : '';

const algorithm = () => draft || S.settings.algorithm || DEFAULT_ALGORITHM;

/** « Par urgence » or « Mon algorithme », its recipe, and « Régler ». */
function renderAlgoBar() {
  const a = algorithm();
  $('algo-bar').innerHTML =
    `<button class="chip" data-algo-on="0" aria-pressed="${!a.on}">Par urgence</button><button class="chip" data-algo-on="1" aria-pressed="${a.on}">Mon algorithme</button>` +
    (a.on
      ? `<select id="algo-profile" aria-label="Recette">${a.profiles.map((p) => `<option${p.name === activeProfile(a).name ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="chip" id="algo-open" aria-pressed="${algoOpen}">Régler</button>`
      : '');
}

function renderAlgo() {
  const a = algorithm();
  $('algo').hidden = !(a.on && algoOpen);
  if ($('algo').hidden) return;
  const w = activeProfile(a).weights;
  const tastes = tastesOf(S.items, visibleFollows(), a.tastes);
  const shownTastes = allTastes ? tastes : tastes.slice(0, TASTES_SHOWN);
  const typed = $('algo-name')?.value || ''; // the panel is drawn again at each « Vu »
  $('algo').innerHTML =
    `<h3>Réglages de « ${esc(activeProfile(a).name)} »</h3><p class="tag">Le fil bouge pendant que tu règles. Rien n’est gardé avant « Enregistrer ».</p>` +
    CRITERIA.map(
      (c) => `<div class="crit"><label for="w-${c.key}">${c.label}</label><input type="range" id="w-${c.key}" data-weight="${c.key}" min="${c.min}" max="${c.max}" step="1" value="${w[c.key]}" aria-describedby="h-${c.key}"><output for="w-${c.key}">${w[c.key]}</output><small id="h-${c.key}">${c.help}</small></div>`,
    ).join('') +
    `<div class="row"><button class="btn primary" id="algo-save"${draft ? '' : ' disabled'}>Enregistrer</button><button class="btn" id="algo-cancel"${draft ? '' : ' disabled'}>Annuler</button></div>` +
    `<form class="row" id="algo-new"><input id="algo-name" class="algo-name" maxlength="40" placeholder="Nom d’une nouvelle recette" aria-label="Nom d’une nouvelle recette"><button class="btn">Créer</button>${a.profiles.length > 1 ? '<button type="button" class="btn" id="algo-drop">Supprimer cette recette</button>' : ''}</form>` +
    `<h3>Lire cette recette ailleurs</h3><p class="tag">Un flux privé de « ${esc(activeProfile(a).name)} », pour ton lecteur de flux ou un outil. Chaque adresse se coupe quand tu veux.</p>${accessList((x) => x.recipe === activeProfile(a).name)}<div class="row"><button class="btn" data-open-recipe="${esc(activeProfile(a).name)}"${draft || !S.sharing ? ' disabled' : ''}>Créer un flux</button></div>` +
    '<h3>Ce que Radar a appris de toi</h3><p class="tag">Seulement tes « Utile » et « Pas pour moi ». Un mot des titres compte à partir de deux avis dans le même sens, et un avis ancien pèse moins. Corrige une valeur, elle ne bougera plus toute seule. Avec « Mon algorithme », tes rapports en tiennent compte aussi.</p>' +
    (tastes.length
      ? shownTastes
          .map((t) => {
            const from = t.fixed ? (t.value ? 'fixé par toi' : 'oublié : ne compte plus') : `${t.useful} utile${t.useful > 1 ? 's' : ''}, ${t.not} pas pour moi`;
            const k = esc(t.key);
            return `<div class="taste"><span>${esc(t.label)}<small>${t.about} · ${from}</small></span>${t.fixed ? `<button class="btn" data-taste="${k}" data-to="">Laisser apprendre</button>` : `<button class="btn" data-taste="${k}" data-to="0" aria-label="Oublier ${esc(t.label)}">Oublier</button>`}<button class="btn" data-taste="${k}" data-to="${t.value - 1}" aria-label="Aimer moins ${esc(t.label)}">−</button><b>${t.value > 0 ? '+' : ''}${t.value}</b><button class="btn" data-taste="${k}" data-to="${t.value + 1}" aria-label="Aimer plus ${esc(t.label)}">+</button></div>`;
          })
          .join('') + (tastes.length > shownTastes.length ? `<div class="row"><button class="btn" id="algo-tastes">Voir les ${tastes.length - shownTastes.length} autres</button></div>` : '') + '<div class="row"><button class="btn danger" id="algo-forget">Tout oublier</button></div>'
      : '<p class="tag">Rien pour l’instant.</p>');
  $('algo-name').value = typed;
}

/** The addresses given for one recipe, one channel, one project or the user's own publications, each with « Couper ». */
function accessList(of) {
  return ((S.sharing && S.sharing.accesses) || [])
    .filter(of)
    .map((x) => `<div class="access"><span>${esc(accessLine(x))}</span><button class="btn" data-cut="${esc(x.id)}" aria-label="Couper l’adresse de ${esc(x.name)}">Couper</button></div>`)
    .join('');
}

/** The channels: what each one publishes, shared or private, and who holds its link. */
function renderChannels() {
  $('ch-list').innerHTML = (S.channels || []).length
    ? S.channels
        .map((ch) => {
          const list = ch.publications
            .map((p) => {
              const r = (S.reports || []).find((x) => x.id === p.reportId);
              const on = p.visibility === 'link';
              return r ? `<div class="access"><span>${esc(reportLine(r).title)} · ${on ? 'partagé par lien' : 'privé'}</span><button class="btn" data-publication="${esc(p.id)}" data-to="${on ? 'private' : 'link'}">${on ? 'Rendre privé' : 'Partager'}</button></div>` : '';
            })
            .join('');
          return `<div class="channel"><h4>${esc(ch.name)}</h4><p class="tag">Chaque rapport terminé arrive ici, privé. Le lien de la chaîne ne montre que ceux que tu partages, avec leurs sources : titres, liens et médias.</p>${list || '<p class="tag">Aucun rapport terminé pour l’instant.</p>'}${accessList((x) => x.channelId === ch.id)}<div class="row"><button class="btn" data-open-channel="${esc(ch.id)}"${S.sharing ? '' : ' disabled'}>Créer un lien de partage</button></div></div>`;
        })
        .join('')
    : `<div class="empty">${S.channels ? 'Un thème qui a un rapport a sa chaîne ici.' : 'Indisponibles hors ligne.'}</div>`;
}

async function loadSharing() {
  try {
    [S.channels, S.sharing] = await Promise.all([api.channels(), api.accesses()]);
  } catch {
    S.channels = S.sharing = null; // offline, or an older server
  }
  actions.draw();
  creations.draw();
}

async function setVisibility(b) {
  const to = b.dataset.to;
  if (to === 'link' && !window.confirm('Partager ce rapport avec tes sources ? Toute personne qui a le lien de la chaîne verra tout ce qu’il cite : les titres, les liens et le nom des médias. Si tu le rends privé ensuite, une copie déjà lue peut rester ailleurs.')) return;
  try {
    await api.setVisibility(b.dataset.publication, to);
    await loadSharing();
    renderChannels();
    toast(to === 'link' ? 'Partagé par le lien de la chaîne' : 'Privé');
  } catch (err) {
    failed(err);
  }
}

let accessTarget = null; // what the dialog's new address will open

function askAccess(target, title, help) {
  accessTarget = target;
  const local = !S.sharing.origin && ['localhost', '127.0.0.1'].includes(window.location.hostname);
  $('acc-title').textContent = title;
  $('acc-help').textContent = help + (local ? ' Pour l’instant, l’adresse ne marche que sur ce PC. Pour la lire ailleurs, la personne qui a installé Radar doit d’abord préparer une adresse publique.' : '');
  $('acc-urls').innerHTML = $('acc-name').value = '';
  $('acc-ask').hidden = $('acc-create').hidden = false;
  $('acc-dlg').showModal();
}

/** Creates the address and shows it, this once: the server keeps only its hash. */
async function createAccess() {
  try {
    const opened = await api.openAccess($('acc-name').value, accessTarget);
    const urls = accessUrls(S.sharing.origin || window.location.origin, opened);
    $('acc-help').textContent = 'Copie ce qu’il te faut maintenant : Radar ne le montrera plus. Qui a l’adresse peut lire, jusqu’à ce que tu la coupes.';
    $('acc-ask').hidden = $('acc-create').hidden = true;
    $('acc-urls').innerHTML = urls.map((u) => `<label class="field"><span>${u.label}</span><div class="row"><input readonly value="${esc(u.url)}"><button type="button" class="btn" data-copy="${esc(u.url)}">Copier</button></div></label>`).join('');
    await loadSharing();
    render();
  } catch (err) {
    failed(err);
  }
}

async function cutAccess(id) {
  if (!window.confirm('Couper cette adresse ? Ceux qui l’ont ne liront plus rien, et elle ne reviendra pas.')) return;
  try {
    await api.cutAccess(id);
    await loadSharing();
    render();
    toast('Adresse coupée');
  } catch (err) {
    failed(err);
  }
}

const keeper = algorithmKeeper({
  saved: () => S.settings.algorithm || DEFAULT_ALGORITHM,
  draft: () => draft,
  show: (next) => {
    draft = next;
    renderFeed();
  },
  save: async (algo) => {
    S.settings = await api.patchSettings({ algorithm: algo });
  },
  failed,
});

/** Changes the algorithm on the page only: « Enregistrer » keeps it. */
function setAlgorithm(next) {
  draft = next;
  feedLimit = FEED_END;
  renderFeed();
}

/** « Par urgence », « Mon algorithme », a taste, a recipe: kept at once, alone. */
function keepAlone(change) {
  feedLimit = FEED_END;
  return keeper.alone(change);
}
const switchAlgorithm = (on) => keepAlone((algo) => ({ ...algo, on }));
const saveAlgorithm = () => keeper.all();

const RATED = { useful: 'Noté utile', not: 'Noté « pas pour moi »', saved: 'Gardé' };

/** « Utile », « Pas pour moi », « Garder »: pressed again, it is taken back. */
async function rate(b) {
  const n = S.items.find((x) => x.id === b.dataset.item);
  if (!n) return;
  const what = b.dataset.rate;
  const before = { seen: n.seen, feedback: n.feedback || null, saved: Boolean(n.savedAt) };
  const patch = what === 'saved' ? { saved: !n.savedAt } : { feedback: n.feedback === what ? null : what };
  const send = async (p) => {
    try {
      Object.assign(n, await api.rate(n.id, p));
      render();
      return true;
    } catch (err) {
      failed(err);
      return false;
    }
  };
  if (await send(patch)) toast(patch.saved || patch.feedback ? RATED[what] : 'Retiré', () => send(before));
}

function renderLibrary() {
  const q = $('lib-q').value;
  const list = libraryView(S.items, visibleFollows(), q);
  $('lib').innerHTML = list.length ? list.map((n) => itemCard(n)).join('') : `<div class="empty">${q ? 'Rien sous ces mots.' : 'Rien de gardé : le bouton « Garder » d’une nouveauté la range ici.'}</div>`;
}

function renderFeed() {
  renderAlgoBar();
  renderAlgo();
  renderRanked();
}

/** The feed itself, as the settings or the algorithm being set order it. */
function renderRanked() {
  const filter = S.settings.filter;
  $('filters').innerHTML = [['all', 'Tout'], ...Object.keys(CATS).map((k) => [k, CATS[k].n])]
    .map(([k, n]) => `<button class="chip" data-f="${k}" aria-pressed="${filter === k}">${n}</button>`)
    .join('');
  const follows = visibleFollows();
  const lock = rewardLock(S.settings, S.reward, unlocked);
  if (lock.locked) {
    const waiting = `${unseen(S.items, follows).length} nouveautés t’attendent`;
    const note = lock.note ? `<div class="tag">${esc(lock.note)}</div>` : '';
    $('feed').innerHTML =
      lock.mode === 'focus'
        ? `<div class="lock"><b>Mode récompense actif</b><div class="tag">${waiting} : termine une session dans App Focus.</div>${note}<div class="row"><button class="btn" id="skip">Débloquer</button></div></div>`
        : `<div class="lock"><b>Mode récompense actif</b><div class="tag">${waiting} après ta session.</div>${note}<div class="timer" id="clock">${fmtClock(left)}</div><div class="row"><button class="btn primary" id="go">${timer ? 'Pause' : 'Lancer le Pomodoro'}</button><button class="btn" id="skip">Débloquer</button></div></div>`;
    return;
  }
  const gift = rewardCard(follows);
  const v = feedView(S.items, follows, filter);
  if (v.empty) {
    $('feed').innerHTML =
      gift +
      (follows.length
        ? '<div class="empty">Rien de neuf ici. Le radar continue de balayer.</div>'
        : '<div class="empty">Tu ne suis rien pour l’instant : ajoute un premier élément dans Suivis.</div>');
    return;
  }
  if (algorithm().on) {
    const shown = new Set(v.groups.flatMap((g) => g.items.map((i) => i.id)));
    // ranked whole (the tastes come from the seen ones too), then the filter's
    const ranked = rank(filter === 'all' ? S.items : S.items.filter((i) => i.seen || shown.has(i.id)), follows, algorithm());
    const folded = foldStories(ranked, S.stories, S.items, (r) => r.item);
    const more = folded.length - feedLimit;
    $('feed').innerHTML =
      gift +
      folded.slice(0, feedLimit).map(({ entry: r, story }) => itemCard(r.item, r, story)).join('') +
      `<div class="empty">${more > 0 ? `C’est tout pour cette fois.<br><button class="btn" id="feed-more" style="margin-top:10px">Voir la suite (${more})</button>` : ranked.length ? 'C’est la fin du fil.' : 'Tout est vu. Bravo.'}</div>` +
      (v.seen.length ? `<h3 class="group">Déjà vu</h3>${v.seen.slice(0, FEED_END).map((n) => itemCard(n)).join('')}` : '');
    return;
  }
  let h = gift + (v.allSeen ? '<div class="empty">Tout est vu. Bravo.</div>' : '');
  // across the groups: a story is in the most urgent one only
  const cards = new Map(foldStories(v.groups.flatMap((g) => g.items), S.stories, S.items).map((c) => [c.entry.id, c.story]));
  for (const g of v.groups) {
    const items = g.items.filter((n) => cards.has(n.id));
    if (items.length) h += `<h3 class="group">${g.label}</h3>` + items.map((n) => itemCard(n, null, cards.get(n.id))).join('');
  }
  if (v.seen.length) h += '<h3 class="group">Déjà vu</h3>' + v.seen.map((n) => itemCard(n)).join('');
  $('feed').innerHTML = h;
}

/**
 * The reward (ADR « Radar's watchlist »): once a session earned it, one « À voir » entry on top of the feed, the
 * oldest first, with « Commencer », « Ouvrir » and « Autre » for the next. Empty otherwise.
 */
function rewardCard(follows) {
  if (!rewardEarned(S.settings, S.reward, timerDone)) return '';
  const f = rewardPick(follows, pickId);
  if (!f) return '';
  pickId = f.id;
  const more = watchlist(follows).length > 1 ? '<button class="btn" id="pick-next">Autre</button>' : '';
  return `<div class="lock gift"><b>Ta récompense : ${esc(f.name)}</b><div class="tag">${esc(f.kind || CATS[f.category].n)} · de ta liste « À voir »</div><div class="row">${openLink(f)}<button class="btn primary" data-start="${esc(f.id)}">Commencer</button>${more}</div></div>`;
}

const followCard = (f) => {
  const line = followLine(f);
  const bar = line.percent === null ? '' : `<div class="bar"><span style="width:${line.percent}%;background:${CATS[f.category].c}"></span></div>`;
  const plus = line.behind ? `<button class="btn" data-plus="${esc(f.id)}" aria-label="Un de plus vu">+1</button>` : '';
  const start = f.status === 'watchlist' ? `<button class="btn" data-start="${esc(f.id)}" aria-label="Commencer ${esc(f.name)}">Commencer</button>` : '';
  const src = `<button class="btn" data-source="${esc(f.id)}" aria-label="Les sources de ${esc(f.name)}">Sources</button>`;
  return `<div class="card"><span class="dot" style="background:${CATS[f.category].c}"></span><div><b>${esc(f.name)}</b><small>${esc(line.text)}</small>${bar}</div><div style="display:flex;gap:4px">${openLink(f)}${start}${plus}${src}<button class="x" data-del="${esc(f.id)}" aria-label="Ne plus suivre ${esc(f.name)}">×</button></div></div>`;
};

function renderFollows() {
  const follows = visibleFollows();
  $('packs').innerHTML = packsToAdd(S.packs, S.follows)
    .map((p) => `<div class="card pack"><span class="dot" style="background:${CATS.theme.c}"></span><div><b>${esc(p.name)}</b><small>${esc(p.description)}</small></div><button class="btn" data-pack="${esc(p.id)}">Ajouter les ${p.sources} sources</button></div>`)
    .join('');
  if (!follows.length) {
    $('follows').innerHTML = '<div class="empty">Tu ne suis rien pour l’instant. Ajoute un premier élément.</div>';
    return;
  }
  const later = watchlist(follows);
  $('follows').innerHTML =
    following(follows).map(followCard).join('') +
    (later.length ? `<h3 class="group">À voir</h3><p class="tag">Pas encore commencés : une session terminée t’en propose un.</p>${later.map(followCard).join('')}` : '');
}

function renderDigest() {
  // The stored digest of the last period; without one (frequency off, an old offline copy), the unseen items now.
  const stored = storedDigestView(S.digest, S.items, visibleFollows());
  const d = stored || digestView(S.items, visibleFollows(), S.settings.digestFrequency);
  $('dg-h').textContent = stored ? stored.heading : S.settings.digestFrequency === 'off' ? 'Tes nouveautés' : 'Ton digest de la semaine';
  $('dg-all').hidden = !stored || !stored.list.length;
  if (stored) {
    $('dg-list-h').textContent = stored.listTitle;
    $('dg-list').innerHTML = stored.list.map((n) => itemCard(n)).join('');
  }
  $('dg-freq').value = S.settings.digestFrequency || 'weekly';
  $('dg-big').textContent = d.title;
  $('dg-sub').textContent = d.sub;
  $('dg-prio').innerHTML = PRIO_ORDER.map((p) => `<div><strong>${d.counts[p]}</strong><span class="tag">${PRIO[p]}</span></div>`).join('');
  $('dg-top').innerHTML = d.top.length ? d.top.map((n) => itemCard(n)).join('') : '<div class="empty">Rien d’urgent : profite.</div>';
  $('reward').checked = S.settings.reward;
  $('focus-bridge').checked = Boolean(S.settings.focusBridge);
}

async function refreshHub() {
  S.hub = await api.hubDigest();
  $('dg-hub').hidden = !S.hub.length;
  $('dg-hub-list').innerHTML = hubNotices(S.hub);
}

function renderDiscover() {
  $('discover-on').checked = Boolean(S.settings.discover);
  const list = rankSuggestions(S.suggestions || [], S.items, visibleFollows(), algorithm());
  $('discover').innerHTML = list.length
    ? list
        .map(({ suggestion: s, lines }) => {
          const title = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : esc(s.title);
          const b = (action, label, cls = 'btn') => `<button class="${cls}" data-suggest="${esc(s.id)}" data-action="${action}">${label}</button>`;
          return `<div class="card"><span class="dot" style="background:${CATS[s.kind === 'work' ? 'oeuvre' : 'theme'].c}"></span><div><b>${title}</b><small>${esc(s.detail)}</small><ul class="why">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div><div class="acts">${b('follow', 'Suivre')}${s.kind === 'work' ? b('watchlist', 'À voir') : ''}${b('dismiss', 'Non merci')}</div></div>`;
        })
        .join('')
    : `<div class="empty">${S.settings.discover ? 'Rien à proposer pour l’instant. Radar cherche chaque semaine pour les animes, chaque mois pour les podcasts.' : 'Les propositions sont coupées.'}</div>`;
}

const ANSWERED = { follow: 'Suivi : le radar le surveille', watchlist: 'Ajouté à ta liste « À voir »', dismiss: 'Ne sera plus proposé' };

async function answerSuggestion(id, action) {
  try {
    await api.answerSuggestion(id, action);
    [S.suggestions, S.follows] = await Promise.all([api.suggestions(), api.follows()]);
    render();
    if (action !== 'restore') toast(ANSWERED[action], action === 'dismiss' ? () => answerSuggestion(id, 'restore') : undefined);
  } catch (err) {
    failed(err);
  }
}

function renderReports() {
  const mail = mailView(S.offline ? null : S.mail);
  $('mail-state').textContent = mail.text;
  $('mail-test').hidden = !mail.can;
  const with_ = reported(visibleFollows());
  $('rp-follows').innerHTML = with_.length
    ? with_.map((f) => `<div class="card"><span class="dot" style="background:${CATS.theme.c}"></span><div><b>${esc(f.name)}</b><small>Un rapport ${f.when}</small></div><button class="btn" data-report-now="${esc(f.id)}">Voir où on en est</button></div>`).join('')
    : '<div class="empty">Aucun rapport demandé : choisis « Chaque semaine » ou « Chaque mois » dans les Sources d’un suivi.</div>';
  $('rp-list').innerHTML = (S.reports || [])
    .map((r) => {
      const l = reportLine(r);
      return `<div class="card"><span class="dot" style="background:var(--blue)"></span><div><b>${esc(l.title)}</b><small>${esc(l.text)}</small></div><div class="acts">${trialButton(r, S.trials)}<button class="btn" data-report="${esc(r.id)}">Lire</button></div></div>`;
    })
    .join('');
  renderChannels();
}

/** The notifications on this device: the kit's push helper, loaded from this server (/kit/push.js). */
async function renderPush() {
  let text;
  let on = false;
  let can = false;
  try {
    const push = await import('/kit/push.js');
    const state = await push.pushState();
    can = Boolean(state.publicKey) && push.pushSupported() && push.permission() !== 'denied';
    on = can && Boolean(await push.currentSubscription());
    text = !state.publicKey
      ? `Indisponibles : ${state.why || 'ce serveur n’a pas de clés'}`
      : !push.pushSupported()
        ? 'Ce navigateur ou cette adresse ne les permet pas : ouvre Radar en https, ou sur ce PC.'
        : push.permission() === 'denied'
          ? 'Refusées pour Radar dans ce navigateur : autorise-les dans ses réglages.'
          : on
            ? 'Actives sur cet appareil.'
            : 'Un message quand un rapport est prêt. Il passe par le service du navigateur, chiffré.';
  } catch {
    text = 'Indisponibles hors ligne.';
  }
  $('push-state').textContent = text;
  $('push-on').hidden = !can || on;
  $('push-off').hidden = $('push-test').hidden = !on;
}

async function pushAction(id) {
  try {
    const push = await import('/kit/push.js');
    if (id === 'push-on') await push.subscribe({ label: deviceLabel() });
    else if (id === 'push-off') await push.unsubscribe();
    else {
      const r = await push.sendTest();
      toast(r.sent ? 'Notification envoyée' : 'Le service de notification ne l’a pas prise : réessaie plus tard');
    }
  } catch (err) {
    toast(err && err.code === 'refused' ? 'Notifications refusées dans ce navigateur' : 'Les notifications ne marchent pas ici');
  }
  await renderPush();
}

async function copyReport() {
  try {
    await navigator.clipboard.writeText(shownReport.text);
    $('rp-copy').textContent = 'Copié';
  } catch {
    $('rp-copy').textContent = 'Copie refusée par le navigateur';
  }
}

let shownReport = null;

/** A report shown in its own frame: the page the server makes, which prints and downloads as it is. */
function openReport(r) {
  shownReport = r;
  $('rp-copy').textContent = 'Copier pour Teams';
  $('rp-title').textContent = reportLine(r).title;
  $('rp-frame').src = api.reportPage(r.id);
  $('rp-download').href = api.reportPage(r.id, true);
  $('rp-dlg').showModal();
}

/** « Voir où on en est »: the report of the period under way, built now. */
async function reportNow(followId) {
  try {
    const r = await api.buildReport(followId);
    S.reports = [r, ...(S.reports || []).filter((x) => x.id !== r.id)];
    renderReports();
    openReport(r);
  } catch (err) {
    failed(err);
  }
}

/** The reward state from the server (GET /api/reward); null when it does not answer (the page's timer then). */
async function refreshReward() {
  const was = rewardLock(S.settings, S.reward, unlocked).locked;
  try {
    S.reward = await api.reward();
  } catch {
    S.reward = null;
  }
  const lock = rewardLock(S.settings, S.reward, unlocked);
  if (was !== lock.locked) {
    render();
    if (!lock.locked && lock.mode === 'focus') toast(rewardPick(visibleFollows(), pickId) ? 'Session App Focus terminée : ton fil est débloqué, et une récompense t’attend' : 'Session App Focus terminée : ton fil est débloqué');
  }
}

// While the bridge is on, the page asks every 15 s whether App Focus ended a session (or an unlock ran out).
setInterval(() => {
  if (S.settings.reward && S.settings.focusBridge && document.visibilityState === 'visible') refreshReward();
}, 15000);

let safety = null;
function renderAccount() {
  const me = S.me;
  if (!me) {
    $('account').innerHTML = '<p class="tag">Hors ligne : le compte revient avec la connexion.</p>';
    return;
  }
  if (me.mode === 'local') {
    $('account').innerHTML = `<p><b>Mode local</b> : un seul utilisateur, sur ce PC, sans connexion.</p><button class="btn" id="export">Exporter mes données</button>`;
    return;
  }
  $('account').innerHTML =
    `<p>${me.user.id === 'local' ? 'Cet appareil est connecté à ton Radar.' : `Connecté : <b>${esc(me.user.displayName)}</b>`}</p><section id="account-safety" class="opts" hidden></section>` +
    (me.user.id === 'local' && onThisPc ? '' : '<button class="btn" id="add-passkey">Ajouter une passkey (cet appareil)</button>') +
    '<button class="btn" id="export">Exporter mes données</button>' +
    '<button class="btn" id="logout">Se déconnecter</button>' +
    (me.user.id === 'local' ? '' : '<button class="btn danger" id="delete-account">Supprimer mon compte</button>'); // the PC's own data: its file
  // The kit's panel of the passkeys, the devices signed in and the last events: one element, put back at each drawing.
  const place = $('account-safety');
  if (safety?.of === me) place.replaceWith(safety.el);
  else {
    safety = { of: me, el: place };
    safety.panel = import('/kit/account.js').then(({ mountAccount, SAYS_PASSKEY }) => mountAccount(place, { text: SAYS_PASSKEY, button: 'btn' })).catch(() => null);
  }
}

function renderGithubExport() {
  const v = githubExportView(S.offline ? null : S.github);
  $('github-export').innerHTML =
    `<p class="tag">${esc(v.text)}</p>` + (v.can ? '<button class="btn" id="github-run">Exporter vers GitHub</button>' : '');
}

function render() {
  renderScope();
  renderFeed();
  renderFollows();
  start.render();
  renderDigest();
  renderDiscover();
  renderReports();
  renderLibrary();
  videos.render();
  renderAccount();
  renderGithubExport();
  banner(S.offline ? `Hors ligne : dernière copie du ${new Date(S.savedAt).toLocaleString('fr-FR')}.` : '');
}

const onThisPc = ['localhost', '127.0.0.1'].includes(window.location.hostname);

/** Signed out: the sign-in screen only. */
function showSignin(note = '') {
  document.querySelector('.tabs').hidden = true;
  VIEWS.forEach((v) => ($('v-' + v).hidden = true));
  $('v-signin').hidden = false;
  const ok = passkeysAvailable();
  $('signin').disabled = !ok;
  // a PC opened to its owner's devices takes no new account: a device comes in by a link
  Promise.all([api.authMode(), api.doorHere()]).then(
    ([{ invite: asked }, door]) => {
      // with accounts, a new one needs a code once somebody has one, drawn in « Compte »
      $('signup-code').hidden = !asked || door;
      $('signup-code').required = Boolean(asked) && !door;
      const invite = asked && door;
      $('signup').hidden = $('signup-title').hidden = Boolean(invite);
      // its passkeys belong to its private address: on this PC, the shortcut's window comes in by a key
      $('signin').hidden = Boolean(invite) && onThisPc;
      if (invite) $('signin-note').textContent = onThisPc ? 'Sur ce PC, ouvre Radar par son raccourci du bureau.' : note || 'Pas de passkey sur cet appareil ? Sur ton PC, dans Radar, choisis « Relier un appareil ».';
    },
    () => undefined,
  );
  $('signup').querySelector('button').disabled = !ok;
  $('signin-note').textContent = ok ? note : 'Ce navigateur ou cette adresse ne permet pas les passkeys : ouvre Radar en https (ou sur localhost).';
  banner('');
  $('count').textContent = '0';
}

function showApp() {
  document.querySelectorAll('[role=tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.v === view)));
  document.querySelector('.tabs').hidden = false;
  $('v-signin').hidden = true;
  VIEWS.forEach((v) => ($('v-' + v).hidden = v !== view));
}

// --- data ---

async function load() {
  try {
    S.me = await api.me();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return showSignin();
    S.me = null; // offline: the last copy below, if there is one
  }
  showApp();
  try {
    Object.assign(S, await api.load());
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return showSignin();
    banner('Radar ne joint pas son serveur et n’a pas encore de copie hors ligne.');
    $('feed').innerHTML = '';
    return;
  }
  try {
    S.reward = await api.reward();
  } catch {
    S.reward = null; // offline, or an older server: the page's own timer
  }
  try {
    S.github = await api.githubExport();
  } catch {
    S.github = null; // offline, or an older server
  }
  try {
    S.packs = await api.packs();
  } catch {
    S.packs = null; // offline, or an older server
  }
  try {
    S.reports = await api.reports();
  } catch {
    S.reports = null; // offline, or an older server
  }
  try {
    S.mail = await api.mail();
  } catch {
    S.mail = null; // offline, or an older server
  }
  try {
    S.ai = await api.ai();
  } catch {
    S.ai = null; // offline, or an older server
  }
  try {
    S.suggestions = await api.suggestions();
  } catch {
    S.suggestions = null; // offline, or an older server
  }
  await loadSharing();
  try {
    S.stories = await api.stories();
  } catch {
    S.stories = []; // offline, or an older server: each article on its own
  }
  renderPush();
  render();
  recipes.refresh();
  void signals.refresh();
  void audio.refresh();
  door.refresh();
  void services.refresh();
  actions.refresh();
  creations.refresh();
  void proposals.refresh();
  trials.refresh();
}

/** A serious act: done again after the passkey, when the server asks for it (the kit's signIn.sure). */
const sure = async (work) => (await import('/kit/passkey.js')).createSignIn().sure(work);
const addPasskey = () => sure(() => registerPasskey(api, { deviceLabel: deviceLabel() }));

async function signedIn(promise, done) {
  try {
    await promise;
    toast(done);
    await load();
  } catch (e) {
    if (e && e.name === 'NotAllowedError') toast('Passkey annulée');
    else if (e && e.name === 'InvalidStateError') toast('Cet appareil a déjà une passkey pour ce compte');
    else failed(e);
  }
}

async function setSeen(item, seen) {
  try {
    Object.assign(item, await api.setSeen(item.id, seen));
    // seeing an episode or a chapter moves its follow's progress on the server: read the follows again
    if (seen && /:(ep|ch)\d/.test(item.externalId || '')) S.follows = await api.follows();
    render();
    if (seen) toast('Marqué comme vu', () => setSeen(item, false));
  } catch (e) {
    failed(e);
  }
}

/** « Vu » on a story: every article that tells it. */
async function setStorySeen(item) {
  const story = S.stories.find((s) => s.ids.includes(item.id));
  const items = S.items.filter((i) => story.ids.includes(i.id) && !i.seen);
  const mark = async (seen) => {
    try {
      for (const i of items) Object.assign(i, await api.setSeen(i.id, seen));
    } catch (e) {
      failed(e);
    }
    render();
  };
  await mark(true);
  toast(items.length > 1 ? `Vu, avec les ${items.length - 1} autres sur le même fait` : 'Marqué comme vu', () => mark(false));
}

/** « Commencer »: an « À voir » entry becomes a follow; its items join the feed. */
async function startFollow(f) {
  try {
    Object.assign(f, await api.patchFollow(f.id, { status: 'active' }));
    if (pickId === f.id) pickId = null;
    S.items = await api.items();
    render();
    toast(`${f.name} commencé : le radar le suit`, async () => {
      try {
        Object.assign(f, await api.patchFollow(f.id, { status: 'watchlist' }));
        S.items = await api.items();
        render();
      } catch (err) {
        failed(err);
      }
    });
  } catch (e) {
    failed(e);
  }
}

// The page left before the toast's end: what « Ne plus suivre » still had to delete goes now.
window.addEventListener('pagehide', () => {
  for (const [id, t] of pendingDeletes) {
    clearTimeout(t);
    api.deleteFollow(id, true).catch(() => undefined);
    S.follows = S.follows.filter((f) => f.id !== id);
    S.items = S.items.filter((i) => i.followId !== id);
  }
  // The browser may keep the page and show it again (« Précédent »): nothing left there to take back.
  if (pendingDeletes.size) $('toast').classList.remove('on');
  pendingDeletes.clear();
});

function deleteFollow(f) {
  const t = setTimeout(async () => {
    pendingDeletes.delete(f.id);
    try {
      await api.deleteFollow(f.id);
      S.follows = S.follows.filter((x) => x.id !== f.id);
      S.items = S.items.filter((i) => i.followId !== f.id);
    } catch (e) {
      failed(e);
    }
    render();
  }, 4000);
  pendingDeletes.set(f.id, t);
  render();
  const kept = S.items.filter((i) => i.followId === f.id && i.savedAt).length;
  toast(kept ? `${f.name} n’est plus suivi, et ses ${kept} contenus gardés s’en vont` : `${f.name} n’est plus suivi`, () => {
    clearTimeout(pendingDeletes.get(f.id));
    pendingDeletes.delete(f.id);
    render();
  });
}

// --- where a follow is watched: a source kind, its reference (or a search by name), its settings ---

let srcFollow = null;
let srcKinds = null;
let srcList = [];
/** The source « Modifier » put in the form: « Remplacer » swaps it for what the form holds. */
let srcEdit = null;
const srcKind = () => srcKinds.find((k) => k.id === $('src-kind').value);

async function openSource(f) {
  try {
    srcKinds = srcKinds || (await api.sourceKinds());
  } catch (err) {
    return failed(err);
  }
  srcFollow = f;
  $('src-title').textContent = `Sources de « ${f.name} »`;
  $('src-kind').innerHTML = kindsFor(srcKinds, f.category).map((k) => `<option value="${esc(k.id)}">${esc(k.label)}</option>`).join('');
  $('src-list').innerHTML = '<div class="tag">Chargement…</div>';
  $('src-link').value = f.link || '';
  $('src-link-ok').textContent = '';
  $('rel-box').hidden = f.category !== 'theme' && !f.relevance;
  $('rel-box').open = false;
  showRelevance();
  showReportForm();
  $('src-offers-box').hidden = true;
  $('src-offers').innerHTML = '';
  $('src-at').value = f.progress ? String(f.progress.done) : '';
  $('src-unit').value = unitFor(f, S.items);
  editSource(null);
  $('src-dlg').showModal();
  await loadSources();
}

/** « Où tu en es »: the follow's progress set by hand (« Vu » on an episode or a chapter moves it too). */
async function saveProgress() {
  const f = srcFollow;
  srcError(null);
  const n = Number($('src-at').value);
  if (!Number.isInteger(n) || n < 0) return srcError({ message: 'Un nombre entier, 0 ou plus' });
  try {
    Object.assign(f, await api.patchFollow(f.id, { progress: progressAt(f, S.items, n, $('src-unit').value) }));
    $('src-link-ok').textContent = `Tu en es à ${f.progress.done} ${f.progress.unit} sur ${f.progress.total}`;
    render();
  } catch (err) {
    srcError(err);
  }
}

const REL = ['topics', 'context', 'excluded', 'minimum'];

function showRelevance(done = '') {
  const values = relevanceForm(srcFollow.relevance);
  for (const k of REL) $(`rel-${k}`).value = values[k];
  $('rel-state').textContent = srcFollow.relevance ? 'actif' : 'désactivé';
  $('rel-off').hidden = !srcFollow.relevance;
  $('rel-ok').textContent = done;
}

/** « Tri par pertinence »: the follow's keywords saved, or the sort turned off (null); its sources are read again. */
async function saveRelevance(relevance) {
  srcError(null);
  try {
    Object.assign(srcFollow, await api.patchFollow(srcFollow.id, { relevance }));
    showRelevance(relevance ? 'Enregistré : appliqué au prochain passage du radar' : 'Tri désactivé : tout sera gardé');
    await loadSources();
  } catch (err) {
    srcError(err);
  }
}

/** « Ajouter les N sources »: a ready-made theme, its sources and its sort by relevance in one go. */
async function addPack(b) {
  b.disabled = true;
  try {
    const { follow, added } = await api.addPack(b.dataset.pack);
    S.follows = [follow, ...S.follows.filter((f) => f.id !== follow.id)];
    render();
    toast(`${follow.name} : ${added} sources ajoutées, lues au prochain passage du radar`);
  } catch (err) {
    b.disabled = false;
    failed(err);
  }
}

/** The follow's link (« Ouvrir »): saved on its own, empty to remove it. */
/**
 * « Proposer depuis les sources »: where the follow's sources say it can be watched or read (AniList's streaming
 * pages); a click on one makes it the follow's link. Radar never reads those pages.
 */
async function findOffers() {
  const f = srcFollow;
  srcError(null);
  $('src-offers').innerHTML = '<div class="tag">Recherche…</div>';
  try {
    const offers = await api.followLinks(f.id);
    if (srcFollow !== f) return;
    $('src-offers').innerHTML = offers.length
      ? offers
          .map((o) => `<button type="button" role="listitem" aria-pressed="${o.url === f.link}" data-offer="${esc(o.url)}"><b>${esc(offerLabel(o))}</b><small>${esc(o.url)}</small></button>`)
          .join('')
      : '<div class="tag">Ses sources ne disent pas où le regarder ou le lire.</div>';
  } catch (err) {
    $('src-offers').innerHTML = '';
    srcError(err);
  }
}

async function saveLink() {
  const f = srcFollow;
  srcError(null);
  try {
    const next = await api.patchFollow(f.id, { link: $('src-link').value.trim() });
    Object.assign(f, next);
    $('src-link').value = f.link || '';
    $('src-link-ok').textContent = f.link ? 'Lien enregistré' : 'Lien retiré';
    render();
  } catch (err) {
    srcError(err);
  }
}

/** Puts a source in the form to change it (« Remplacer » confirms), or back to adding one (null). */
function editSource(s) {
  srcEdit = s;
  if (s) $('src-kind').value = s.source;
  pickKind();
  if (s) {
    $('src-ref').value = s.ref;
    $('src-fields').querySelectorAll('[data-setting]').forEach((i) => (i.value = String((s.settings || {})[i.dataset.setting] ?? '')));
  }
  $('src-add-h').textContent = s ? `Modifier la source ${s.ref} : change-la, puis « Remplacer »` : 'Ajouter une source';
  $('src-submit').textContent = s ? 'Remplacer' : 'Ajouter';
  $('src-cancel').textContent = s ? 'Ne pas modifier' : 'Fermer';
}

/** The follow's sources, each with its last check and a « × » that removes it. */
async function loadSources() {
  const f = srcFollow;
  try {
    const list = await api.listSources(f.id);
    if (srcFollow !== f) return;
    srcList = list;
    $('src-offers-box').hidden = !offersLinks(list, srcKinds);
    $('src-list').innerHTML = list.length
      ? list
          .map((s) => {
            const l = sourceLine(s, srcKinds);
            return `<div class="src-item${l.failing ? ' failing' : ''}" role="listitem"><div><b>${esc(l.label)}</b><small>${esc(l.ref)}</small><small>${esc(l.status)}</small></div><button type="button" class="btn" data-edit-source="${esc(s.id)}" aria-label="Modifier la source ${esc(l.ref)}">Modifier</button><button type="button" class="x" data-unsource="${esc(s.id)}" aria-label="Retirer la source ${esc(l.ref)}">×</button></div>`;
          })
          .join('')
      : '<div class="tag">Aucune source : ce suivi n’est pas encore surveillé.</div>';
  } catch (err) {
    $('src-list').innerHTML = '';
    srcError(err);
  }
}

/** « × » asks first: it turns into « Retirer ? », and a second click removes the source. */
async function removeSource(b) {
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.className = 'btn danger';
    b.textContent = 'Retirer ?';
    b.setAttribute('aria-label', 'Confirmer le retrait de la source');
    return;
  }
  srcError(null);
  try {
    await api.removeSource(b.dataset.unsource);
    if (srcEdit && srcEdit.id === b.dataset.unsource) editSource(null);
    await loadSources();
  } catch (err) {
    srcError(err);
  }
}

/** « Remplacer »: the edited source swapped for the form's, the old one put back if the new one is refused. */
async function replaceSource(old, body) {
  if (replacePlan(old, body) === 'add-first') {
    await api.addSource(srcFollow.id, body);
    await api.removeSource(old.id);
    return;
  }
  await api.removeSource(old.id);
  try {
    await api.addSource(srcFollow.id, body);
  } catch (err) {
    await api.addSource(srcFollow.id, { source: old.source, ref: old.ref, settings: old.settings || {} }).catch(() => {});
    throw err;
  }
}

/** A refusal shown in the dialog itself: a toast would sit under the modal. */
function srcError(err) {
  $('src-error').hidden = !err;
  $('src-error').textContent = err ? failure(err) : '';
}

function pickKind() {
  const k = srcKind();
  srcError(null);
  $('src-hint').textContent = k.hint;
  $('src-ref').value = '';
  $('src-search').hidden = !k.search;
  $('src-q').value = k.search ? srcFollow.name : '';
  $('src-hits').innerHTML = '';
  $('src-fields').innerHTML = (k.fields || [])
    .map((fl) => `<label class="field"><span>${esc(fl.label)}</span><input data-setting="${esc(fl.key)}" placeholder="${esc(fl.placeholder || '')}" maxlength="200"${fl.required ? ' required' : ''}></label>`)
    .join('');
}

async function searchSource() {
  const q = $('src-q').value.trim();
  if (q.length < 2) return;
  $('src-hits').innerHTML = '<div class="tag">Recherche…</div>';
  srcError(null);
  try {
    const hits = await api.searchSource(srcKind().id, q);
    $('src-hits').innerHTML = hits.length
      ? hits.map((h) => `<button type="button" role="listitem" aria-pressed="false" data-hit="${esc(h.ref)}"><b>${esc(h.title)}</b><small>${esc(h.detail || h.ref)}</small></button>`).join('')
      : '<div class="tag">Rien trouvé sous ce nom.</div>';
  } catch (err) {
    $('src-hits').innerHTML = '';
    srcError(err);
  }
}

$('src-kind').addEventListener('change', pickKind);
const REPORT_FORM = ['rp-every', 'rp-notify', 'rp-email', 'rp-summary'];

function showReportForm() {
  const r = srcFollow.report;
  $('rp-every').value = reportEvery(srcFollow);
  $('rp-ways').hidden = !r;
  $('rp-notify').checked = Boolean(r && r.notify);
  $('rp-email').checked = Boolean(r && r.email);
  $('rp-summary').checked = Boolean(r && r.summary);
  $('rp-ai').hidden = !(S.ai && S.ai.available) && !(r && r.summary);
}

REPORT_FORM.forEach((id) =>
  $(id).addEventListener('change', async () => {
    const every = $('rp-every').value;
    srcError(null);
    try {
      Object.assign(srcFollow, await api.patchFollow(srcFollow.id, { report: every === 'off' ? null : { every, notify: $('rp-notify').checked, email: $('rp-email').checked, summary: $('rp-summary').checked } }));
      render();
    } catch (err) {
      srcError(err);
    }
    showReportForm();
  }),
);
$('src-q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  searchSource();
});
$('src-link').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  saveLink();
});
$('src-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const values = {};
  $('src-fields').querySelectorAll('[data-setting]').forEach((i) => (values[i.dataset.setting] = i.value));
  try {
    const body = sourceBody(srcKind(), $('src-ref').value, values);
    if (srcEdit) await replaceSource(srcEdit, body);
    else await api.addSource(srcFollow.id, body);
    editSource(null);
    await loadSources();
  } catch (err) {
    srcError(err);
  }
});

// --- events ---

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.v) {
    view = b.dataset.v;
    if (view === 'digest') void refreshHub();
    if (view === 'digest') void safety?.panel.then((p) => p?.refresh()); // the devices signed in since the page opened
    document.querySelectorAll('[role=tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    VIEWS.forEach((v) => ($('v-' + v).hidden = v !== view));
    window.scrollTo(0, 0);
    return;
  }
  if (b.dataset.suggest) return answerSuggestion(b.dataset.suggest, b.dataset.action);
  if (b.dataset.rate) return rate(b);
  if (b.dataset.algoOn) return switchAlgorithm(b.dataset.algoOn === '1');
  if (b.id === 'algo-open') {
    algoOpen = !algoOpen;
    return renderFeed();
  }
  if (b.id === 'algo-tastes') {
    allTastes = true;
    return renderAlgo();
  }
  if (b.id === 'algo-save') return saveAlgorithm();
  if (b.id === 'algo-cancel') {
    feedLimit = FEED_END;
    return keeper.cancel();
  }
  if (b.id === 'algo-drop') return setAlgorithm(withoutProfile(algorithm()));
  if (b.dataset.taste) return setAlgorithm(withTaste(algorithm(), b.dataset.taste, b.dataset.to === '' ? null : Number(b.dataset.to)));
  if (b.id === 'algo-forget') {
    if (!window.confirm('Oublier tous tes « Utile » et « Pas pour moi », et les goûts que tu as fixés ?')) return;
    try {
      await api.forgetFeedback();
      for (const i of S.items) i.feedback = null;
      await keepAlone((algo) => ({ ...algo, tastes: {} }));
      void signals.refresh();
    } catch (err) {
      failed(err);
    }
    return;
  }
  if (b.id === 'feed-more') {
    feedLimit += FEED_END;
    return renderFeed();
  }
  if (b.dataset.f) {
    feedLimit = FEED_END;
    S.settings.filter = b.dataset.f;
    render();
    api.patchSettings({ filter: b.dataset.f }).catch(() => {}); // a filter not saved offline is no loss
    return;
  }
  if (b.dataset.try) return trials.open(S.reports.find((r) => r.id === b.dataset.try));
  if (b.dataset.prepare) return actions.prepare(b.dataset.prepare);
  if (b.dataset.seen) {
    const n = S.items.find((x) => x.id === b.dataset.seen);
    if (n && 'story' in b.dataset) await setStorySeen(n);
    else if (n) await setSeen(n, !n.seen);
    return;
  }
  if (b.dataset.plus) {
    const f = fol(b.dataset.plus);
    if (!f || !f.progress) return;
    try {
      Object.assign(f, await api.patchFollow(f.id, { progress: { ...f.progress, done: Math.min(f.progress.total, f.progress.done + 1) } }));
      render();
    } catch (err) {
      failed(err);
    }
    return;
  }
  if (b.dataset.source) {
    const f = fol(b.dataset.source);
    if (f) await openSource(f);
    return;
  }
  if (b.dataset.start) {
    const f = fol(b.dataset.start);
    if (f) await startFollow(f);
    return;
  }
  if (b.id === 'pick-next') {
    const f = rewardPick(visibleFollows(), pickId, true);
    pickId = f ? f.id : null;
    renderFeed();
    return;
  }
  if (b.dataset.hit !== undefined) {
    $('src-ref').value = b.dataset.hit;
    $('src-hits').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    return;
  }
  if (b.dataset.report) {
    const r = (S.reports || []).find((x) => x.id === b.dataset.report);
    if (r) openReport(r);
    return;
  }
  if (b.dataset.reportNow) return reportNow(b.dataset.reportNow);
  if (b.id === 'rp-copy') return copyReport();
  if (b.id.startsWith('push-')) return pushAction(b.id);
  if (b.id === 'mail-test') {
    b.disabled = true;
    try {
      toast(`Essai envoyé à ${(await api.testMail()).to}`);
    } catch (err) {
      failed(err);
    }
    b.disabled = false;
    return;
  }
  if (b.dataset.publication) return setVisibility(b);
  if (b.dataset.cut) return cutAccess(b.dataset.cut);
  if (b.dataset.openRecipe) return askAccess({ recipe: b.dataset.openRecipe }, `Un flux de « ${b.dataset.openRecipe} »`, 'Tes nouveautés non vues, dans l’ordre de cette recette. Ce flux est privé : garde son adresse pour toi.');
  if (b.dataset.openChannel) return askAccess({ channelId: b.dataset.openChannel }, 'Un lien de partage', 'Il montre les rapports partagés de cette chaîne, ceux d’aujourd’hui et les prochains que tu partageras, avec leurs sources : titres, liens et médias. Donne un lien par groupe, pour pouvoir en couper un seul.');
  if (b.dataset.openProject) return askAccess({ projectId: b.dataset.openProject }, `Les nouvelles de « ${b.dataset.name} »`, 'Une autre app, comme la Console, montrera les nouvelles de ce projet, et rien d’autre de Radar. Donne une clé par app, pour pouvoir en couper une seule.');
  if (b.id === 'cr-open') return askAccess({ creations: true }, 'Une adresse pour tes outils', 'Elle montre tout ce que tu as publié ici, et rien d’autre de Radar. C’est privé : garde-la pour toi.');
  if (b.id === 'acc-close') return $('acc-dlg').close();
  if (b.dataset.copy) {
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
      b.textContent = 'Copié';
    } catch {
      b.previousElementSibling.select(); // the browser refuses: ready to copy by hand
    }
    return;
  }
  if (b.id === 'rp-close') return $('rp-dlg').close();
  if (b.id === 'rp-print') return $('rp-frame').contentWindow.print();
  if (b.id === 'src-find') return searchSource();
  if (b.id === 'src-link-save') return saveLink();
  if (b.dataset.pack) return addPack(b);
  if (b.id === 'rel-save') return saveRelevance(relevanceBody(Object.fromEntries(REL.map((k) => [k, $(`rel-${k}`).value]))));
  if (b.id === 'rel-off') return saveRelevance(null);
  if (b.id === 'src-offers-find') return findOffers();
  if (b.dataset.offer) {
    $('src-link').value = b.dataset.offer;
    $('src-offers').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    return saveLink();
  }
  if (b.id === 'src-at-save') return saveProgress();
  if (b.dataset.unsource) return removeSource(b);
  if (b.dataset.editSource) {
    const s = srcList.find((x) => x.id === b.dataset.editSource);
    if (s) editSource(s);
    return;
  }
  if (b.id === 'src-cancel') {
    if (srcEdit) editSource(null);
    else $('src-dlg').close();
    return;
  }
  if (b.dataset.del) {
    const f = fol(b.dataset.del);
    if (f) deleteFollow(f);
    return;
  }
  if (b.id === 'undo' && lastUndo) {
    const undo = lastUndo;
    lastUndo = null;
    $('toast').classList.remove('on');
    undo();
    return;
  }
  if (b.id === 'go') {
    if (timer) {
      clearInterval(timer);
      timer = null;
      renderFeed();
      return;
    }
    timer = setInterval(() => {
      left--;
      const c = $('clock');
      if (c) c.textContent = fmtClock(left);
      if (left <= 0) {
        clearInterval(timer);
        timer = null;
        unlocked = true;
        timerDone = true;
        left = 1500;
        render();
        toast(rewardPick(visibleFollows(), pickId) ? 'Session terminée : ton fil est débloqué, et une récompense t’attend' : 'Session terminée : ton fil est débloqué');
      }
    }, 1000);
    renderFeed();
    return;
  }
  if (b.id === 'skip') {
    clearInterval(timer);
    timer = null;
    unlocked = true;
    render();
    return;
  }
  if (b.id === 'signin') return signedIn(signInWithPasskey(api), 'Connecté');
  if (b.id === 'add-passkey') return signedIn(addPasskey(), 'Passkey ajoutée');
  if (b.id === 'export') {
    window.location.assign('/api/account/export');
    return;
  }
  if (b.id === 'github-run') {
    b.disabled = true;
    b.textContent = 'Export en cours…';
    try {
      toast(githubExportDone(await api.runGithubExport()));
    } catch (err) {
      failed(err);
    } finally {
      b.disabled = false;
      b.textContent = 'Exporter vers GitHub';
    }
    return;
  }
  if (b.id === 'logout') {
    try {
      await api.authPost('logout');
      api.forget();
      showSignin('Déconnecté.');
    } catch (err) {
      failed(err);
    }
    return;
  }
  if (b.id === 'delete-account') {
    if (!window.confirm('Supprimer ton compte, tes suivis, tes nouveautés et tes passkeys ? C’est définitif.')) return;
    try {
      await sure(() => api.deleteAccount());
      api.forget();
      showSignin('Compte supprimé.');
    } catch (err) {
      failed(err);
    }
  }
});

// a slider moves the feed at once; the panel itself stays, so the slider keeps the pointer
document.addEventListener('input', (e) => {
  const key = e.target.dataset && e.target.dataset.weight;
  if (key) {
    draft = withWeight(algorithm(), key, Number(e.target.value));
    e.target.parentElement.querySelector('output').textContent = e.target.value;
    $('algo-save').disabled = $('algo-cancel').disabled = false;
    renderRanked();
  }
  if (e.target.id === 'lib-q') renderLibrary();
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'algo-profile') {
    const active = e.target.value;
    if (keeper.tried()) setAlgorithm({ ...algorithm(), active });
    else void keepAlone((algo) => ({ ...algo, active }));
  }
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'acc-form') {
    e.preventDefault();
    if (!$('acc-create').hidden) createAccess();
    return;
  }
  if (e.target.id !== 'algo-new') return;
  e.preventDefault();
  const next = withProfile(algorithm(), $('algo-name').value);
  if (next !== algorithm()) {
    $('algo-name').value = '';
    setAlgorithm(next);
  }
  else toast('Donne un nom qui n’existe pas encore');
});

$('signup').addEventListener('submit', (e) => {
  e.preventDefault();
  const displayName = $('signup-name').value.trim();
  const invite = $('signup-code').value.trim();
  if (displayName) signedIn(registerPasskey(api, { displayName, invite, deviceLabel: deviceLabel() }), `Bienvenue, ${displayName}`);
});

$('add-cat').innerHTML = Object.keys(CATS).map((k) => `<option value="${k}">${CATS[k].n}</option>`).join('');

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('add-name').value.trim();
  if (!name) return;
  // « À voir » adds it to the watchlist (not started yet); « Suivre » follows it now
  const status = e.submitter && e.submitter.dataset.status === 'watchlist' ? 'watchlist' : 'active';
  try {
    S.follows.unshift(await api.addFollow({ name, category: $('add-cat').value, status }));
    $('add-name').value = '';
    render();
    toast(status === 'watchlist' ? `${name} ajouté à ta liste « À voir »` : `${name} ajouté : le radar surveille`);
  } catch (err) {
    failed(err);
  }
});

$('reward').addEventListener('change', async (e) => {
  const reward = e.target.checked;
  try {
    S.settings = await api.patchSettings({ reward });
    unlocked = false;
    timerDone = false;
    render();
    toast(reward ? 'Mode récompense activé' : 'Mode récompense désactivé');
  } catch (err) {
    e.target.checked = !reward;
    failed(err);
  }
});

$('focus-bridge').addEventListener('change', async (e) => {
  const focusBridge = e.target.checked;
  try {
    S.settings = await api.patchSettings({ focusBridge });
    unlocked = false;
    await refreshReward();
    render();
    const lock = rewardLock(S.settings, S.reward, false);
    toast(!focusBridge ? 'Le minuteur de la page débloque le fil' : lock.mode === 'focus' ? 'App Focus débloque le fil' : 'App Focus indisponible ici : le minuteur de la page reste');
  } catch (err) {
    e.target.checked = !focusBridge;
    failed(err);
  }
});

$('discover-on').addEventListener('change', async (e) => {
  const discover = e.target.checked;
  try {
    S.settings = await api.patchSettings({ discover });
    renderDiscover();
    toast(discover ? 'Radar cherche : reviens dans une minute' : 'Propositions coupées');
  } catch (err) {
    e.target.checked = !discover;
    failed(err);
  }
});

$('dg-freq').addEventListener('change', async (e) => {
  const digestFrequency = e.target.value;
  try {
    S.settings = await api.patchSettings({ digestFrequency });
    S.digest = await api.digest();
    render();
    toast(digestFrequency === 'off' ? 'Digest désactivé' : digestFrequency === 'daily' ? 'Un digest chaque jour' : 'Un digest chaque lundi');
  } catch (err) {
    e.target.value = S.settings.digestFrequency || 'weekly';
    failed(err);
  }
});

const videos = setupVideos({ card: (n) => itemCard(n), items: () => S.items, follows: visibleFollows });

const recipes = setupRecipes({
  api,
  toast,
  failed,
  added(follows) {
    const ids = new Set(follows.map((f) => f.id));
    S.follows = [...follows, ...S.follows.filter((f) => !ids.has(f.id))];
    render();
  },
});

const audio = setupAudio({ api, toast, failed });

const signals = setupSignals({ api, toast, items: () => S.items, follows: visibleFollows, algorithm, keepAlone });

const start = setupStart({
  api,
  toast,
  failed,
  state: () => S,
  follows: visibleFollows,
  openRecipe(id) {
    document.querySelector('[role=tab][data-v=suivis]').click();
    recipes.open(id);
  },
  added(follow) {
    S.follows = [follow, ...S.follows.filter((f) => f.id !== follow.id)];
    render();
  },
});

const actions = setupActions({
  follows: visibleFollows,
  items: () => S.items,
  accesses: (projectId) => accessList((x) => x.projectId === projectId),
  canOpen: () => Boolean(S.sharing),
  api,
  toast,
  failed,
  changed(links) {
    S.links = links;
    renderFeed();
    renderLibrary();
  },
});

const creations = setupCreations({
  api,
  toast,
  failed,
  accesses: () => accessList((x) => x.creations),
  canOpen: () => Boolean(S.sharing),
  // asked each time: an address may have been given on another device
  readers: async () => (await api.accesses()).accesses.filter((x) => x.creations).map((x) => x.name),
  published: () => void proposals.refresh(),
});
const proposals = setupProposals({ api, toast, failed, publish: creations.propose, goToSettings: () => document.querySelector('[role=tab][data-v=digest]').click() });

setupRecall({ api, failed });
const trials = setupTrials({
  api,
  toast,
  failed,
  changed(list) {
    S.trials = list;
    renderReports();
  },
});

setupLinks({
  follows: visibleFollows,
  publish(words) {
    document.querySelector('[role=tab][data-v=publier]').click();
    creations.write(words);
  },
  api,
  toast,
  failed,
  async added() {
    Object.assign(S, await api.load());
    render();
    await actions.refresh();
  },
});

const door = setupDoor({
  api,
  toast,
  failed,
  reload: load,
  addPasskey: () => signedIn(addPasskey(), 'Passkey ajoutée'),
});

const services = setupServices({ api, toast, failed });

window.addEventListener('online', load);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    /* no service worker (an http page that is not localhost): the app still works online */
  });
}

door
  .enter()
  .then(load)
  // A version that is out, and « Mettre à jour et relancer »: the kit's band, above every tab.
  .then(() => import('/kit/update.js'))
  .then(({ mountUpdate }) => mountUpdate({ app: 'Radar', into: 'main' }))
  .catch(() => undefined);
