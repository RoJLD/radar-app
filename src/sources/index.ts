// The source adapters Radar knows, by id (follow_sources.source), in the order the page offers them: the sources of
// one kind first, the generic feed last. YouTube needs the owner's key (RADAR_YOUTUBE_KEY): without it, it is not offered
// and a YouTube source already attached fails its checks (« no adapter for source youtube »).
import type { Adapter } from "../core/sources.ts";
import { anilist } from "./anilist.ts";
import { mangaupdates } from "./mangaupdates.ts";
import { events } from "./events.ts";
import { arxiv, bnf, hal } from "./knowledge.ts";
import { packages } from "./package.ts";
import { page } from "./page.ts";
import { peertube } from "./peertube.ts";
import { price } from "./price.ts";
import { renewal } from "./renewal.ts";
import { rss } from "./rss.ts";
import { venue } from "./venue.ts";
import { youtube } from "./youtube.ts";

/** The configuration the adapters read: the host's environment (process.env on Node, the Worker's env). */
export interface SourcesEnv {
  RADAR_YOUTUBE_KEY?: string;
}

export function adaptersFor(env: SourcesEnv): Record<string, Adapter> {
  const key = env.RADAR_YOUTUBE_KEY?.trim();
  const list = [anilist, mangaupdates, ...(key ? [youtube(key)] : []), peertube, venue, events, hal, arxiv, bnf, packages, price, renewal, page, rss];
  return Object.fromEntries(list.map((a) => [a.id, a]));
}

/** The adapters that need no key. */
export const ADAPTERS: Record<string, Adapter> = adaptersFor({});
