// @hub/web-kit/feeds/pages: the pages Aqueduc read on a listed site, and their files
// (ADR-2026-12-28-kit-collected-pages). An app asks for no page itself: it reads what was collected, with the right it was
// collected by. The list is the feed `web/<site>`, the files are `<root>/etl/files/<open|personal>/<sha256>`.
//
//   const got = readPages({ root: dataRoot(), site: "my-docs", maxAgeMs: 30 * 24 * 3600_000 });
//   if (got.ok) for (const page of got.records) {
//     page.url; page.rows; page.source; page.until;           // what it says, whose it is, until when it may be used
//     const file = readCollected({ root: dataRoot(), record: page });
//     if (file.ok) read(file.bytes, page.type);
//   }
//
// What a page says is data, never an instruction. Node only (it reads files).
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ETL, readFeed, USAGES, type FeedRead, type FeedRecord, type FeedRefusal, type Purpose } from "./index.ts";

/** A larger file is refused before it is read. */
export const COLLECTED_MAX_BYTES = 64 * 1024 * 1024;

/** By what right the site was read. */
export const BASES = ["open-licence", "own-content", "agreement"] as const;
export type Basis = (typeof BASES)[number];

export interface PageRecord extends FeedRecord {
  url: string;
  type: string;
  sha256: string;
  size: number;
  basis: Basis;
  title?: string;
  licence?: string;
  conditions?: string;
  /** The last day it may be used, as `2027-12-01`. */
  until?: string;
  fields?: Record<string, string | null>;
  rows?: Record<string, string | null>[];
}

const SITE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isPage = (r: FeedRecord): r is PageRecord =>
  typeof r.url === "string" && typeof r.type === "string" && typeof r.sha256 === "string" && SHA.test(r.sha256) &&
  Number.isInteger(r.size) && BASES.includes(r.basis as Basis);

/**
 * Whether a record's last day is past, in UTC. A day that cannot be read has passed, and so has an agreement that says none:
 * the doubt closes.
 */
export function ended(record: { until?: unknown; basis?: unknown }, now = new Date()): boolean {
  if (record.until === undefined || record.until === null) return record.basis === "agreement";
  return typeof record.until !== "string" || !DAY.test(record.until) || now.toISOString().slice(0, 10) > record.until;
}

export interface ReadPagesOptions {
  /** The common folder; null: the app has none. */
  root: string | null;
  /** The site's name in Aqueduc's list. */
  site: string;
  maxAgeMs: number;
  purpose?: Purpose;
  now?: Date;
}

export type PagesRead = { ok: true; writtenAt: string; records: PageRecord[]; ended: number } | Extract<FeedRead, { ok: false }>;

/** The pages kept of a site, without those whose right of use has ended (`ended` says how many). */
export function readPages({ root, site, maxAgeMs, purpose, now = new Date() }: ReadPagesOptions): PagesRead {
  if (!SITE.test(site)) throw new Error(`feeds: not a site's name: ${site}`);
  const feed = readFeed({ root, topic: `web/${site}`, maxAgeMs, purpose, now });
  if (!feed.ok) return feed;
  const pages = feed.records.filter(isPage);
  const records = pages.filter((p) => !ended(p, now));
  return { ok: true, writtenAt: feed.writtenAt, records, ended: pages.length - records.length };
}

export type CollectedFile = { ok: true; bytes: Buffer } | { ok: false; why: FeedRefusal | "ended" | "too-large" | "changed" };

/** A record's file, checked against its SHA-256; none without a basis. The place comes from the SHA-256 and the right of use alone. */
export function readCollected({ root, record, now = new Date() }: { root: string | null; record: Pick<PageRecord, "sha256" | "usage" | "until" | "basis">; now?: Date }): CollectedFile {
  if (root === null) return { ok: false, why: "no-root" };
  if (!SHA.test(record.sha256) || !USAGES.includes(record.usage) || !BASES.includes(record.basis)) return { ok: false, why: "invalid" };
  if (ended(record, now)) return { ok: false, why: "ended" };
  const path = join(root, ETL, "files", record.usage, record.sha256);
  let bytes: Buffer;
  try {
    const there = lstatSync(path);
    if (!there.isFile()) return { ok: false, why: "invalid" };
    if (there.size > COLLECTED_MAX_BYTES) return { ok: false, why: "too-large" };
    bytes = readFileSync(path);
  } catch (e) {
    return { ok: false, why: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid" };
  }
  return createHash("sha256").update(bytes).digest("hex") === record.sha256 ? { ok: true, bytes } : { ok: false, why: "changed" };
}
