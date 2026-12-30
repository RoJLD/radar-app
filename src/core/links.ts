// A link the user sends themselves (POST /api/links): kept, and to read in the feed, in the follow « Mes liens ».
import { InputError } from "./model.ts";
import { SourceError, USER_AGENT, httpUrl, readCapped, type Adapter, type LinkAbout } from "./sources.ts";
import { mayFetch } from "../sources/robots.ts";
import { isYouTube } from "../sources/rss.ts";
import { parse } from "node-html-parser";

export const LINKS_FOLLOW = "Mes liens";
export const LINK_SOURCE = "link";
const MAX_URL = 2000;
const MAX_TITLE = 280;
const MAX_NOTE = 5000;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8_000;
/** What a newsletter or a network adds to an address to follow who clicks. */
const TRACKERS = /^(utm_\w+|fbclid|gclid|dclid|msclkid|igshid|mc_cid|mc_eid|_hsenc|_hsmi)$/i;

/** The address in what was pasted or shared (a phone often shares « Title https://… »), without its trackers. */
export function linkIn(v: unknown): string {
  const found = typeof v === "string" ? /https?:\/\/[^\s<>"]+/i.exec(v)?.[0].replace(/[.,;:!?»]+$/, "") : undefined;
  if (!found || found.length > MAX_URL) throw new InputError("url", `url must hold an http(s) address of at most ${MAX_URL} characters`);
  const u = new URL(httpUrl(found, "url"));
  const kept = [...u.searchParams].filter(([k]) => !TRACKERS.test(k));
  // Written again only when a tracker goes, so that every other address stays as it was given.
  if (kept.length !== [...u.searchParams].length) u.search = new URLSearchParams(kept).toString();
  u.hash = u.hash.startsWith("#:~:") ? "" : u.hash;
  return u.toString();
}

/** What the user copied of the post, its caption for instance; "" for none. */
export function noteOf(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > MAX_NOTE) throw new InputError("note", `note must be a text of at most ${MAX_NOTE} characters`);
  return v.trim();
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);

/** The page's title, read once and only where its robots.txt allows; "" when it cannot be read. */
export async function titleOf(url: string, fetchFn: typeof fetch): Promise<string> {
  if (isYouTube(url)) return "";
  try {
    if (!(await mayFetch(url, fetchFn))) return "";
    const res = await fetchFn(url, { headers: { "user-agent": USER_AGENT, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) return "";
    const root = parse(await readCapped(res, MAX_BYTES, "the page"));
    return squash(root.querySelector('meta[property="og:title"]')?.getAttribute("content") || root.querySelector("title")?.text || "");
  } catch (e) {
    if (e instanceof SourceError || e instanceof TypeError || e instanceof DOMException) return "";
    throw e;
  }
}

/** What the sources Radar reads by an API say of an address; null when none knows it, or when it does not answer. */
export async function aboutLink(url: string, adapters: Adapter[], fetchFn: typeof fetch): Promise<LinkAbout | null> {
  for (const a of adapters) {
    const about = await a.about?.(url, { fetch: fetchFn }).catch((e) => {
      if (e instanceof SourceError || e instanceof TypeError || e instanceof DOMException) return null;
      throw e;
    });
    if (about?.title) return about;
  }
  return null;
}

/** The title a link is kept with: the one given, else the page's, else its address. */
export async function titleFor(url: string, given: unknown, fetchFn: typeof fetch): Promise<string> {
  const own = typeof given === "string" ? squash(given) : "";
  return own || (await titleOf(url, fetchFn)) || squash(url.replace(/^https?:\/\/(www\.)?/, ""));
}
