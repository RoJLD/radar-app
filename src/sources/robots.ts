// robots.txt (RFC 9309), read before a page is fetched: the group naming Radar's product token, else the « * » group;
// the longest matching rule wins, an Allow on a tie; « * » and « $ » in a path; an unreachable file (5xx, no answer)
// means a full disallow, an absent one (4xx) a full allow.
import { SourceError, USER_AGENT, readCapped } from "../core/sources.ts";

/** The product token Radar answers to in a robots.txt (from USER_AGENT). */
export const ROBOTS_TOKEN = USER_AGENT.split("/")[0]!.toLowerCase();
const MAX_ROBOTS_BYTES = 500 * 1024; // RFC 9309 asks to parse at least 500 KiB
const TIMEOUT_MS = 15_000;

interface Rule {
  allow: boolean;
  path: string;
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${re}${anchored ? "$" : ""}`).test(path);
}

/** Percent-encodes what RFC 9309 compares encoded, so « /é » and « /%C3%A9 » are the same path. */
const canon = (p: string) => p.replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));

/** Whether a robots.txt lets `agent` (a product token, lower case) fetch `path` (path and query). */
export function robotsAllows(txt: string, agent: string, path: string): boolean {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      if (value) current.rules.push({ allow: key === "allow", path: canon(value) });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const named = groups.filter((g) => g.agents.some((a) => a.split("/")[0] === agent));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const target = canon(path);
  let best: Rule | null = null;
  for (const r of rules) {
    if (!matches(r.path, target)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

/** Reads the robots.txt of a page's site and says whether Radar may fetch the page; throws when it cannot know. */
export async function mayFetch(pageUrl: string, fetchFn: typeof fetch): Promise<boolean> {
  const u = new URL(pageUrl);
  let res: Response;
  try {
    res = await fetchFn(new URL("/robots.txt", u).toString(), {
      headers: { "user-agent": USER_AGENT, accept: "text/plain, */*;q=0.5" },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new SourceError(`the site's robots.txt did not answer (${e instanceof Error ? e.message : String(e)}): the page is not fetched`);
  }
  if (res.status >= 500) throw new SourceError(`the site's robots.txt answered HTTP ${res.status}: the page is not fetched`);
  if (res.status >= 400) return true; // no robots.txt: everything is allowed
  if (!res.ok) throw new SourceError(`the site's robots.txt answered HTTP ${res.status}: the page is not fetched`);
  return robotsAllows(await readCapped(res, MAX_ROBOTS_BYTES, "the robots.txt"), ROBOTS_TOKEN, u.pathname + u.search);
}
