// The source adapters' contract (SPEC §6): an adapter reads one place (a feed, an API, a page) for one follow and
// returns its entries, each with an id stable across checks; the store keeps each (follow, source, id) once.
import { InputError, type Category } from "./model.ts";

/** What an entry is: it sets its priority (core/priority.ts) until the owner decides the method. */
export const ENTRY_KINDS = ["episode", "chapter", "release", "video", "podcast", "programme", "announcement", "article", "alert"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export interface Entry {
  externalId: string;
  kind: EntryKind;
  title: string;
  detail?: string;
  url?: string | null;
  /** The audio of a podcast's episode. */
  audioUrl?: string | null;
  /** What the source says of it, as plain text: read by the sort by relevance and the reports. */
  summary?: string;
  publishedAt?: string | null;
  /** How long a video lasts, in minutes (at least 1), when its source says. */
  minutes?: number | null;
  contentHash?: string | null;
}

/**
 * A release still to come, with its date (SPEC §5.6): AniList's coming episodes. Kept per source, replaced whole at
 * each check that reads them, and published on the hub's bus for Envies' agenda; never an item of the feed.
 */
export interface Upcoming {
  /** The id the entry will have once out (`anilist:<id>:ep<n>`). */
  externalId: string;
  kind: EntryKind;
  title: string;
  detail?: string;
  url?: string | null;
  /** When it comes out: an ISO instant. */
  at: string;
}

export interface FetchContext {
  ref: string;
  settings: Record<string, unknown>;
  /** The adapter's own memory from the last check (an ETag, a last id), or null on the first check. */
  cursor: string | null;
  fetch: typeof fetch;
  now: Date;
}

export interface FetchResult {
  entries: Entry[];
  /** What the source calls itself (a feed's title), when it says. */
  name?: string;
  cursor?: string | null;
  /** The releases to come, when the adapter read them: the source's whole list then. Absent: the last list stays. */
  upcoming?: Upcoming[];
}

/** One answer of an adapter's search by name: `ref` is what to attach as the source's reference. */
export interface SearchHit {
  ref: string;
  title: string;
  detail?: string;
  url?: string | null;
}

/**
 * Where a source says one may watch or read the work (AniList's official streaming pages): offered as a follow's
 * link, picked by the user; Radar never reads that page (ADR « A follow's link offered by its source »).
 */
export interface LinkOffer {
  url: string;
  /** The platform's name, as the source gives it (Crunchyroll, Netflix…). */
  site: string;
  /** The language of that page or its subtitles, when the source says (« French », « Japanese »…). */
  language: string | null;
}

/** What a source says of one address (POST /api/links): its title, who publishes it, how long it lasts. */
export interface LinkAbout {
  title: string;
  detail: string;
  minutes: number | null;
}

/** A setting the page asks for when attaching the source (a venue's CSS selector). */
export interface SettingField {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
}

export interface Adapter {
  id: string;
  /** The families it suits, shown when attaching a source. */
  families: Category[];
  label: string;
  /** What to type as the reference, shown by the page (French, the page's language). */
  hint: string;
  /** The settings the page asks for besides the reference. */
  fields?: SettingField[];
  /** Checks and normalises the reference a user gives (a URL, an id); throws InputError on a bad one. */
  normalise(ref: string, settings: Record<string, unknown>): { ref: string; settings: Record<string, unknown> };
  fetch(ctx: FetchContext): Promise<FetchResult>;
  /** Search by name, when the source offers it (GET /api/sources/:id/search?q=). */
  search?(q: string, ctx: { fetch: typeof fetch }): Promise<SearchHit[]>;
  /** Where the source says the work can be watched or read, when it says (GET /api/follows/:id/links). */
  links?(ref: string, ctx: { fetch: typeof fetch }): Promise<LinkOffer[]>;
  /** What a link the user keeps is, when this source knows that address; null for an address of another site. */
  about?(url: string, ctx: { fetch: typeof fetch }): Promise<LinkAbout | null>;
}

/** The User-Agent Radar sends: a generic reader's name, and nothing about its user. */
export const USER_AGENT = "Radar/0.1 (personal feed reader)";

export function httpUrl(ref: string, field = "ref"): string {
  let u: URL;
  try {
    u = new URL(ref.trim());
  } catch {
    throw new InputError(field, "must be a full http(s) address");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new InputError(field, "must be a full http(s) address");
  if (u.username || u.password) throw new InputError(field, "must not carry a user or a password");
  return u.toString();
}

export class SourceError extends Error {}

/** The SHA-256 of a text, in hex (Web Crypto: the same on Node and Workers). */
export async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A response's body as text, refused past `max` bytes (`what` names it in the error). */
export async function readCapped(res: Response, max: number, what: string): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new SourceError(`${what} is larger than ${max >= 1 << 20 ? `${max / (1 << 20)} MB` : `${max / 1024} KB`}`);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}
