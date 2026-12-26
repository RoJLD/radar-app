// The events a public calendar announces: an iCalendar address (RFC 5545, the « s'abonner à l'agenda » link of a town, a
// venue, an association, a conference) or a page that describes its events for the search engines (schema.org's Event).
// Each event to come is an entry once, told again when its date changes; the nearest ones are the releases to come, so
// they reach the agenda. Words can narrow a town's whole calendar.
import { parse } from "node-html-parser";
import { MAX_UPCOMING } from "../core/ingest.ts";
import { SourceError, sha256, type Adapter } from "../core/sources.ts";
import { said, thingsOf, type Thing } from "./jsonld.ts";
import { publicUrl, readPolitely, type PoliteCursor } from "./polite.ts";
import { checkMatch, plain } from "./venue.ts";

const DAY = 86_400_000;
const MAX_SUMMARY = 5000;
/** Where a calendar that names no time zone is read. */
const HOME_ZONE = "Europe/Paris";

export interface PublicEvent {
  id: string;
  title: string;
  /** Its start, an ISO instant; a whole day starts at midnight. */
  start: string;
  /** Whether it has a time, or only a day. */
  timed: boolean;
  end: string | null;
  place: string;
  summary: string;
  url: string | null;
}

/** The instant of a local time in a zone (an unknown zone reads as HOME_ZONE). */
export function instantIn(y: number, mo: number, d: number, h: number, mi: number, zone: string): Date {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  let format: Intl.DateTimeFormat;
  const options = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" } as const;
  try {
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone });
  } catch {
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: HOME_ZONE });
  }
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(format.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - t;
  };
  const first = asUtc - offsetAt(asUtc);
  return new Date(asUtc - offsetAt(first));
}

/** A date as a calendar or a page writes it; null when it is none. */
export function whenOf(value: string, zone = HOME_ZONE): { at: string; timed: boolean } | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ](\d{2}):?(\d{2})(?::?\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1, 6).map((x) => Number(x ?? 0)) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const timed = m[4] !== undefined;
  if (!m[6]) return { at: instantIn(y, mo, d, h, mi, zone).toISOString(), timed };
  const off = m[6] === "Z" ? 0 : (m[6][0] === "-" ? -1 : 1) * (Number(m[6].slice(1, 3)) * 60 + Number(m[6].slice(-2)));
  return { at: new Date(Date.UTC(y, mo - 1, d, h, mi) - off * 60_000).toISOString(), timed };
}

