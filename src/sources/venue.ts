// A venue's programme page: a CSS selector per venue picks each show on the page; each show is an entry whose id is
// the hash of its text and link, so a page rendered again does not duplicate it. Polite: the site's robots.txt read
// first (once a day, kept in the cursor), then one conditional GET of the page, a 15 s timeout, at most 2 MB read.
// With `settings.match` (a company's name, a play's title), only the shows that cite one of the names are kept: this is
// how a company or a play is followed through the venues that programme it.
// A refusal (403, 429, a challenge page) is reported as a failure and retried after the backoff: never worked around.
import { parse, type HTMLElement } from "node-html-parser";
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, httpUrl, readCapped, sha256, type Adapter, type Entry } from "../core/sources.ts";
import { mayFetch } from "./robots.ts";

export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
/** robots.txt is read again after a day. */
export const ROBOTS_EVERY_MS = 24 * 3_600_000;
const MAX_TITLE = 280;

interface Cursor {
  /** When robots.txt last allowed the page (ISO). */
  robotsAt?: string;
  etag?: string;
  lastModified?: string;
}

function checkSelector(selector: unknown): string {
  if (typeof selector !== "string" || !selector.trim() || selector.length > 200) {
    throw new InputError("settings.selector", "a CSS selector (1 to 200 characters) is required: it picks each show on the page");
  }
  try {
    parse("<div></div>").querySelectorAll(selector.trim());
  } catch {
    throw new InputError("settings.selector", "is not a valid CSS selector");
  }
  return selector.trim();
}

const MAX_MATCH = 200;
/** Lower case, accents dropped, anything but letters and digits a space: « L'Étoile-du-Nord » reads « l etoile du nord ». */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The names a source keeps (`settings.match`): a company's, a play's, several separated by commas. Empty keeps every
 * show. Each name is at least 3 letters or digits, so that a stray letter does not keep the whole page.
 */
export function checkMatch(match: unknown): string {
  if (match === undefined || match === null || match === "") return "";
  if (typeof match !== "string" || match.length > MAX_MATCH) throw new InputError("settings.match", `names separated by commas (${MAX_MATCH} characters at most)`);
  const names = match.split(",").map(squash).filter(Boolean);
  for (const n of names) if (plain(n).replace(/ /g, "").length < 3) throw new InputError("settings.match", "each name needs at least 3 letters");
  return names.join(", ");
}

/** The shows that mention one of the names, as whole words, whatever the case, the accents and the punctuation. */
export function mentioning(entries: Entry[], match: string): Entry[] {
  const names = match.split(",").map(plain).filter(Boolean);
  if (!names.length) return entries;
  return entries.filter((e) => names.some((n) => ` ${plain(e.title)} `.includes(` ${n} `)));
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The shows a selector picks on a page: text, link (absolute, http(s) only), the hash that makes the id. */
export async function showsOf(html: string, selector: string, pageUrl: string): Promise<Entry[]> {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
  let picked: HTMLElement[];
  try {
    picked = root.querySelectorAll(selector);
  } catch {
    throw new SourceError("the venue's selector is not a valid CSS selector");
  }
  if (!picked.length) throw new SourceError("the venue's selector matches nothing on the page: the page changed, or the selector is wrong");
  const seen = new Set<string>();
  const entries: Entry[] = [];
  for (const el of picked) {
    // Its blocks (title, dates, cast) on lines of their own, joined by « · »: pages often put no space between them.
    const text = el.structuredText.split("\n").map(squash).filter(Boolean).join(" · ");
    if (!text) continue;
    const a = el.tagName === "A" ? el : el.querySelector("a[href]");
    let url: string | null = null;
    const href = a?.getAttribute("href");
    if (href) {
      try {
        const u = new URL(href, pageUrl);
        if (u.protocol === "https:" || u.protocol === "http:") url = u.toString();
      } catch {
        /* a link that is not an address: none */
      }
    }
    const hash = await sha256(`${text}\n${url ?? ""}`);
    if (seen.has(hash)) continue;
    seen.add(hash);
    entries.push({
      externalId: `venue:${hash.slice(0, 32)}`,
      kind: "programme",
      title: text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text,
      url,
      contentHash: hash,
    });
  }
  return entries;
}

export const venue: Adapter = {
  id: "venue",
  label: "Page programme d'un lieu",
  hint: "L'adresse de la page programme du lieu (théâtre, comedy club, salle…)",
  families: ["lieu", "personne", "oeuvre"],
  fields: [
    { key: "selector", label: "Sélecteur CSS d'un spectacle sur la page", placeholder: ".event, article.show", required: true },
    { key: "match", label: "Ne garder que les spectacles qui citent (une compagnie, une pièce ; plusieurs noms séparés par des virgules)", placeholder: "Compagnie des Lucioles, La Lune en poche" },
  ],
  normalise(ref, settings) {
    const match = checkMatch(settings.match);
    return { ref: httpUrl(ref), settings: { selector: checkSelector(settings.selector), ...(match ? { match } : {}) } };
  },
  async fetch({ ref, settings, cursor, fetch, now }) {
    const selector = checkSelector(settings.selector);
    const match = checkMatch(settings.match);
    const c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
    let robotsAt = c.robotsAt;
    if (!robotsAt || now.getTime() - Date.parse(robotsAt) >= ROBOTS_EVERY_MS) {
      if (!(await mayFetch(ref, fetch))) throw new SourceError("the venue's robots.txt disallows this page: Radar does not read it");
      robotsAt = now.toISOString();
    }
    const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5" };
    if (c.etag) headers["if-none-match"] = c.etag;
    if (c.lastModified) headers["if-modified-since"] = c.lastModified;
    const res = await fetch(ref, { headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const next: Cursor = { robotsAt };
    if (res.status === 304) return { entries: [], cursor: JSON.stringify({ ...c, robotsAt }) };
    if (!res.ok) throw new SourceError(`the venue's page answered HTTP ${res.status}`);
    // Every show is read first, so a selector that matches nothing still fails; then only the named ones are kept.
    const entries = mentioning(await showsOf(await readCapped(res, MAX_PAGE_BYTES, "the page"), selector, res.url || ref), match);
    const etag = res.headers.get("etag");
    const lm = res.headers.get("last-modified");
    if (etag) next.etag = etag;
    if (lm) next.lastModified = lm;
    return { entries, cursor: JSON.stringify(next) };
  },
};
