// A page that has no feed: Radar keeps the page's text, line by line, and says what was added and what was removed
// since the last check. One item per check that found a change, its text in the summary, so a follow sorted by
// relevance only shows the changes that speak of its keywords. The page's furniture (menus, header, footer) is left
// out, and an area can be picked by a CSS selector. Lines are compared as a set: a page put in another order did not
// change. The limits it sets (« dépôt avant le 30 juin ») are its releases to come. Polite, as the venue's page: robots.txt first (once a day), one conditional GET, a 15 s timeout, 2 MB at most.
import { parse, type HTMLElement } from "node-html-parser";
import { deadlinesIn } from "../core/deadlines.ts";
import { MAX_UPCOMING } from "../core/ingest.ts";
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, httpUrl, readCapped, sha256, type Adapter, type Entry, type Upcoming } from "../core/sources.ts";
import { mayFetch } from "./robots.ts";
import { isYouTube } from "./rss.ts";
import { MAX_PAGE_BYTES, ROBOTS_EVERY_MS } from "./venue.ts";

const TIMEOUT_MS = 15_000;
/** The text kept from one check to the next; a longer page needs a selector. */
export const MAX_TEXT = 60_000;
/** Under this, the page is written by a script the check does not run, or it is a waiting page. */
const MIN_TEXT = 40;
const MAX_LINE = 500;
const MAX_TITLE = 280;
const MAX_SUMMARY = 5000;
const MAX_IGNORE = 200;

const NEVER_TEXT = "script, style, noscript, template, svg, iframe";
const FURNITURE = "nav, aside, form, dialog, [role=dialog], [role=navigation], [aria-hidden=true]";

interface Cursor {
  robotsAt?: string;
  etag?: string;
  lastModified?: string;
  /** What the page was read with: another selector or other words to ignore start again from the page as it is. */
  reads?: string;
  lines?: string[];
}

const squash = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function checkSelector(selector: unknown): string {
  if (selector === undefined || selector === null || selector === "") return "";
  if (typeof selector !== "string" || selector.length > 200) throw new InputError("settings.selector", "a CSS selector (200 characters at most)");
  try {
    parse("<div></div>").querySelectorAll(selector.trim());
  } catch {
    throw new InputError("settings.selector", "is not a valid CSS selector");
  }
  return selector.trim();
}

function checkIgnore(ignore: unknown): string {
  if (ignore === undefined || ignore === null || ignore === "") return "";
  if (typeof ignore !== "string" || ignore.length > MAX_IGNORE) throw new InputError("settings.ignore", `words separated by commas (${MAX_IGNORE} characters at most)`);
  return ignore.split(",").map(squash).filter(Boolean).join(", ");
}

/** A page's title and its lines of text, each once, without its furniture or the lines that hold a word to ignore. */
export function linesOf(html: string, selector = "", ignore = ""): { title: string; lines: string[] } {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
  const title = squash(root.querySelector("title")?.text ?? "");
  let areas: HTMLElement[];
  if (selector) {
    areas = root.querySelectorAll(selector);
    if (!areas.length) throw new SourceError("the selector matches nothing on the page: the page changed, or the selector is wrong");
  } else {
    const main = root.querySelector("main") ?? root.querySelector("[role=main]");
    const area = main ?? root.querySelector("body") ?? root;
    if (!main) for (const el of area.querySelectorAll("header, footer")) el.remove();
    for (const el of area.querySelectorAll(FURNITURE)) el.remove();
    areas = [area];
  }
  const words = ignore.toLowerCase().split(",").map(squash).filter(Boolean);
  const lines = new Set<string>();
  for (const area of areas) {
    for (const el of area.querySelectorAll(NEVER_TEXT)) el.remove();
    for (const raw of area.structuredText.split("\n")) {
      const line = cut(squash(raw), MAX_LINE);
      if (!/[\p{L}\p{N}]/u.test(line)) continue;
      const low = line.toLowerCase();
      if (!words.some((w) => low.includes(w))) lines.add(line);
    }
  }
  return { title, lines: [...lines] };
}

/** What a page gained and lost between two checks, in the page's order. */
export function changes(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const was = new Set(before);
  const is = new Set(after);
  return { added: after.filter((l) => !was.has(l)), removed: before.filter((l) => !is.has(l)) };
}

const count = (n: number, word: string) => `${n} ligne${n > 1 ? "s" : ""} ${word}${n > 1 ? "s" : ""}`;

