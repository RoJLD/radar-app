// A YouTube channel through the YouTube Data API v3 (ddr-2026-12-07-radar-how-to-read-a-youtube-channel: YouTube's
// robots.txt disallows its RSS feeds and its terms bar automated access, so the official API it is), with the owner's key
// (RADAR_YOUTUBE_KEY, sent in a header, never in an address nor a message). A channel by its address
// (youtube.com/@handle, /channel/UC...) or id; each upload an entry `yt:<videoId>`, kind `video`.
// Quota (10,000 units a day): a check costs 1 unit (the uploads playlist, conditional on its ETag), the channel's
// first check 1 more (its uploads playlist, then kept in the cursor); a search by name 100, a search by @handle 1.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, type Adapter, type Entry, type SearchHit } from "../core/sources.ts";

export const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 15_000;
/** The latest uploads read per check. */
export const VIDEOS_PER_CHECK = 25;

const CHANNEL_ID = /^UC[\w-]{22}$/;
const HANDLE = /^@?([\w.-]{3,30})$/;

interface Cursor {
  channelId?: string;
  uploads?: string;
  title?: string;
  etag?: string;
}

interface ApiError {
  error?: { message?: string; errors?: { reason?: string }[] };
}
interface ChannelItem {
  id: string;
  snippet?: { title?: string; description?: string; customUrl?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}
interface PlaylistItem {
  snippet?: { title?: string; publishedAt?: string; channelTitle?: string; resourceId?: { videoId?: string } };
  contentDetails?: { videoId?: string; videoPublishedAt?: string };
}
interface SearchItem {
  id?: { channelId?: string };
  snippet?: { title?: string; channelTitle?: string; description?: string };
}

const channelUrl = (id: string) => `https://www.youtube.com/channel/${id}`;
const handleUrl = (h: string) => `https://www.youtube.com/@${h}`;

/** A channel reference as Radar keeps it: its /channel/UC... or /@handle address. */
export function youtubeRef(ref: string): string {
  const s = ref.trim();
  if (CHANNEL_ID.test(s)) return channelUrl(s);
  if (s.startsWith("@") && HANDLE.test(s)) return handleUrl(s.slice(1));
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new InputError("ref", "must be a YouTube channel's address (youtube.com/@name or youtube.com/channel/UC...), its @name or its id");
  }
  if (!/^((www|m)\.)?youtube\.com$/i.test(u.hostname) || (u.protocol !== "https:" && u.protocol !== "http:")) {
    throw new InputError("ref", "must be a youtube.com channel address");
  }
  const [first, second] = u.pathname.split("/").filter(Boolean);
  if (first === "channel" && second && CHANNEL_ID.test(second)) return channelUrl(second);
  if (first?.startsWith("@") && HANDLE.test(first)) return handleUrl(first.slice(1));
  const fromFeed = u.searchParams.get("channel_id");
  if (first === "feeds" && fromFeed && CHANNEL_ID.test(fromFeed)) return channelUrl(fromFeed);
  throw new InputError("ref", "must be a channel's address: youtube.com/@name or youtube.com/channel/UC... (open the channel, copy its address)");
}

async function api<T>(fetchFn: typeof fetch, key: string, path: string, params: Record<string, string>, etag?: string): Promise<{ status: number; body: T | null; etag: string | null }> {
  const url = `${YOUTUBE_API}/${path}?${new URLSearchParams(params)}`;
  const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: "application/json", "x-goog-api-key": key };
  if (etag) headers["if-none-match"] = etag;
  const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 304) return { status: 304, body: null, etag: etag ?? null };
  let body: (T & ApiError) | null = null;
  try {
    body = (await res.json()) as T & ApiError;
  } catch {
    /* not JSON: said below */
  }
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason ?? "";
    if (/quota|dailyLimit|rateLimit/i.test(reason)) throw new SourceError("YouTube's daily quota is spent; retried later");
    if (/keyInvalid|keyExpired|accessNotConfigured|forbidden/i.test(reason) || res.status === 400) {
      throw new SourceError(`YouTube refused the request (${reason || `HTTP ${res.status}`}): check RADAR_YOUTUBE_KEY and that the YouTube Data API is enabled for it`);
    }
    if (res.status === 404) throw new SourceError("YouTube knows no such channel or playlist");
    throw new SourceError(`YouTube answered HTTP ${res.status}${reason ? ` (${reason})` : ""}`);
  }
  const tag = (body as unknown as { etag?: unknown } | null)?.etag;
  return { status: res.status, body, etag: typeof tag === "string" ? tag : res.headers.get("etag") };
}

