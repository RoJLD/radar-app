// MangaUpdates (its public API, no key): a manga followed by its MangaUpdates address or id; each chapter released is
// an entry, whichever group or publisher released it (several releases of one chapter are one entry). Radar reads only
// the releases' metadata (title, chapter, group, date), never a chapter itself; the item links to the series' page.
// Polite: one request per check once the series is known (its title and page kept in the cursor), a 15 s timeout.
// the owner's choice, 2026-12-07 (ADR « Radar's release sources »): chapters through MangaUpdates, no site that refuses
// readers or publishes without the rights holders.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, type Adapter, type Entry, type SearchHit } from "../core/sources.ts";

export const MANGAUPDATES_API = "https://api.mangaupdates.com/v1";
const TIMEOUT_MS = 15_000;
/** The releases read per check, newest first: a few weeks of a weekly series with several groups. */
export const RELEASES_PER_CHECK = 40;

interface SeriesRecord {
  series_id: number;
  title: string;
  url?: string | null;
  type?: string | null;
  year?: string | null;
}
interface ReleaseRecord {
  id: number;
  title: string;
  volume: string | null;
  chapter: string | null;
  groups?: { name: string }[];
  release_date?: string | null;
  time_added?: { timestamp?: number } | null;
}

interface Cursor {
  /** The series' title as MangaUpdates gives it (its releases carry it) and its page. */
  title: string;
  url: string;
}

/** A series' page address, from its numeric id (MangaUpdates writes the id in base 36 in its addresses). */
export const seriesUrl = (id: number) => `https://www.mangaupdates.com/series/${id.toString(36)}`;

/** The MangaUpdates series id of a reference: a number, or a mangaupdates.com/series/<id in base 36>/… address. */
export function mangaupdatesId(ref: string): number {
  const s = ref.trim();
  if (/^\d{1,15}$/.test(s)) return Number(s);
  const m = /^https?:\/\/(?:www\.)?mangaupdates\.com\/series\/([0-9a-z]{1,12})(?:[/?#].*)?$/i.exec(s);
  const id = m ? parseInt(m[1]!, 36) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new InputError("ref", "must be a MangaUpdates series address (https://www.mangaupdates.com/series/…) or id");
  }
  return id;
}

async function ask<T>(fetchFn: typeof fetch, path: string, body?: unknown): Promise<T> {
  const res = await fetchFn(`${MANGAUPDATES_API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "user-agent": USER_AGENT, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) throw new SourceError("MangaUpdates knows no such series");
  if (res.status === 429) throw new SourceError("MangaUpdates' rate limit was reached; retried later");
  if (!res.ok) throw new SourceError(`MangaUpdates answered HTTP ${res.status}`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new SourceError("MangaUpdates' answer is not JSON");
  }
}

/** The entries of a release search: one per chapter (or volume) of the series, newest first, its groups named. */
export function chaptersOf(seriesId: number, series: Cursor, records: ReleaseRecord[]): Entry[] {
  const byKey = new Map<string, { r: ReleaseRecord; groups: string[] }>();
  for (const r of records) {
    // The search answers every series when its id is unknown: keep only the releases of this series.
    if (r.title.trim().toLowerCase() !== series.title.trim().toLowerCase()) continue;
    const key = r.chapter ? `ch${r.chapter}` : r.volume ? `v${r.volume}` : null;
    if (!key) continue;
    const seen = byKey.get(key);
    const groups = (r.groups ?? []).map((g) => g.name).filter(Boolean);
    if (seen) seen.groups.push(...groups.filter((g) => !seen.groups.includes(g)));
    else byKey.set(key, { r, groups });
  }
  return [...byKey.entries()].map(([key, { r, groups }]) => {
    const what = r.chapter ? `chapitre ${r.chapter}` : `volume ${r.volume}`;
    const added = r.time_added?.timestamp ? new Date(r.time_added.timestamp * 1000).toISOString() : null;
    return {
      externalId: `mangaupdates:${seriesId}:${key}`,
      kind: "chapter" as const,
      title: `${series.title} · ${what}`,
      detail: [r.volume && r.chapter ? `Volume ${r.volume}` : null, groups.length ? groups.join(", ") : null].filter(Boolean).join(" · "),
      url: series.url,
      publishedAt: added ?? (r.release_date ? `${r.release_date}T00:00:00.000Z` : null),
    };
  });
}

export const mangaupdates: Adapter = {
  id: "mangaupdates",
  label: "Manga (MangaUpdates)",
  hint: "L'adresse MangaUpdates du manga (https://www.mangaupdates.com/series/…), ou cherche-le par son nom",
  families: ["oeuvre"],
  normalise(ref) {
    return { ref: seriesUrl(mangaupdatesId(ref)), settings: {} };
  },
  async fetch({ ref, cursor, fetch }) {
    const id = mangaupdatesId(ref);
    let series = cursor ? (JSON.parse(cursor) as Cursor) : null;
    if (!series?.title) {
      const s = await ask<SeriesRecord>(fetch, `/series/${id}`);
      series = { title: s.title, url: s.url || seriesUrl(id) };
    }
    const answer = await ask<{ results?: { record: ReleaseRecord }[] }>(fetch, "/releases/search", {
      search: String(id),
      search_type: "series",
      orderby: "date",
      asc: "desc",
      perpage: RELEASES_PER_CHECK,
    });
    return { entries: chaptersOf(id, series, (answer.results ?? []).map((x) => x.record)), cursor: JSON.stringify(series) };
  },
  async search(q, { fetch }) {
    const answer = await ask<{ results?: { record: SeriesRecord }[] }>(fetch, "/series/search", { search: q, perpage: 10 });
    return (answer.results ?? []).map(({ record: s }): SearchHit => ({
      ref: seriesUrl(s.series_id),
      title: s.title,
      detail: [s.type, s.year].filter(Boolean).join(" · "),
      url: s.url || seriesUrl(s.series_id),
    }));
  },
};
