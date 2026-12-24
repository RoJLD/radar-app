// RSS 2.0 and Atom feeds (topics' news, a blog): the family-agnostic first source. Polite: one conditional GET per
// check (ETag, Last-Modified), a 15 s timeout, at most 2 MB read. YouTube's feeds are refused: its robots.txt
// disallows them (ddr-2026-12-07-radar-how-to-read-a-youtube-channel); a channel goes through youtube.ts.
import { XMLParser } from "fast-xml-parser";
import { InputError } from "../core/model.ts";
import { ENTRY_KINDS, SourceError, USER_AGENT, httpUrl, readCapped, type Adapter, type Entry, type EntryKind } from "../core/sources.ts";

export const MAX_BYTES = 2 * 1024 * 1024;

/** Whether an address is on YouTube (youtube.com and its subdomains, youtu.be). */
export const isYouTube = (url: string): boolean => {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};
const TIMEOUT_MS = 15_000;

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

/** A feed's entries, newest first as the feed gives them; throws SourceError on what is not RSS nor Atom. */
export function parseFeed(xml: string, kind: EntryKind): Entry[] {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true, htmlEntities: true }).parse(xml) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (doc.rss?.channel || doc["rdf:RDF"]) {
    const items = asArray(doc.rss?.channel?.item ?? doc["rdf:RDF"]?.item);
    return items.flatMap((it: Record<string, unknown>) => {
      const link = text(it.link);
      const id = text(it.guid) || link || `${text(it.title)}|${text(it.pubDate)}`;
      const title = text(it.title) || link;
      return id && title ? [{ externalId: id, kind, title, url: link || null, publishedAt: iso(it.pubDate ?? it["dc:date"]) }] : [];
    });
  }
  if (doc.feed) {
    return asArray(doc.feed.entry).flatMap((e: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const links = asArray(e.link) as Record<string, string>[];
      const link = (links.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? links[0])?.["@_href"] ?? "";
      const id = text(e["yt:videoId"]) || text(e.id) || link;
      const title = text(e.title) || link;
      return id && title ? [{ externalId: id, kind, title, url: link || null, publishedAt: iso(e.published ?? e.updated) }] : [];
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
    const entries = parseFeed(await readCapped(res, MAX_BYTES, "the feed"),(settings.kind as EntryKind) ?? "article");
    const next: Cursor = {};
    const etag = res.headers.get("etag");
    const lm = res.headers.get("last-modified");
    if (etag) next.etag = etag;
    if (lm) next.lastModified = lm;
    return { entries, cursor: Object.keys(next).length ? JSON.stringify(next) : null };
  },
};
