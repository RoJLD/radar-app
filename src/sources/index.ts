// The source adapters Radar knows, by id (follow_sources.source), in the order the page offers them: the sources of
// one kind first, the generic feed last. YouTube needs the owner's key (RADAR_YOUTUBE_KEY): without it, it is not offered
// and a YouTube source already attached fails its checks (« no adapter for source youtube »). The hub's logbook is
// offered only where Radar runs with the hub (HUB_BUS_URL, or HUB_JOURNAL_URL for the bridge's address). leboncoin,
// Dealabs and idealo are offered where the host gives the mailbox of their alerts (Node).
import type { Inbox } from "../core/inbox.ts";
import type { Product } from "../core/products.ts";
import type { Adapter } from "../core/sources.ts";
import { anilist } from "./anilist.ts";
import { DEALABS, IDEALO, LEBONCOIN, mailAlerts } from "./mail-alerts.ts";
import { mangaupdates } from "./mangaupdates.ts";
import { events } from "./events.ts";
import { hubJournal } from "./hub-journal.ts";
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
  HUB_BUS_URL?: string;
  /** The hub's bridge on this computer, when it is not http://127.0.0.1:8795. */
  HUB_JOURNAL_URL?: string;
}

/** The address of the hub's journal, where Radar runs with the hub; "" is the usual one. Null: without the hub. */
export const journalUrl = (env: SourcesEnv): string | null => (env.HUB_JOURNAL_URL?.trim() || env.HUB_BUS_URL?.trim() ? (env.HUB_JOURNAL_URL?.trim() ?? "") : null);

export function adaptersFor(env: SourcesEnv, inbox?: Inbox, others?: () => Promise<Product[]>): Record<string, Adapter> {
  const key = env.RADAR_YOUTUBE_KEY?.trim();
  const hub = journalUrl(env);
  const list = [anilist, mangaupdates, ...(key ? [youtube(key)] : []), peertube, venue, events, hal, arxiv, bnf, packages, price, ...(inbox ? [LEBONCOIN, DEALABS, IDEALO].map((site) => mailAlerts(site, inbox, others)) : []), renewal, ...(hub !== null ? [hubJournal(hub)] : []), page, rss];
  return Object.fromEntries(list.map((a) => [a.id, a]));
}

/** The adapters that need no key. */
export const ADAPTERS: Record<string, Adapter> = adaptersFor({});