async function channelOf(fetchFn: typeof fetch, key: string, ref: string): Promise<ChannelItem> {
  const [, kind, value] = /^https:\/\/www\.youtube\.com\/(channel\/|@)(.+)$/.exec(ref) ?? [];
  if (!value) throw new SourceError("not a channel reference");
  const params: Record<string, string> = { part: "snippet,contentDetails", ...(kind === "@" ? { forHandle: `@${value}` } : { id: value }) };
  const { body } = await api<{ items?: ChannelItem[] }>(fetchFn, key, "channels", params);
  const ch = body?.items?.[0];
  if (!ch) throw new SourceError("YouTube knows no such channel");
  return ch;
}

const UNAVAILABLE = new Set(["Private video", "Deleted video"]);

/** The uploads of a playlist answer, newest first as YouTube gives them, private and deleted ones left out. */
export function videosOf(items: PlaylistItem[], channelTitle: string): Entry[] {
  return items.flatMap((it) => {
    const id = it.contentDetails?.videoId ?? it.snippet?.resourceId?.videoId;
    const title = it.snippet?.title ?? "";
    if (!id || !title || UNAVAILABLE.has(title)) return [];
    return [{
      externalId: `yt:${id}`,
      kind: "video" as const,
      title: title.slice(0, 300),
      detail: (it.snippet?.channelTitle || channelTitle || "").slice(0, 300) || undefined,
      url: `https://www.youtube.com/watch?v=${id}`,
      publishedAt: it.contentDetails?.videoPublishedAt ?? it.snippet?.publishedAt ?? null,
    }];
  });
}

/** The YouTube adapter, with the key it reads the Data API with (the owner's; never logged). */
export function youtube(key: string): Adapter {
  return {
    id: "youtube",
    label: "Chaîne YouTube",
    hint: "L'adresse de la chaîne (youtube.com/@nom ou youtube.com/channel/UC…), son @nom, ou cherche-la par son nom",
    families: ["personne", "theme"],
    normalise(ref) {
      return { ref: youtubeRef(ref), settings: {} };
    },
    async fetch({ ref, cursor, fetch }) {
      let c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
      if (!c.uploads) {
        const ch = await channelOf(fetch, key, ref);
        const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
        if (!uploads) throw new SourceError("the channel has no uploads playlist");
        c = { channelId: ch.id, uploads, title: ch.snippet?.title ?? "" };
      }
      const r = await api<{ items?: PlaylistItem[] }>(fetch, key, "playlistItems", { part: "snippet,contentDetails", playlistId: c.uploads!, maxResults: String(VIDEOS_PER_CHECK) }, c.etag);
      if (r.status === 304) return { entries: [], cursor: JSON.stringify(c) };
      const next: Cursor = { ...c, etag: r.etag ?? undefined };
      return { entries: videosOf(r.body?.items ?? [], c.title ?? ""), cursor: JSON.stringify(next) };
    },
    async search(q, { fetch }) {
      if (q.startsWith("@") && HANDLE.test(q)) {
        const ch = await channelOf(fetch, key, handleUrl(q.slice(1))).catch((e) => {
          if (e instanceof SourceError && /no such channel/.test(e.message)) return null;
          throw e;
        });
        return ch ? [{ ref: channelUrl(ch.id), title: ch.snippet?.title ?? q, detail: ch.snippet?.customUrl ?? q, url: channelUrl(ch.id) }] : [];
      }
      const { body } = await api<{ items?: SearchItem[] }>(fetch, key, "search", { part: "snippet", type: "channel", maxResults: "8", q });
      return (body?.items ?? []).flatMap((it): SearchHit[] => {
        const id = it.id?.channelId;
        if (!id) return [];
        const title = it.snippet?.channelTitle || it.snippet?.title || id;
        return [{ ref: channelUrl(id), title, detail: (it.snippet?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || channelUrl(id), url: channelUrl(id) }];
      });
    },
  };
}
