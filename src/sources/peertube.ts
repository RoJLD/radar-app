// A PeerTube channel or account, on any instance, through the instance's own public REST API
// (docs.joinpeertube.org: GET /api/v1/video-channels/<name>/videos and /accounts/<name>/videos, no key, 50 calls per
// 10 seconds): one GET per check. Followed by its page's address, https://<instance>/c/<name> or /a/<name>.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, httpUrl, readCapped, type Adapter, type Entry, type LinkAbout } from "../core/sources.ts";

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 4 * 1024 * 1024;
export const VIDEOS_PER_CHECK = 25;
/** A channel's or an account's page: /c/<name>, /a/<name>, their older long forms, and the tabs under them. */
const PAGE = /^\/(c|a|video-channels|accounts)\/([\w.-]+(?:@[\w.-]+(?::\d+)?)?)(?:\/|$)/;
const VIDEO = /^\/(?:w|videos\/watch)\/([\w-]{20,40})$/;

interface Video {
  uuid?: string;
  shortUUID?: string;
  url?: string;
  name?: string;
  duration?: number;
  publishedAt?: string;
  channel?: { displayName?: string };
}

const minutes = (seconds: unknown): number | null => (typeof seconds === "number" && seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null);

async function api<T>(url: string, fetchFn: typeof fetch): Promise<T> {
  const res = await fetchFn(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) throw new SourceError("this instance knows no such channel, account or video");
  if (!res.ok) throw new SourceError(`the PeerTube instance answered HTTP ${res.status}`);
  try {
    return JSON.parse(await readCapped(res, MAX_BYTES, "the instance's answer")) as T;
  } catch (e) {
    if (e instanceof SourceError) throw e;
    throw new SourceError("the address did not answer as a PeerTube instance");
  }
}

/** The videos of an instance's answer, newest first as asked; those without an id or a name left out. */
export function peertubeVideos(data: Video[], origin: string): { entries: Entry[]; name: string } {
  const entries = data.flatMap((v): Entry[] => {
    if (!v.uuid || !v.name) return [];
    const url = v.url && /^https?:\/\//i.test(v.url) ? v.url : `${origin}/w/${v.shortUUID ?? v.uuid}`;
    return [{ externalId: `peertube:${v.uuid}`, kind: "video", title: v.name.slice(0, 300), detail: v.channel?.displayName?.slice(0, 300) || undefined, url, publishedAt: v.publishedAt ?? null, minutes: minutes(v.duration) }];
  });
  return { entries, name: data[0]?.channel?.displayName ?? "" };
}

export const peertube: Adapter = {
  id: "peertube",
  label: "Chaîne PeerTube",
  hint: "L'adresse de la chaîne ou du compte sur son instance (https://instance/c/nom ou https://instance/a/nom)",
  families: ["personne", "theme"],
  normalise(ref) {
    const u = new URL(httpUrl(ref));
    const m = PAGE.exec(decodeURIComponent(u.pathname));
    if (!m) throw new InputError("ref", "must be a PeerTube channel's or account's page: https://<instance>/c/<name> or /a/<name>");
    return { ref: `${u.origin}/${m[1] === "c" || m[1] === "video-channels" ? "c" : "a"}/${m[2]}`, settings: {} };
  },
  async fetch({ ref, fetch }) {
    const u = new URL(ref);
    const [, kind, name] = PAGE.exec(decodeURIComponent(u.pathname))!;
    const list = `${u.origin}/api/v1/${kind === "c" ? "video-channels" : "accounts"}/${encodeURIComponent(name!)}/videos?sort=-publishedAt&count=${VIDEOS_PER_CHECK}`;
    const { data } = await api<{ data?: Video[] }>(list, fetch);
    if (!Array.isArray(data)) throw new SourceError("the address did not answer as a PeerTube instance");
    const { entries, name: called } = peertubeVideos(data, u.origin);
    return { entries, ...(kind === "c" && called && { name: called }) };
  },
  async about(url, { fetch }): Promise<LinkAbout | null> {
    const u = new URL(url);
    const id = VIDEO.exec(u.pathname)?.[1];
    if (!id) return null;
    const v = await api<Video>(`${u.origin}/api/v1/videos/${id}`, fetch);
    return v.name ? { title: v.name.slice(0, 280), detail: v.channel?.displayName ?? "", minutes: minutes(v.duration) } : null;
  },
};