const http = (v: string, base?: string): string | null => {
  try {
    const u = new URL(v, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};
const flat = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** The events of an iCalendar text; the cancelled ones left out. A repeated event counts for its first date only. */
export function icsEvents(text: string): { name: string; events: PublicEvent[] } {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const unescape = (s: string) => s.replace(/\\([\\;,nN])/g, (_, c: string) => (/n/i.test(c) ? " " : c));
  const events: PublicEvent[] = [];
  let name = "";
  let zone = HOME_ZONE;
  let props: Map<string, { value: string; zone?: string }> | null = null;
  let inner = 0;
  for (const line of lines) {
    const m = /^([A-Za-z-]+)((?:;[^:;="]+=(?:"[^"]*"|[^:;"]*))*):(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toUpperCase();
    const value = m[3]!;
    if (key === "BEGIN" && value === "VEVENT") {
      props = new Map();
      inner = 0;
    } else if (key === "BEGIN" && props) inner++; // an alarm inside the event has its own description
    else if (key === "END" && props && value !== "VEVENT") inner--;
    else if (key === "END" && props) {
      const get = (k: string) => props!.get(k)?.value ?? "";
      const at = (k: string) => {
        const p = props!.get(k);
        return p ? whenOf(p.value, p.zone ?? zone) : null;
      };
      const start = at("DTSTART");
      const title = flat(unescape(get("SUMMARY")));
      if (start && title && get("STATUS").toUpperCase() !== "CANCELLED") {
        events.push({ id: get("UID") || title, title, start: start.at, timed: start.timed, end: at("DTEND")?.at ?? null, place: flat(unescape(get("LOCATION"))), summary: flat(unescape(get("DESCRIPTION"))), url: http(get("URL")) });
      }
      props = null;
    } else if (props && !inner) {
      if (!props.has(key)) props.set(key, { value, zone: /;TZID="?([^":;]+)"?/i.exec(m[2]!)?.[1] });
    } else if (key === "X-WR-CALNAME") name = flat(unescape(value));
    else if (key === "X-WR-TIMEZONE") zone = value.trim();
  }
  return { name, events };
}

/** The events a page describes in its schema.org data. */
export function pageEvents(html: string, pageUrl: string): { name: string; events: PublicEvent[] } {
  const root = parse(html);
  const events = thingsOf(root, /(Event|Festival|EventSeries)$/).flatMap((e: Thing): PublicEvent[] => {
    const title = flat(said(e.name));
    const start = whenOf(said(e.startDate));
    if (!title || !start || /Cancelled$/.test(said(e.eventStatus))) return [];
    const place = e.location as Thing | undefined;
    const town = said((place?.address as Thing | undefined)?.addressLocality);
    const url = http(said(e.url), pageUrl) ?? pageUrl;
    return [{ id: said(e["@id"]) || `${title}|${url}`, title, start: start.at, timed: start.timed, end: whenOf(said(e.endDate))?.at ?? null, place: [...new Set([said(place), town])].filter(Boolean).join(", "), summary: flat(said(e.description)), url }];
  });
  return { name: flat(root.querySelector("title")?.text ?? ""), events };
}

const say = (e: PublicEvent) =>
  new Date(e.start).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", ...(e.timed && { hour: "2-digit", minute: "2-digit" }), timeZone: HOME_ZONE });

export const events: Adapter = {
  id: "events",
  label: "Agenda public (concerts, expos, associations, conférences)",
  hint: "L'adresse d'un agenda au format iCal (.ics), ou d'une page d'événements qui les décrit pour les moteurs de recherche",
  families: ["lieu", "theme", "personne"],
  fields: [{ key: "match", label: "Ne garder que les événements qui citent un de ces mots (séparés par des virgules, facultatif)", placeholder: "jazz, exposition, vide-grenier" }],
  normalise(ref, settings) {
    const match = checkMatch(settings.match);
    // webcal:// is how a site offers its calendar to a calendar app; it is read over https.
    return { ref: publicUrl(ref.trim().replace(/^webcals?:\/\//i, "https://")), settings: match ? { match } : {} };
  },
  async fetch({ ref, settings, cursor, fetch, now }) {
    const words = checkMatch(settings.match).split(",").map(plain).filter(Boolean);
    const c = (cursor ? JSON.parse(cursor) : {}) as PoliteCursor;
    const r = await readPolitely(ref, c, "text/calendar, text/html;q=0.9, */*;q=0.5", fetch, now);
    if (r.text === null) return { entries: [], cursor: JSON.stringify(r.cursor) };
    const isCalendar = /^\s*BEGIN:VCALENDAR/i.test(r.text);
    if (!isCalendar && r.type && !/html|xml/i.test(r.type)) throw new SourceError(`the address is neither a calendar nor a web page (${r.type.split(";")[0]})`);
    const found = isCalendar ? icsEvents(r.text) : pageEvents(r.text, ref);
    if (!isCalendar && !found.events.length) throw new SourceError("the page does not describe its events for the search engines: look for its calendar's address (.ics)");
    // An exhibition under way counts until its end; a day without a time until the next one.
    const until = (e: PublicEvent) => Date.parse(e.end ?? e.start) + (e.timed ? 0 : DAY);
    const kept = found.events
      .filter((e) => until(e) > now.getTime())
      .filter((e) => !words.length || words.some((w) => ` ${plain(`${e.title} ${e.place} ${e.summary}`)} `.includes(` ${w} `)))
      .sort((a, b) => a.start.localeCompare(b.start));
    const told = await Promise.all(kept.map(async (e) => ({ e, id: `event:${(await sha256(`${ref}\n${e.id}\n${e.start}`)).slice(0, 32)}` })));
    const line = (e: PublicEvent) => ({ kind: "programme" as const, title: e.title.slice(0, 300), url: e.url ?? (isCalendar ? null : ref) });
    return {
      ...(found.name && { name: found.name.slice(0, 300) }),
      cursor: JSON.stringify(r.cursor),
      entries: told.map(({ e, id }) => ({ externalId: id, ...line(e), detail: [say(e), e.place].filter(Boolean).join(" · ").slice(0, 300), ...(e.summary && { summary: e.summary.slice(0, MAX_SUMMARY) }) })),
      upcoming: told.filter(({ e }) => Date.parse(e.start) > now.getTime()).slice(0, MAX_UPCOMING).map(({ e, id }) => ({ externalId: id, ...line(e), ...(e.place && { detail: e.place.slice(0, 200) }), at: e.start })),
    };
  },
};
