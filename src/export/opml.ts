// OPML, the list of feeds every reader reads and writes: Radar's own out, another reader's in. A folder is a theme with
// its feeds, a feed outside a folder a theme of its own; `category` says a follow that is not a theme, for Radar's own files.
// A YouTube channel is its feed's address, which Radar turns back into the channel: it reads no YouTube feed.
import { XMLParser } from "fast-xml-parser";
import { CATEGORIES, InputError, type Category, type Follow } from "../core/model.ts";
import type { Adapter } from "../core/sources.ts";
import { RestoreError, type ExportData, type ExportedFollow } from "./restore.ts";
import type { ExportSource } from "./github.ts";

const CHANNEL_FEED = "https://www.youtube.com/feeds/videos.xml?channel_id=";
const MAX_FEEDS = 2000;
const xml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/\p{Cc}/gu, " ");

/** A channel known by its @name alone has no feed's address to give. */
const feedOf = (s: ExportSource): string | null => {
  if (s.source === "rss") return s.ref;
  const channel = s.source === "youtube" && /(?:^|\/channel\/)(UC[\w-]{22})$/.exec(s.ref)?.[1];
  return channel ? CHANNEL_FEED + channel : null;
};

/** The follows that have a feed, each a folder; the other sources (a work, a price, an alert) have no place in an OPML. */
export function writeOpml(follows: readonly (Pick<Follow, "name" | "category"> & { sources: readonly (ExportSource & { name?: string | null })[] })[]): string {
  const folders = follows.flatMap((f) => {
    const feeds = f.sources.flatMap((s) => {
      const url = feedOf(s);
      const name = xml(s.name || url || "");
      return url ? [`      <outline type="rss" text="${name}" title="${name}" xmlUrl="${xml(url)}"/>`] : [];
    });
    return feeds.length ? [`    <outline text="${xml(f.name)}" title="${xml(f.name)}" category="/radar/${f.category}">\n${feeds.join("\n")}\n    </outline>`] : [];
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Radar</title></head>\n  <body>\n${folders.join("\n")}\n  </body>\n</opml>\n`;
}

type Outline = Record<string, unknown>;
const outlines = (o: unknown): Outline[] => (o && typeof o === "object" ? [(o as Outline).outline ?? []].flat().filter((x): x is Outline => typeof x === "object" && x !== null) : []);
const attr = (o: Outline, name: string): string => String(o[`@_${name}`] ?? "").replace(/\s+/g, " ").trim();

/** The feeds of an OPML as follows to merge; `refused`: the addresses Radar cannot read. */
export function parseOpml(text: string, adapters: Record<string, Adapter>, now: () => Date = () => new Date()): ExportData & { refused: number } {
  let body: unknown;
  try {
    const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true, htmlEntities: true, parseAttributeValue: false }).parse(text) as { opml?: { body?: unknown } };
    body = doc.opml?.body;
  } catch {
    body = undefined;
  }
  if (body === undefined) throw new RestoreError("ce fichier OPML est abîmé, ou n’en est pas un");
  const themes = new Map<string, ExportedFollow>();
  const [createdAt, seen] = [now().toISOString(), new Set<string>()];
  let refused = 0;
  const sourceOf = (url: string): ExportSource | null => {
    try {
      const channel = /[?&]channel_id=(UC[\w-]{22})(&|$)/.exec(url)?.[1];
      const [adapter, ref] = channel && /^https?:\/\/(www\.)?youtube\.com\//i.test(url) ? [adapters.youtube, channel] : [adapters.rss, url];
      return adapter ? { source: adapter.id, ...adapter.normalise(ref, {}) } : null;
    } catch (e) {
      if (e instanceof InputError) return null;
      throw e;
    }
  };
  const add = (theme: { name: string; category: Category } | null, o: Outline) => {
    if (seen.size >= MAX_FEEDS) throw new RestoreError(`ce fichier a plus de ${MAX_FEEDS} flux : sépare-le en plusieurs`);
    const url = attr(o, "xmlUrl");
    const source = sourceOf(url);
    seen.add(url);
    if (!source) return void refused++;
    const { name, category } = theme ?? { name: (attr(o, "title") || attr(o, "text") || new URL(url).hostname).slice(0, 200), category: "theme" as const };
    const key = `${category} ${name.toLowerCase()}`;
    const follow = themes.get(key) ?? { id: `opml-${crypto.randomUUID()}`, name, category, kind: null, status: "active" as const, progress: null, link: null, relevance: null, report: null, createdAt, sources: [] };
    themes.set(key, follow);
    if (!follow.sources.some((s) => s.source === source.source && s.ref === source.ref)) follow.sources.push(source);
  };
  const walk = (list: Outline[], theme: { name: string; category: Category } | null) => {
    for (const o of list) {
      if (attr(o, "xmlUrl")) add(theme, o);
      const inside = outlines(o);
      if (!inside.length) continue;
      const name = (attr(o, "title") || attr(o, "text")).slice(0, 200);
      const said = CATEGORIES.find((c) => attr(o, "category") === `/radar/${c}`);
      walk(inside, name ? { name, category: said ?? "theme" } : theme);
    }
  };
  walk(outlines(body), null);
  if (!themes.size && !refused) throw new RestoreError("ce fichier OPML n’a aucun flux");
  return { follows: [...themes.values()], seen: [], refused };
}
