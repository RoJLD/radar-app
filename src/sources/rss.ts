// RSS 2.0 and Atom feeds (topics' news, a blog): the family-agnostic first source. Polite: one conditional GET per
// check (ETag, Last-Modified), a 15 s timeout, at most 8 MB read (a long podcast's feed holds hundreds of episodes).
// An article with an audio file is a podcast's episode. YouTube's feeds are refused: its robots.txt
// disallows them (ddr-2026-12-07-radar-how-to-read-a-youtube-channel); a channel goes through youtube.ts.
import { XMLParser } from "fast-xml-parser";
import { InputError } from "../core/model.ts";
import { ENTRY_KINDS, SourceError, USER_AGENT, httpUrl, readCapped, type Adapter, type Entry, type EntryKind } from "../core/sources.ts";

export const MAX_BYTES = 8 * 1024 * 1024;

/** Whether an address is on YouTube (youtube.com and its subdomains, youtu.be). */
export const isYouTube = (url: string): boolean => {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};
const TIMEOUT_MS = 15_000;
const MAX_SUMMARY = 5000;

interface Cursor {
  etag?: string;
  lastModified?: string;
}

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown): string => {
  if (v === undefined || v === null) return "";
  if (typeof v === "object") return text((v as Record<string, unknown>)["#text"]);
  return String(v).trim();
};
const iso = (v: unknown): string | null => {
  const t = Date.parse(text(v));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** HTML as plain text, its tags out and its spaces joined. */
const stripped = (v: unknown): string => text(v).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_SUMMARY);

/** An episode's length as itunes:duration gives it (« 1:22:02 », « 18:28 » or seconds), said « 1 h 22 » or « 18 min ». */
export function durationText(v: unknown): string {
  const s = text(v);
  if (!/^\d+(:\d{1,2}){0,2}$/.test(s)) return "";
  const minutes = Math.round(s.split(":").reduce((n, part) => n * 60 + Number(part), 0) / 60);
  if (!minutes) return "";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

const httpOnly = (v: unknown): string => (/^https?:\/\//i.test(text(v)) ? text(v) : "");

/** One RSS item: an article, a podcast's episode, or an article another site publishes (its <source> names it). */
function rssEntry(it: Record<string, unknown>, kind: EntryKind, feedTitle: string): Entry[] {
  const link = text(it.link);
  const enclosures = asArray(it.enclosure as Record<string, string> | Record<string, string>[] | undefined);
  const audioUrl = httpOnly(enclosures.find((e) => /^audio\//i.test(e?.["@_type"] ?? ""))?.["@_url"]);
  const url = link || audioUrl;
  const id = text(it.guid) || url || `${text(it.title)}|${text(it.pubDate)}`;
  const publisher = text(it.source);
  let title = text(it.title) || url;
  if (!id || !title) return [];
  // An aggregator (Google News) writes « Title - Publisher », and only repeats it in the description.
  const aggregated = Boolean(publisher) && title.endsWith(` - ${publisher}`);
  if (aggregated) title = title.slice(0, -` - ${publisher}`.length).trim() || title;
  const episode = Boolean(audioUrl) && (kind === "article" || kind === "podcast");
  const detail = episode ? [feedTitle, durationText(it["itunes:duration"])].filter(Boolean).join(" · ") : aggregated ? publisher : "";
  const summary = aggregated ? "" : stripped(it.description ?? it["itunes:summary"]);
  return [
    {
      externalId: id,
      kind: episode ? "podcast" : kind,
      title,
      url: url || null,
      publishedAt: iso(it.pubDate ?? it["dc:date"]),
      ...(detail && { detail: detail.slice(0, 300) }),
      ...(audioUrl && { audioUrl }),
      ...(summary && { summary }),
    },
  ];
}

/** Newest first, those without a date last: a check keeps the first ones only, and a search's feed is not in order. */
const newestFirst = (entries: Entry[]): Entry[] => [...entries].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));

const read = (xml: string) => new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true, htmlEntities: true }).parse(xml) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const titleOf = (doc: ReturnType<typeof read>): string => text(asArray((doc.rss?.channel ?? doc["rdf:RDF"]?.channel ?? doc.feed)?.title)[0]).slice(0, 300);

/** A feed's name and its entries (parseFeed). */
export function parseFeedNamed(xml: string, kind: EntryKind): { name: string; entries: Entry[] } {
  const doc = read(xml);
  return { name: titleOf(doc), entries: entriesOf(doc, kind) };
}

/** A feed's entries, in the feed's order; throws SourceError on what is not RSS nor Atom. */
export const parseFeed = (xml: string, kind: EntryKind): Entry[] => parseFeedNamed(xml, kind).entries;

function entriesOf(doc: ReturnType<typeof read>, kind: EntryKind): Entry[] {
  if (doc.rss?.channel || doc["rdf:RDF"]) {
    const items = asArray(doc.rss?.channel?.item ?? doc["rdf:RDF"]?.item);
    const feedTitle = titleOf(doc);
    return items.flatMap((it: Record<string, unknown>) => rssEntry(it, kind, feedTitle));
  }
  if (doc.feed) {
    return asArray(doc.feed.entry).flatMap((e: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const links = asArray(e.link) as Record<string, string>[];
      const link = (links.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? links[0])?.["@_href"] ?? "";
      const id = text(e["yt:videoId"]) || text(e.id) || link;
      const title = text(e.title) || link;
      const summary = stripped(e.summary);
      return id && title ? [{ externalId: id, kind, title, url: link || null, publishedAt: iso(e.published ?? e.updated), ...(summary && { summary }) }] : [];
    });
  }
  throw new SourceError("not an RSS or Atom feed");
}

export const rss: Adapter = {
  id: "rss",
  label: "Flux RSS ou Atom",
  hint: "Adresse du flux RSS ou Atom (un site d'actu, un blog…)",
  families: ["oeuvre", "personne", "lieu", "theme"],
  normalise(ref, settings) {
    const kind = settings.kind ?? "article";
    if (!ENTRY_KINDS.includes(kind as EntryKind)) throw new InputError("settings.kind", `kind must be one of ${ENTRY_KINDS.join(", ")}`);
    const url = httpUrl(ref);
    if (isYouTube(url)) throw new InputError("ref", "YouTube's feeds are not read (its robots.txt disallows them): use the « Chaîne YouTube » source");
    return { ref: url, settings: { kind } };
  },
  async fetch({ ref, settings, cursor, fetch }) {
    // A YouTube feed attached before ddr-2026-12-07-radar-how-to-read-a-youtube-channel is no longer read.
    if (isYouTube(ref)) throw new SourceError("YouTube's feeds are not read (its robots.txt disallows them): attach the channel as a « Chaîne YouTube » source instead");
    const c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
    const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5" };
    if (c.etag) headers["if-none-match"] = c.etag;
    if (c.lastModified) headers["if-modified-since"] = c.lastModified;
    const res = await fetch(ref, { headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 304) return { entries: [], cursor: cursor };
    if (!res.ok) throw new SourceError(`the feed answered HTTP ${res.status}`);
    const { name, entries } = parseFeedNamed(await readCapped(res, MAX_BYTES, "the feed"), (settings.kind as EntryKind) ?? "article");
    const next: Cursor = {};
    const etag = res.headers.get("etag");
    const lm = res.headers.get("last-modified");
    if (etag) next.etag = etag;
    if (lm) next.lastModified = lm;
    return { entries: newestFirst(entries), ...(name && { name }), cursor: Object.keys(next).length ? JSON.stringify(next) : null };
  },
};
