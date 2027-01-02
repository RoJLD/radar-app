// Radar's API client: the user API (SPEC §5.1) with a copy of the last feed kept in the browser, so the app opens
// offline on what it last saw. Writes need the network: a failed write throws, the page says so and keeps its state.

export class ApiError extends Error {
  constructor(status, message, field, code) {
    super(message);
    this.status = status; // 0 when the network or the server did not answer
    this.field = field;
    this.code = code; // « recheck »: the server wants the passkey again (the kit's signIn.sure)
  }
}

const SNAPSHOT = 'radar:snapshot';
/** The few words being written in the Publier tab, kept on this device until they are sent (creations.js). */
export const WRITTEN = 'radar:written';

export function createApi({ fetch = globalThis.fetch.bind(globalThis), storage = globalThis.localStorage, base = '', timeoutMs = 5000, now = () => new Date() } = {}) {
  async function call(method, path, body, wait = timeoutMs, keepalive = false) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), wait);
    let res;
    try {
      res = await fetch(base + path, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
        ...(keepalive ? { keepalive } : {}),
      });
    } catch {
      throw new ApiError(0, 'hors ligne : le serveur ne répond pas');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return null;
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* a body that is not JSON */
    }
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || `erreur ${res.status}`, data && data.field, data && data.code);
    return data;
  }

  const readSnapshot = () => {
    try {
      return JSON.parse(storage.getItem(SNAPSHOT));
    } catch {
      return null;
    }
  };
  const writeSnapshot = (s) => {
    try {
      storage.setItem(SNAPSHOT, JSON.stringify(s));
    } catch {
      /* storage full or refused: the app still works online */
    }
  };

  return {
    /**
     * Follows, items, settings and the digest. Online: fresh, and kept as the snapshot. Offline (no answer, a 5xx): the snapshot,
     * marked offline with the time it was saved. A 401 or another refusal is thrown.
     */
    async load() {
      try {
        const [follows, items, settings, digest] = await Promise.all([
          call('GET', '/api/follows'),
          call('GET', '/api/items'),
          call('GET', '/api/settings'),
          call('GET', '/api/digest'),
        ]);
        const snap = { follows, items, settings, digest, savedAt: now().toISOString() };
        writeSnapshot(snap);
        return { ...snap, offline: false };
      } catch (e) {
        const snap = readSnapshot();
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500) && snap) return { ...snap, offline: true };
        throw e;
      }
    },
    /** Who is signed in: {mode, user, passkeys}; a 401 when nobody is (passkey mode). */
    me: () => call('GET', '/auth/me'),
    /** Where the owner's devices reach this host: {origin, install, expiresAt}, or null. */
    phone: () => call('GET', '/api/phone'),
    /** What Radar does by itself, {sources, reports, ai}: on or off; null when the host decides. */
    services: () => call('GET', '/api/services'),
    setService: (id, on) => call('PATCH', `/api/services/${encodeURIComponent(id)}`, { on }),
    readSources: () => call('POST', '/api/services/sources/read', {}),
    /** Whether Radar starts with Windows: {state}; null elsewhere than on its own PC. */
    startup: () => call('GET', '/api/startup', undefined, 60000),
    setStartup: (on) => call('PUT', '/api/startup', { on }, 60000),
    /** {mode, invite}: whether a new account needs an invitation. */
    authMode: () => call('GET', '/auth/mode'),
    /** Whether this Radar is its owner's PC opened to their devices (src/auth/door.ts), which takes no new account. */
    doorHere: () => call('GET', '/api/opening').then(() => true, (e) => { if (e.status === 404 || e.status === 401) return false; throw e; }),
    authPost: (path, body = {}) => call('POST', `/auth/${path}`, body),
    deleteAccount: () => call('DELETE', '/api/account'),
    /** The private export to the user's GitHub repo: its state {repo, branch, missing, allowed, account}, and a run. */
    githubExport: () => call('GET', '/api/export/github'),
    runGithubExport: () => call('POST', '/api/export/github', {}),
    /** Forgets the offline copy (after a sign-out or an erasure: it was that account's). */
    forget: () => {
      try {
        storage.removeItem(SNAPSHOT);
        storage.removeItem(WRITTEN);
      } catch {
        /* nothing kept */
      }
    },
    addFollow: (f) => call('POST', '/api/follows', f),
    follows: () => call('GET', '/api/follows'),
    /** The feed's items (those of the follows « À voir » left out). */
    items: () => call('GET', '/api/items'),
    /** The source adapters: {id, label, families, hint, fields, search}. */
    sourceKinds: () => call('GET', '/api/source-kinds'),
    searchSource: (source, q) => call('GET', `/api/sources/${encodeURIComponent(source)}/search?q=${encodeURIComponent(q)}`),
    /** body: {source, ref, settings} (logic.js sourceBody). */
    addSource: (followId, body) => call('POST', `/api/follows/${encodeURIComponent(followId)}/sources`, body),
    /** Where a follow is watched: [{id, source, ref, settings, lastCheckedAt, nextDueAt, lastError, errorCount}]. */
    listSources: (followId) => call('GET', `/api/follows/${encodeURIComponent(followId)}/sources`),
    /** The reports, newest period first; the one of the period under way, built now; a report as a page. */
    reports: () => call('GET', '/api/reports'),
    buildReport: (followId) => call('POST', `/api/follows/${encodeURIComponent(followId)}/report`, {}),
    /** Where the reports' e-mails go: {to, missing, allowed}; and a trial. */
    mail: () => call('GET', '/api/mail'),
    testMail: () => call('POST', '/api/mail/test', {}, 45000),
    reportPage: (id, download = false) => `/api/reports/${encodeURIComponent(id)}/page${download ? '?download' : ''}`,
    /** What Radar proposes to follow; action: follow, watchlist, dismiss or restore. */
    suggestions: () => call('GET', '/api/suggestions'),
    answerSuggestion: (id, action) => call('POST', `/api/suggestions/${encodeURIComponent(id)}`, { action }),
    /** The ready-made themes: [{id, name, description, sources, followId}], and one added: {follow, added}. */
    packs: () => call('GET', '/api/packs'),
    addPack: (id) => call('POST', `/api/packs/${encodeURIComponent(id)}`, {}),
    /** A link sent to oneself, {url, title, note, followId}: {item, added}. */
    addLink: (body) => call('POST', '/api/links', body),
    /** A guided recipe, {recipe, name, precision, pages} -> {follows, added}; the limits read on the watched pages. */
    addRecipe: (body) => call('POST', '/api/recipes', body),
    /** What several publishers tell: [{ids, publishers, disputed, figures}], the ids of S.items. */
    stories: () => call('GET', '/api/stories'),
    /** The month told aloud: {voice, months: [{month, title, paragraphs, minutes, file}]}, null offline; its file made by the PC. */
    audio: () => call('GET', '/api/audio').catch(() => null),
    makeAudio: (month) => call('POST', `/api/audio/${encodeURIComponent(month)}`, {}, 200000),
    /** What rises: {recentDays, beforeDays, enough, rising: [{term, key, count, before, publishers, yours, ids}], contested: [{title, ids, publishers, disputed, figures}], debates: [{subject, for, against}]}; null offline. */
    signals: () => call('GET', '/api/signals').catch(() => null),
    /** The projects and the items that touch one, {projects, touches, decisions}; the actions prepared, and what Radar fills in for an item. */
    projects: () => call('GET', '/api/projects'),
    /** The projects of the user's brain on that machine: [{id, title, decisions}]; none elsewhere. */
    brain: () => call('GET', '/api/brain').catch(() => []),
    saveProject: (body) => call('POST', '/api/projects', body),
    deleteProject: (id) => call('DELETE', `/api/projects/${encodeURIComponent(id)}`),
    /** The ideas proposed for the projects, newest first: [{id, projectId, title, test, article, url, answer}]; answer: taken or refused. */
    ideas: () => call('GET', '/api/ideas'),
    answerIdea: (id, answer) => call('POST', `/api/ideas/${encodeURIComponent(id)}`, { answer }),
    /** What the user published themselves, newest first: [{id, type, title, body, url, theme, photo: {width, height}|null, photos: [{width, height}], createdAt, updatedAt}]. */
    creations: () => call('GET', '/api/creations'),
    /** Published, or corrected when it has an id; `photos`: each a JPEG in base 64, or the place of one it has. */
    /** The same, not finished: seen by the user alone, here only. `draft: true` in saveCreation keeps one. */
    creationDrafts: () => call('GET', '/api/creations/drafts'),
    saveCreation: (id, body) => (id ? call('PUT', `/api/creations/${encodeURIComponent(id)}`, body, 180000) : call('POST', '/api/creations', body, 180000)),
    /** What the user's other apps propose to publish: {available, apps: [{id, name, allowed}], proposals: [{ref, app, appName, type, title, body, url, at}], problem}. */
    proposals: () => call('GET', '/api/creations/proposals'),
    dismissProposal: (ref, dismissed) => call('POST', '/api/creations/proposals', { ref, dismissed }),
    allowApp: (id, allowed) => call('PUT', `/api/creations/apps/${encodeURIComponent(id)}`, { allowed }),
    deleteCreation: (id) => call('DELETE', `/api/creations/${encodeURIComponent(id)}`),
    draft: (itemId) => call('GET', `/api/items/${encodeURIComponent(itemId)}/draft`),
    actions: () => call('GET', '/api/actions'),
    addAction: (body) => call('POST', '/api/actions', body),
    patchAction: (id, patch) => call('PATCH', `/api/actions/${encodeURIComponent(id)}`, patch),
    deleteAction: (id) => call('DELETE', `/api/actions/${encodeURIComponent(id)}`),
    /** What the user tries from their reports, and their months: [{start, seen, kept, done, tried, worked}]. */
    trials: () => call('GET', '/api/trials'),
    addTrial: (body) => call('POST', '/api/trials', body),
    patchTrial: (id, patch) => call('PATCH', `/api/trials/${encodeURIComponent(id)}`, patch),
    deleteTrial: (id) => call('DELETE', `/api/trials/${encodeURIComponent(id)}`),
    balance: () => call('GET', '/api/balance'),
    products: () => call('GET', '/api/products'),
    deadlines: () => call('GET', '/api/deadlines'),
    removeSource: (id) => call('DELETE', `/api/sources/${encodeURIComponent(id)}`),
    /** Where the follow's sources say it can be watched or read: [{url, site, language, source}]. */
    followLinks: (followId) => call('GET', `/api/follows/${encodeURIComponent(followId)}/links`),
    patchFollow: (id, patch) => call('PATCH', `/api/follows/${encodeURIComponent(id)}`, patch),
    /** `leaving`: the page is closing, and the request goes on without it. */
    deleteFollow: (id, leaving = false) => call('DELETE', `/api/follows/${encodeURIComponent(id)}`, undefined, undefined, leaving),
    /** What the user says of an item: {feedback: 'useful'|'not'|null, saved}; and all of it forgotten. */
    rate: (id, patch) => call('PATCH', `/api/items/${encodeURIComponent(id)}`, patch),
    forgetFeedback: () => call('DELETE', '/api/feedback'),
    /** The channels: [{id, name, publications: [{id, visibility, reportId}]}]; a publication shared ('link') or not ('private'). */
    channels: () => call('POST', '/api/channels', {}).catch(() => call('GET', '/api/channels')), // up to date; as they are on a read-only host
    setVisibility: (id, visibility) => call('PATCH', `/api/publications/${encodeURIComponent(id)}`, { visibility }),
    /** The addresses that read a recipe's feed, a channel or a project: {origin, accesses: [{id, name, recipe, channelId, projectId, lastUsedAt}]}. */
    accesses: () => call('GET', '/api/accesses'),
    /** target: {recipe}, {channelId}, {projectId} or {creations: true}. The token is in this answer only: {access, token}. */
    openAccess: (name, target) => call('POST', '/api/accesses', { name, ...target }),
    cutAccess: (id) => call('DELETE', `/api/accesses/${encodeURIComponent(id)}`),
    /** What the user read or kept that answers a question: {words, period, scope, total, sources, missing, elsewhere, undated, ai}. */
    recall: (q, scope) => call('GET', `/api/recall?${new URLSearchParams(scope ? { q, scope } : { q })}`),
    /** The same with the AI's answer from its first sources: {text, cited}. */
    recallAnswer: (q, scope) => call('POST', '/api/recall/answer', { q, scope }, 100000),
    ai: () => call('GET', '/api/ai'),
    setSeen: (id, seen) => call('PATCH', `/api/items/${encodeURIComponent(id)}`, { seen }),
    patchSettings: (patch) => call('PATCH', '/api/settings', patch),
    /** The reward mode: {reward, focusBridge, bridge: {available, connected, why}, unlocked, until, session} (SPEC §5.5). */
    reward: () => call('GET', '/api/reward'),
    /** The hub's other apps' notices kept for the digest: [{title, body, app, at}]; none on a host without the hub. */
    hubDigest: () => call('GET', '/api/hub-digest').catch(() => []),
    /** The last finished period's digest: {frequency, digest, nextAt}. */
    digest: () => call('GET', '/api/digest'),
  };
}
