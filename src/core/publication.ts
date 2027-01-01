// The sharing network's publication, version 1: the one form of whatever Radar gives to a reader elsewhere, and its
// standard feeds, JSON Feed 1.1 (https://jsonfeed.org/version/1.1) and RSS 2.0. What belongs to the reader never
// leaves: seen, kept, useful or not, priority, score, and the follow's id.
import type { Follow, Item } from "./model.ts";
import { publisherOf } from "./ranking.ts";
import { reportText, reportTitle } from "./report-html.ts";
import type { Report } from "./report.ts";

export type Visibility = "private" | "space" | "link" | "public";
export type PublicationType = "article" | "podcast" | "video" | "photo" | "artifact" | "app" | "code" | "note" | "report" | "event";

export interface Publication {
  v: 1;
  id: string;
  author: { kind: "person" | "agent" | "app" | "external"; name: string; model?: string };
  type: PublicationType;
  title: string;
  published_at: string;
  visibility: Visibility;
  origin: { kind: "channel" | "app" | "brain" | "external"; ref: string };
  /** Required but for an external origin. */
  channel?: string;
  summary?: string;
  /** Markdown. */
  body?: string;
  url?: string;
  media?: { kind: "image" | "audio" | "video" | "file"; url: string; alt?: string }[];
  tags?: string[];
  lang?: string;
  updated_at?: string;
}

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const https = (url: string | null): string | undefined => (url && /^https:\/\//i.test(url) ? url : undefined);

const TYPES: Record<string, PublicationType> = { youtube: "video", anilist: "video", venue: "event" };

/** An item as an external publication: its link and its summary, private to its reader. Null without an https link. */
export function publicationOfItem(item: Item & { summary: string }, follow: Follow): Publication | null {
  const url = https(item.url);
  const audio = https(item.audioUrl);
  if (!url && !audio) return null;
  const summary = cut(item.summary || item.detail, 500);
  return {
    v: 1,
    id: item.id,
    author: { kind: "external", name: publisherOf(item, follow) },
    type: audio ? "podcast" : (TYPES[item.source] ?? "article"),
    title: cut(item.title, 200),
    published_at: item.publishedAt ?? item.createdAt,
    visibility: "private",
    origin: { kind: "external", ref: `${item.source}:${item.externalId}` },
    ...(summary && { summary }),
    ...(url && { url }),
    ...(audio && { media: [{ kind: "audio" as const, url: audio }] }),
  };
}

/** A report as its readers get it: without the user's own sources gone silent, nor what is proposed to them. */
export function sharedReport(r: Report): Report {
  const content = { ...r.content, silent: [] };
  delete content.discovery;
  if (content.question) content.question = { before: null };
  return { ...r, content };
}

/** A report in its channel. `url` is its page, when the reader has one. */
export function publicationOfReport(r: Report, p: { id: string; channel: string; visibility: Visibility; url?: string }): Publication {
  const shared = sharedReport(r);
  const { found, favourite } = shared.content;
  const url = https(p.url ?? null);
  return {
    v: 1,
    id: p.id,
    channel: p.channel,
    author: { kind: "app", name: "Radar" },
    type: "report",
    title: cut(reportTitle(shared), 200),
    summary: cut(`${found} ${found > 1 ? "contenus retenus" : "contenu retenu"}.${favourite ? ` Coup de cœur : ${favourite.title}` : ""}`, 500),
    body: reportText(shared),
    ...(url && { url }),
    lang: "fr",
    published_at: r.createdAt,
    visibility: p.visibility,
    origin: { kind: "app", ref: "radar" },
  };
}

export interface Feed {
  title: string;
  description: string;
  /** Its page and its own address; a feed's address holds its token, as its reader already knows. */
  page?: string;
  self: string;
  publications: Publication[];
}

const MIME: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", aac: "audio/aac", wav: "audio/wav" };
/** An image is always the JPEG Radar made. */
const mimeOf = ({ kind, url }: { kind: string; url: string }): string =>
  kind === "image" ? "image/jpeg" : MIME[/\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? ""] ?? "audio/mpeg";

export function jsonFeed(f: Feed): object {
  return {
    version: "https://jsonfeed.org/version/1.1",
    title: f.title,
    description: f.description,
    ...(f.page && { home_page_url: f.page }),
    feed_url: f.self,
    language: "fr",
    items: f.publications.map((p) => ({
      id: p.id,
      ...(p.url && { url: p.url }),
      title: p.title,
      content_text: p.body ?? p.summary ?? p.title,
      ...(p.summary && { summary: p.summary }),
      date_published: p.published_at,
      ...(p.updated_at && { date_modified: p.updated_at }),
      authors: [{ name: p.author.name }],
      ...(p.tags && { tags: p.tags }),
      ...(p.lang && { language: p.lang }),
      ...(p.media && { attachments: p.media.map((m) => ({ url: m.url, mime_type: mimeOf(m), ...(m.alt && { title: m.alt }) })) }),
      _sigma: { v: p.v, type: p.type, ...(p.channel && { channel: p.channel }), visibility: p.visibility, origin: p.origin, author: p.author },
    })),
  };
}

/** Text for an XML file: escaped, without the characters XML forbids. */
const xml = (s: string): string =>
  s
    .replace(/\p{Surrogate}/gu, "\ufffd")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function rssFeed(f: Feed): string {
  const items = f.publications.map((p) => {
    const file = p.media?.find((m) => m.kind === "audio" || m.kind === "image");
    const link = p.url ?? file?.url;
    return [
      "<item>",
      `<title>${xml(p.title)}</title>`,
      link ? `<link>${xml(link)}</link>` : "",
      `<guid isPermaLink="false">${xml(p.id)}</guid>`,
      `<pubDate>${new Date(p.published_at).toUTCString()}</pubDate>`,
      `<dc:creator>${xml(p.author.name)}</dc:creator>`,
      `<description>${xml(p.summary ?? p.title)}</description>`,
      file ? `<enclosure url="${xml(file.url)}" length="0" type="${mimeOf(file)}"/>` : "",
      "</item>",
    ].join("");
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<title>${xml(f.title)}</title><link>${xml(f.page ?? f.self)}</link><description>${xml(f.description)}</description><language>fr</language>
<atom:link href="${xml(f.self)}" rel="self" type="application/rss+xml"/>
${items.join("\n")}
</channel></rss>`;
}
