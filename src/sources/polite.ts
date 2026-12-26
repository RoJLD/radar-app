// A public page read politely, for the adapters that read what it says of itself (price.ts, events.ts): robots.txt first
// (once a day), one conditional GET, a 15 s timeout, 4 MB at most. A refusal is a failure, never worked around.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, httpUrl, readCapped } from "../core/sources.ts";
import { mayFetch } from "./robots.ts";
import { isYouTube } from "./rss.ts";
import { ROBOTS_EVERY_MS } from "./venue.ts";

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 4 * 1024 * 1024;

export interface PoliteCursor {
  robotsAt?: string;
  etag?: string;
  lastModified?: string;
}

/** The page's text and its type, null when it did not change; and the cursor to keep. */
export async function readPolitely(ref: string, c: PoliteCursor, accept: string, fetchFn: typeof fetch, now: Date): Promise<{ text: string | null; type: string; cursor: PoliteCursor }> {
  let { robotsAt } = c;
  if (!robotsAt || now.getTime() - Date.parse(robotsAt) >= ROBOTS_EVERY_MS) {
    if (!(await mayFetch(ref, fetchFn))) throw new SourceError("the site's robots.txt disallows this page: Radar does not read it");
    robotsAt = now.toISOString();
  }
  const headers: Record<string, string> = { "user-agent": USER_AGENT, accept };
  if (c.etag) headers["if-none-match"] = c.etag;
  if (c.lastModified) headers["if-modified-since"] = c.lastModified;
  const res = await fetchFn(ref, { headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 304) return { text: null, type: "", cursor: { robotsAt, etag: c.etag, lastModified: c.lastModified } };
  if (!res.ok) throw new SourceError(`the site answered HTTP ${res.status}`);
  return {
    text: await readCapped(res, MAX_BYTES, "the page"),
    type: res.headers.get("content-type") ?? "",
    cursor: { robotsAt, etag: res.headers.get("etag") ?? undefined, lastModified: res.headers.get("last-modified") ?? undefined },
  };
}

/** A public address an adapter may read; YouTube's go through its own source. */
export function publicUrl(ref: string): string {
  const url = httpUrl(ref);
  if (isYouTube(url)) throw new InputError("ref", "YouTube's pages are not read: use the « Chaîne YouTube » source");
  return url;
}
