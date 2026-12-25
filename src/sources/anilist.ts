// AniList (GraphQL, no key): an anime followed by its AniList id or address; each episode aired is an entry, and the
// next ones scheduled are its releases to come (SPEC §5.6, for Envies' agenda over the hub's bus).
// Polite: one POST per check, none while the next episode has not aired yet (the cursor keeps its time), a 15 s
// timeout; AniList allows 90 requests a minute (30 while degraded) and only non-commercial, non-hoarding use.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, httpUrl, type Adapter, type Entry, type LinkOffer, type SearchHit, type Upcoming } from "../core/sources.ts";

export const ANILIST_API = "https://graphql.anilist.co";
const TIMEOUT_MS = 15_000;
/** The aired episodes read per check, newest first: more than a season, few enough for one page. */
export const EPISODES_PER_CHECK = 25;
/** The episodes to come read per check, soonest first: about a month of a weekly series. */
export const UPCOMING_PER_CHECK = 4;
/** The cursor's version: 2 since the coming episodes are read (a cursor without it asks once, to read them). */
const CURSOR_VERSION = 2;

const MEDIA_QUERY = `query ($id: Int, $n: Int, $m: Int) {
  Media(id: $id, type: ANIME) {
    id siteUrl episodes title { romaji english } nextAiringEpisode { episode airingAt }
    airingSchedule(notYetAired: true, perPage: $m) { nodes { episode airingAt } }
  }
  Page(perPage: $n) { airingSchedules(mediaId: $id, notYetAired: false, sort: TIME_DESC) { episode airingAt } }
}`;

const SEARCH_QUERY = `query ($q: String) {
  Page(perPage: 10) { media(search: $q, type: ANIME, sort: SEARCH_MATCH) { id siteUrl format seasonYear episodes title { romaji english } } }
}`;

/** The anime's official pages, as AniList lists them (wi-radar-link-from-sources): one request, on the user's click. */
const LINKS_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) { id externalLinks { url site type language isDisabled } }
}`;

interface LinksAnswer {
  Media: { id: number; externalLinks: { url: string | null; site: string | null; type: string | null; language: string | null; isDisabled: boolean | null }[] | null } | null;
}

/**
 * The streaming pages of an answer (type STREAMING, not disabled, a full http(s) address), once each, French first
 * (the page's language), then those without a language, then the others, in AniList's order within each.
 */
export function streamingLinksOf(data: LinksAnswer): LinkOffer[] {
  if (!data.Media) throw new SourceError("AniList knows no such anime");
  const seen = new Set<string>();
  const out: LinkOffer[] = [];
  for (const l of data.Media.externalLinks ?? []) {
    if (l.type !== "STREAMING" || l.isDisabled || !l.url || !l.site) continue;
    let url: string;
    try {
      url = httpUrl(l.url);
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, site: l.site, language: l.language || null });
  }
  const rank = (o: LinkOffer) => (o.language === "French" ? 0 : o.language ? 2 : 1);
  return out.map((o, i) => ({ o, i })).sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i).map((x) => x.o);
}

/** What AniList's members recommend beside an anime, the most recommended first. */
const RECOMMENDATIONS_QUERY = `query ($id: Int, $n: Int) {
  Media(id: $id, type: ANIME) { id recommendations(sort: RATING_DESC, perPage: $n) { nodes { rating mediaRecommendation { id type isAdult format seasonYear episodes title { romaji english } } } } }
}`;
const RECOMMENDATIONS = 8;

interface RecommendationsAnswer {
  Media: {
    id: number;
    recommendations: { nodes: ({ rating: number | null; mediaRecommendation: { id: number; type: string | null; isAdult: boolean | null; format: string | null; seasonYear: number | null; episodes: number | null; title: Title } | null } | null)[] | null } | null;
  } | null;
}

export async function recommendationsOf(id: number, fetchFn: typeof fetch): Promise<{ url: string; title: string; detail: string; rating: number }[]> {
  const data = await ask<RecommendationsAnswer>(fetchFn, RECOMMENDATIONS_QUERY, { id, n: RECOMMENDATIONS });
  if (!data.Media) throw new SourceError("AniList knows no such anime");
  return (data.Media.recommendations?.nodes ?? []).flatMap((n) => {
    const m = n?.mediaRecommendation;
    if (!m || m.type !== "ANIME" || m.isAdult || !n.rating || n.rating < 1 || !titleOf(m.title)) return [];
    return [{ url: animeUrl(m.id), title: titleOf(m.title), detail: detailOf(m), rating: n.rating }];
  });
}

interface Title {
  romaji?: string | null;
  english?: string | null;
}
interface Airing {
  episode: number;
  airingAt: number;
}
interface MediaAnswer {
  Media: {
    id: number;
    siteUrl: string;
    episodes: number | null;
    title: Title;
    nextAiringEpisode: Airing | null;
    /** Absent from an answer to the query before the coming episodes were read. */
    airingSchedule?: { nodes: (Airing | null)[] | null } | null;
  } | null;
  Page: { airingSchedules: { episode: number; airingAt: number }[] };
}
interface SearchAnswer {
  Page: { media: { id: number; siteUrl: string; format: string | null; seasonYear: number | null; episodes: number | null; title: Title }[] };
}

interface Cursor {
  /** CURSOR_VERSION; absent on a cursor written before the coming episodes were read. */
  v?: number;
  /** When the next episode airs (ISO): no need to ask before. */
  nextAiringAt?: string;
}

const titleOf = (t: Title): string => t.english || t.romaji || "";
const animeUrl = (id: number | string) => `https://anilist.co/anime/${id}`;

