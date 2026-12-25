// A write comes from the app's own page, never from another site's (ADR-2026-12-25-kit-writes-same-site). The server
// answers on 127.0.0.1, but the browser of this PC reaches it from any page it shows: a form or a fetch of another
// site can POST to http://127.0.0.1:<port>, with the app's cookies or, in local mode, with no sign-in to ask. Only
// a browser carries another site's page, and it says where a write comes from, in headers no page can set:
// - Sec-Fetch-Site, the word of every current browser: the app's own page (`same-origin`) or the user (`none`) passes;
//   `same-site` does not, since another port of 127.0.0.1 is another app;
// - else Origin (an older browser): its host must be the one asked. `null`, an opaque page's, is refused.
// Neither header: no browser page (curl, a script, a job with its token), which could write any header anyway.
// No Node import: the Workers entry takes this file too.

/** The methods that change nothing (RFC 9110): an app must not write on them. */
const READS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/** What a refused write is answered, with 403. */
export const FOREIGN_WRITE = "foreign origin";

/** Whether a request may go on: a read, or a write that no page of another site sent. */
export function writeAllowed(request: Request): boolean {
  if (READS.has(request.method.toUpperCase())) return true;
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).host === (request.headers.get("host") ?? new URL(request.url).host);
  } catch {
    return false;
  }
}
