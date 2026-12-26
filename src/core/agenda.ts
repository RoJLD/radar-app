// Radar's releases to come as Envies' agenda reads them (SPEC §5.6, wi-radar-calendar-events; envies SPEC §4.1): the
// retained state hub/radar/etat/agenda, version 1, data { items: [{ id, date (YYYY-MM-DD), heure? (HH:MM), titre,
// genre?, detail?, lien? }], updatedAt }. The date and the hour are the day and the time in the server's time zone,
// the one Envies' « today » uses on the same PC. Pure: the store gives the releases, the bus piece publishes.
export const AGENDA_STATE = "agenda";
/** The data's version, Envies' reader takes 1 only. */
export const AGENDA_VERSION = 1;
/** Envies keeps at most 500 items of a source. */
export const MAX_AGENDA_ITEMS = 500;
const MAX_TEXT = 200;

/** A release to come of one of the user's follows, with its follow, as the store gives it. */
export interface UpcomingRelease {
  externalId: string;
  kind: string;
  title: string;
  detail: string;
  url: string | null;
  /** ISO instant. */
  at: string;
  followId: string;
  followName: string;
  /** Where the user watches or reads the follow, when they set it. */
  followLink: string | null;
}

export interface AgendaItem {
  id: string;
  date: string;
  heure: string;
  titre: string;
  genre: string;
  detail?: string;
  lien?: string;
}

export interface AgendaData {
  items: AgendaItem[];
  updatedAt: string;
}

/** What an entry kind is called in the agenda (envies' `genre`). */
export const GENRES: Record<string, string> = {
  episode: "épisode",
  chapter: "chapitre",
  release: "sortie",
  video: "vidéo",
  programme: "spectacle",
  announcement: "annonce",
  article: "article",
  alert: "alerte",
};

const cut = (s: string, max = MAX_TEXT) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

const isHttp = (s: string | null): s is string => {
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
};

/** The day (YYYY-MM-DD) and the time (HH:MM) of an instant in a time zone (the server's by default). */
export function localDayAndHour(iso: string, timeZone?: string): { date: string; heure: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, heure: `${parts.hour}:${parts.minute}` };
}

/**
 * The agenda's items from the user's releases to come (soonest first, as the store gives them): one per external
 * id, at most MAX_AGENDA_ITEMS; what (the release's title), when (its day and hour), its kind, the follow it belongs
 * to with the release's detail, and a link: the follow's own (where the user watches it), else the source's page.
 */
export function agendaItems(releases: UpcomingRelease[], { timeZone }: { timeZone?: string } = {}): AgendaItem[] {
  const seen = new Set<string>();
  const items: AgendaItem[] = [];
  for (const r of releases) {
    const id = r.externalId.slice(0, MAX_TEXT);
    if (seen.has(id) || !r.title.trim()) continue;
    seen.add(id);
    const lien = isHttp(r.followLink) ? r.followLink : isHttp(r.url) ? r.url : null;
    const detail = [`Suivi : ${r.followName}`, r.detail].filter((s) => s && s.trim()).join(" · ");
    items.push({
      id,
      ...localDayAndHour(r.at, timeZone),
      titre: cut(r.title.trim()),
      genre: GENRES[r.kind] ?? r.kind,
      ...(detail && { detail: cut(detail) }),
      ...(lien && { lien }),
    });
    if (items.length >= MAX_AGENDA_ITEMS) break;
  }
  return items;
}