const detailOf = (m: { format: string | null; seasonYear: number | null; episodes: number | null }): string =>
  [m.format, m.seasonYear, m.episodes ? `${m.episodes} épisode${m.episodes > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ");

/** The AniList id of a reference: a number, or an anilist.co/anime/<id> address. */
export function anilistId(ref: string): number {
  const s = ref.trim();
  const m = /^(\d{1,9})$/.exec(s) ?? /^https?:\/\/(?:www\.)?anilist\.co\/anime\/(\d{1,9})(?:[/?#].*)?$/i.exec(s);
  if (!m) throw new InputError("ref", "must be an AniList anime id or address (https://anilist.co/anime/<id>)");
  return Number(m[1]);
}

async function ask<T>(fetchFn: typeof fetch, query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetchFn(ANILIST_API, {
    method: "POST",
    headers: { "user-agent": USER_AGENT, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let body: { data?: T; errors?: { message?: string }[] } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* not JSON: said below */
  }
  if (res.status === 404) throw new SourceError("AniList knows no such anime");
  if (res.status === 429) throw new SourceError("AniList's rate limit was reached; retried later");
  if (!res.ok || !body.data) throw new SourceError(`AniList answered HTTP ${res.status}${body.errors?.[0]?.message ? `: ${body.errors[0].message}` : ""}`);
  return body.data;
}

/** One episode of an answer, as the feed's entry it is or will be. */
function episodeOf(m: NonNullable<MediaAnswer["Media"]>, s: Airing) {
  return {
    externalId: `anilist:${m.id}:ep${s.episode}`,
    kind: "episode" as const,
    title: `${titleOf(m.title)} · épisode ${s.episode}`,
    detail: m.episodes ? `Épisode ${s.episode} sur ${m.episodes}` : `Épisode ${s.episode}`,
    url: m.siteUrl || animeUrl(m.id),
  };
}

/** The entries of an answer: each episode aired, newest first. */
export function episodesOf(data: MediaAnswer): Entry[] {
  const m = data.Media;
  if (!m) throw new SourceError("AniList knows no such anime");
  return data.Page.airingSchedules.map((s) => ({ ...episodeOf(m, s), publishedAt: new Date(s.airingAt * 1000).toISOString() }));
}

/**
 * The episodes to come of an answer, soonest first: those scheduled after `now`, once each, at most
 * UPCOMING_PER_CHECK; the next episode alone when the answer has no schedule.
 */
export function upcomingOf(data: MediaAnswer, now: Date): Upcoming[] {
  const m = data.Media;
  if (!m) throw new SourceError("AniList knows no such anime");
  const nodes = m.airingSchedule?.nodes ?? (m.nextAiringEpisode ? [m.nextAiringEpisode] : []);
  const seen = new Set<number>();
  return nodes
    .filter((s): s is Airing => Boolean(s) && Number.isInteger(s!.episode) && Number.isFinite(s!.airingAt) && s!.airingAt * 1000 > now.getTime())
    .sort((a, b) => a.airingAt - b.airingAt)
    .filter((s) => !seen.has(s.episode) && Boolean(seen.add(s.episode)))
    .slice(0, UPCOMING_PER_CHECK)
    .map((s) => ({ ...episodeOf(m, s), at: new Date(s.airingAt * 1000).toISOString() }));
}

export const anilist: Adapter = {
  id: "anilist",
  label: "Anime (AniList)",
  hint: "Le numéro AniList de l'anime, ou son adresse (https://anilist.co/anime/…), ou cherche-le par son nom",
  families: ["oeuvre"],
  normalise(ref) {
    return { ref: animeUrl(anilistId(ref)), settings: {} };
  },
  async fetch({ ref, cursor, fetch, now }) {
    const c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
    // the coming episodes stay as the last check read them until the next one airs
    if (c.v === CURSOR_VERSION && c.nextAiringAt && now.getTime() < Date.parse(c.nextAiringAt)) return { entries: [], cursor };
    const data = await ask<MediaAnswer>(fetch, MEDIA_QUERY, { id: anilistId(ref), n: EPISODES_PER_CHECK, m: UPCOMING_PER_CHECK });
    const entries = episodesOf(data);
    const upcoming = upcomingOf(data, now);
    const next = data.Media?.nextAiringEpisode;
    return {
      entries,
      upcoming,
      cursor: next ? JSON.stringify({ v: CURSOR_VERSION, nextAiringAt: new Date(next.airingAt * 1000).toISOString() } satisfies Cursor) : null,
    };
  },
  async search(q, { fetch }) {
    const data = await ask<SearchAnswer>(fetch, SEARCH_QUERY, { q });
    return data.Page.media.map((m): SearchHit => ({
      ref: animeUrl(m.id),
      title: titleOf(m.title),
      detail: detailOf(m),
      url: m.siteUrl || animeUrl(m.id),
    }));
  },
  async links(ref, { fetch }) {
    return streamingLinksOf(await ask<LinksAnswer>(fetch, LINKS_QUERY, { id: anilistId(ref) }));
  },
};
