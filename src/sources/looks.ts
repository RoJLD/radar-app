// Where the proposals come from (core/suggest.ts): AniList for an anime followed, Apple's podcast search for a theme.
// Apple's search API is public and asks for no account; it is given two or three words of the theme, nothing else.
import { SourceError, USER_AGENT, readCapped } from "../core/sources.ts";
import { fitOf, searchesOf, type Look, type Proposal } from "../core/suggest.ts";
import { anilistId, recommendationsOf } from "./anilist.ts";
import { rss } from "./rss.ts";

const PODCASTS_API = "https://itunes.apple.com/search";
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 1024 * 1024;
/** The podcasts read before choosing one. */
const CANDIDATES = 6;

export const lookAnime: Look = ({ follow, refs, fetch }) => {
  const own = refs.find((r) => r.source === "anilist");
  if (!own) return null;
  return recommendationsOf(anilistId(own.ref), fetch).then((list) =>
    list.map((m) => ({
      kind: "work",
      source: "anilist",
      ref: m.url,
      title: m.title,
      detail: m.detail,
      url: m.url,
      why: [`Proche de « ${follow.name} », que tu suis`, `Recommandé par ${m.rating} personne${m.rating > 1 ? "s" : ""} sur AniList`],
      strength: m.rating,
    })),
  );
};

interface PodcastAnswer {
  results?: { feedUrl?: string; collectionName?: string; artistName?: string; collectionViewUrl?: string }[];
}

export const lookPodcast: Look = ({ follow, titles, known, fetch, now }) => {
  const r = follow.relevance;
  if (follow.category !== "theme" || !r) return null;
  return (async () => {
    const candidates = new Map<string, { title: string; by: string; url: string | null; search: string }>();
    for (const search of searchesOf(r, titles)) {
      const res = await fetch(`${PODCASTS_API}?${new URLSearchParams({ media: "podcast", country: "FR", limit: "10", term: search })}`, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new SourceError(`Apple's podcast search answered HTTP ${res.status}`);
      const { results = [] } = JSON.parse(await readCapped(res, MAX_BYTES, "the podcast search")) as PodcastAnswer;
      let taken = 0;
      for (const p of results) {
        let ref: string;
        try {
          ref = rss.normalise(p.feedUrl ?? "", {}).ref;
        } catch {
          continue;
        }
        if (taken >= CANDIDATES / 2 || candidates.has(ref) || known("rss", ref) || !p.collectionName) continue;
        candidates.set(ref, { title: p.collectionName, by: p.artistName ?? "", url: p.collectionViewUrl?.startsWith("https://") ? p.collectionViewUrl : null, search });
        taken++;
      }
    }
    let best: Proposal | null = null;
    for (const [ref, c] of [...candidates].slice(0, CANDIDATES)) {
      let entries;
      try {
        ({ entries } = await rss.fetch({ ref, settings: { kind: "article" }, cursor: null, fetch, now }));
      } catch {
        continue; // a feed that does not answer is not proposed
      }
      const fit = fitOf(r, entries, now);
      if (!fit || (best && best.strength >= fit.passing)) continue;
      const last = new Date(fit.last).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" });
      best = {
        kind: "feed",
        source: "rss",
        ref,
        title: c.title,
        detail: ["Podcast", c.by].filter(Boolean).join(" · "),
        url: c.url,
        why: [`${fit.passing} de ses ${fit.of} derniers épisodes passent le tri de « ${follow.name} »`, `Trouvé en cherchant « ${c.search} »`, `Dernier épisode le ${last}`],
        strength: fit.passing,
      };
    }
    return best ? [best] : [];
  })();
};

export const LOOKS: { look: Look; everyDays: number }[] = [
  { look: lookAnime, everyDays: 7 },
  { look: lookPodcast, everyDays: 30 },
];