/** The item that tells a change: its title is the first new line (the first lost one when nothing was added). */
export async function changeEntry(url: string, page: string, { added, removed }: { added: string[]; removed: string[] }, now: Date): Promise<Entry> {
  const said = [added.length ? count(added.length, "ajoutée") : "", removed.length ? count(removed.length, "retirée") : ""].filter(Boolean).join(", ");
  const summary = [added.length ? `Ajouté : ${added.join(" · ")}` : "", removed.length ? `Retiré : ${removed.join(" · ")}` : ""].filter(Boolean).join("\n");
  const hash = await sha256(`${added.join("\n")}\n--\n${removed.join("\n")}`);
  return {
    // The time is part of the id: a page that goes back and forth between two texts changes each time.
    externalId: `page:${now.getTime()}:${hash.slice(0, 32)}`,
    kind: "announcement",
    title: cut(added[0] ?? `Retiré : ${removed[0]}`, MAX_TITLE),
    detail: cut(`${page ? `${cut(page, 200)} · ` : ""}${said}`, 300),
    summary: cut(summary, MAX_SUMMARY),
    url,
    publishedAt: now.toISOString(),
    contentHash: hash,
  };
}

/** A limit's id: its day is read from there, since the instant depends on the server's time zone. */
export const DEADLINE_ID = /^(?:page|renewal):due:(\d{4}-\d{2}-\d{2}):/;

/** The limits the page sets, as releases to come: each lasts until the end of its day. */
export async function deadlinesOf(url: string, page: string, lines: string[], now: Date): Promise<Upcoming[]> {
  return Promise.all(
    deadlinesIn(lines, now).slice(0, MAX_UPCOMING).map(async ({ date, line }) => {
      const [y, m, d] = date.split("-").map(Number) as [number, number, number];
      return {
        externalId: `page:due:${date}:${(await sha256(`${url}\n${line}`)).slice(0, 16)}`,
        kind: "announcement" as const,
        title: cut(line, MAX_TITLE),
        ...(page && { detail: cut(page, 200) }),
        url,
        at: new Date(y, m - 1, d, 23, 59).toISOString(),
      };
    }),
  );
}

export const page: Adapter = {
  id: "page",
  label: "Page sans flux (dire ce qui change)",
  hint: "L'adresse d'une page publique : Radar te dit ce qui y a été ajouté ou retiré",
  families: ["theme", "personne", "lieu", "oeuvre"],
  fields: [
    { key: "selector", label: "Ne surveiller qu'une partie de la page (sélecteur CSS, facultatif)", placeholder: "#actualites, article" },
    { key: "ignore", label: "Ignorer les lignes qui contiennent (mots séparés par des virgules, facultatif)", placeholder: "mis à jour le, vues" },
  ],
  normalise(ref, settings) {
    const selector = checkSelector(settings.selector);
    const ignore = checkIgnore(settings.ignore);
    const url = httpUrl(ref);
    if (isYouTube(url)) throw new InputError("ref", "YouTube's pages are not read: use the « Chaîne YouTube » source");
    return { ref: url, settings: { ...(selector && { selector }), ...(ignore && { ignore }) } };
  },
  async fetch({ ref, settings, cursor, fetch, now }) {
    const selector = checkSelector(settings.selector);
    const ignore = checkIgnore(settings.ignore);
    const reads = JSON.stringify([selector, ignore]);
    const c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
    const before = c.reads === reads ? c.lines : undefined;
    let robotsAt = c.robotsAt;
    if (!robotsAt || now.getTime() - Date.parse(robotsAt) >= ROBOTS_EVERY_MS) {
      if (!(await mayFetch(ref, fetch))) throw new SourceError("the site's robots.txt disallows this page: Radar does not read it");
      robotsAt = now.toISOString();
    }
    const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5" };
    if (before && c.etag) headers["if-none-match"] = c.etag;
    if (before && c.lastModified) headers["if-modified-since"] = c.lastModified;
    const res = await fetch(ref, { headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 304) return { entries: [], cursor: JSON.stringify({ ...c, robotsAt }) };
    if (!res.ok) throw new SourceError(`the page answered HTTP ${res.status}`);
    const type = res.headers.get("content-type");
    if (type && !/html|text\/plain/i.test(type)) throw new SourceError(`the address is not a web page (${type.split(";")[0]})`);
    const { title, lines } = linesOf(await readCapped(res, MAX_PAGE_BYTES, "the page"), selector, ignore);
    const size = lines.reduce((n, l) => n + l.length, 0);
    if (size < MIN_TEXT && !selector) throw new SourceError("the page holds almost no text without its scripts: Radar cannot watch it");
    if (size > MAX_TEXT) throw new SourceError("the page is too long to be watched whole: pick a part of it with a CSS selector");
    const next: Cursor = { robotsAt, reads, lines };
    const etag = res.headers.get("etag");
    const lm = res.headers.get("last-modified");
    if (etag) next.etag = etag;
    if (lm) next.lastModified = lm;
    const diff = before ? changes(before, lines) : { added: [], removed: [] };
    const changed = diff.added.length + diff.removed.length > 0;
    return {
      entries: changed ? [await changeEntry(ref, title, diff, now)] : [],
      ...(title && { name: cut(title, 300) }),
      cursor: JSON.stringify(next),
      upcoming: await deadlinesOf(ref, title, lines, now),
    };
  },
};
