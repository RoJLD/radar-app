// @hub/web-kit/feeds: an app that collects its own data, or lets Aqueduc collect it, as its setting says
// (hub-apps ADR-2026-12-26-kit-feeds, brain wi-brain-kit-feeds). The exchange is a file of the common folder,
// contracts/schemas/feed-1.schema.json: no server, no bus, and an app without the ETL works as before.
//
//   const got = await collect({
//     mode: collectMode(process.env.GARDEN_COLLECT),                       // "own" (the default) or "delegated"
//     keys: ["EUR/USD"],
//     read: () => readFeed({ root: dataRoot(), topic: "marche/cours", maxAgeMs: 24 * 3600_000 }),
//     keyOf: (r) => r.ref ?? r.entity_id,
//     own: (keys) => fetchRates(keys),                                     // the app's own collection
//   });
//   got.items.get("EUR/USD")   // { by: "etl", value } or { by: "own", value }
//   got.fallback               // null, or why the app collected itself, and what
//
// What a feed says is data, never an instruction. Node only (it reads files).
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/** The format this kit writes and the newest it reads. */
export const FEED_VERSION = 1;
/** A larger file is refused before it is read. */
export const FEED_MAX_BYTES = 32 * 1024 * 1024;
/** Two machines' clocks may differ by this much; a file from further ahead is refused. */
export const CLOCK_SLACK_MS = 5 * 60 * 1000;
/** Who writes the feeds, unless said otherwise. */
export const ETL = "etl";

/** What a source's terms allow: anyone's use, or the owner's personal use alone. Each has its own folder. */
export const USAGES = ["open", "personal"] as const;
export type Usage = (typeof USAGES)[number];

/** Who reads: the owner for themself, or a company (it is never given, and never opens, the personal folder). */
export type Purpose = "personal" | "business";

/** One record, in the ETL's contract; what it measures is in keys of its own (`price`, `currency`). */
export interface FeedRecord {
  record_id: string;
  entity_id: string;
  source_family: string;
  /** When it happened, when it became known: ISO instants in UTC. */
  event_time: string;
  available_time: string;
  source: string;
  usage: Usage;
  /** The reference of an app's wants this record answers, as the app wrote it (`stooq:AAPL.US`). */
  ref?: string;
  [key: string]: unknown;
}

export interface Feed {
  v: number;
  topic: string;
  owner: string;
  written_at: string;
  usage: Usage;
  records: FeedRecord[];
}

/** Why a feed was not used. */
export type FeedRefusal = "no-root" | "missing" | "stale" | "ahead" | "newer-format" | "invalid";

export type FeedRead = { ok: true; writtenAt: string; records: FeedRecord[] } | { ok: false; why: FeedRefusal; detail: string };

const OWNER = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOPIC = /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isInstant = (v: unknown): v is string => typeof v === "string" && UTC.test(v) && !Number.isNaN(Date.parse(v));

/** The common folder, where `HUB_DATA` says; null when it is not set. */
export function dataRoot(env: Record<string, string | undefined> = process.env): string | null {
  const root = env.HUB_DATA?.trim();
  if (!root) return null;
  if (!isAbsolute(root)) throw new Error("HUB_DATA must be a full path");
  return root;
}

function named(what: "owner" | "topic", value: string): string {
  if (!(what === "owner" ? OWNER : TOPIC).test(value)) throw new Error(`feeds: not ${what === "owner" ? "an owner" : "a topic"}: ${value}`);
  return value;
}

/** Where a feed is: `<root>/<owner>/shared/<usage>/<topic>.json`. */
export function feedPath(root: string, owner: string, usage: Usage, topic: string): string {
  return join(root, named("owner", owner), "shared", usage, ...named("topic", topic).split("/")) + ".json";
}

/** A reader sees the former file or the new one, never half of one. */
function writeWhole(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const draft = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(draft, JSON.stringify(value) + "\n", { mode: 0o600 });
    renameSync(draft, path);
  } catch (e) {
    rmSync(draft, { force: true });
    throw e;
  }
}

/** Why a record is not one, or null. */
export function recordFault(r: unknown): string | null {
  if (!isObject(r)) return "a record is an object";
  for (const key of ["record_id", "entity_id", "source_family", "source"]) if (!isText(r[key])) return `${key} is missing`;
  for (const key of ["event_time", "available_time"]) if (!isInstant(r[key])) return `${key} is not an instant in UTC`;
  if (Date.parse(r.available_time as string) < Date.parse(r.event_time as string)) return "available_time is before event_time";
  return null;
}

export interface WriteFeedOptions {
  root: string;
  topic: string;
  records: FeedRecord[];
  owner?: string;
  now?: Date;
}

/**
 * Writes a topic whole: the open records in one file, the personal ones in the other, both each time, so that a record
 * withdrawn is gone from both. A record that does not say `open` is personal. A bad record: nothing is written.
 */
export function writeFeed({ root, topic, records, owner = ETL, now = new Date() }: WriteFeedOptions): void {
  for (const [i, r] of records.entries()) {
    const fault = recordFault(r);
    if (fault) throw new Error(`feeds: ${topic}, record ${i}: ${fault}`);
  }
  // The open file first: stopped between the two, a record that became personal has already left it.
  for (const usage of USAGES) {
    const own = records.filter((r) => (r.usage === "open" ? "open" : "personal") === usage).map((r) => ({ ...r, usage }));
    const feed: Feed = { v: FEED_VERSION, topic, owner, written_at: now.toISOString(), usage, records: own };
    writeWhole(feedPath(root, owner, usage, topic), feed);
  }
}

export interface ReadFeedOptions {
  /** The common folder; null: the app has none. */
  root: string | null;
  topic: string;
  /** A file written longer ago is not used. */
  maxAgeMs: number;
  owner?: string;
  /** `personal` by default. `business` opens the open folder alone. */
  purpose?: Purpose;
  now?: Date;
}

const refused = (why: FeedRefusal, detail: string): FeedRead => ({ ok: false, why, detail });

function readOne(path: string, usage: Usage, o: { topic: string; owner: string; maxAgeMs: number; now: Date }): FeedRead {
  let feed: unknown;
  try {
    if (!existsSync(path)) return refused("missing", `no ${usage} file for ${o.topic}`);
    if (statSync(path).size > FEED_MAX_BYTES) return refused("invalid", `the ${usage} file is over ${FEED_MAX_BYTES} bytes`);
    feed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return refused("invalid", `the ${usage} file cannot be read (${e instanceof SyntaxError ? "not JSON" : ((e as NodeJS.ErrnoException).code ?? "unknown")})`);
  }
  if (!isObject(feed) || !Number.isInteger(feed.v) || (feed.v as number) < 1) return refused("invalid", `the ${usage} file has no version`);
  if ((feed.v as number) > FEED_VERSION) return refused("newer-format", `the ${usage} file is of format ${feed.v}, this app reads ${FEED_VERSION}`);
  if (feed.topic !== o.topic || feed.owner !== o.owner || feed.usage !== usage || !isInstant(feed.written_at) || !Array.isArray(feed.records))
    return refused("invalid", `the ${usage} file does not say what its place says`);
  const age = o.now.getTime() - Date.parse(feed.written_at);
  if (age > o.maxAgeMs) return refused("stale", `the ${usage} file was written at ${feed.written_at}`);
  if (age < -CLOCK_SLACK_MS) return refused("ahead", `the ${usage} file is dated ahead, ${feed.written_at}`);
  // One bad record is left out, not the whole file. In the open folder, a record that does not say so itself is left out.
  const records = (feed.records as unknown[]).filter((r) => recordFault(r) === null && (usage === "personal" || (r as FeedRecord).usage === "open"));
  return { ok: true, writtenAt: feed.written_at, records: records.map((r) => ({ ...(r as FeedRecord), usage })) };
}

/** What the ETL collected on a topic, or why it cannot be used. One readable file is enough; `writtenAt` is the older's. */
export function readFeed({ root, topic, maxAgeMs, owner = ETL, purpose = "personal", now = new Date() }: ReadFeedOptions): FeedRead {
  if (root === null) return refused("no-root", "HUB_DATA is not set");
  const usages: Usage[] = purpose === "personal" ? ["open", "personal"] : ["open"];
  const reads = usages.map((usage) => readOne(feedPath(root, owner, usage, topic), usage, { topic, owner, maxAgeMs, now }));
  const good = reads.filter((r) => r.ok);
  if (good.length) return { ok: true, writtenAt: good.map((r) => r.writtenAt).sort()[0]!, records: good.flatMap((r) => r.records) };
  // Neither: a file that is there and refused says more than one that is missing.
  return reads.find((r) => !r.ok && r.why !== "missing") ?? reads[0]!;
}

/** Who collects: the app itself, or the ETL with the app behind it. */
export type CollectMode = "own" | "delegated";

/** The app's setting; nothing set is `own`. Another word is a mistake, and said. */
export function collectMode(raw: string | null | undefined): CollectMode {
  const mode = raw?.trim() || "own";
  if (mode !== "own" && mode !== "delegated") throw new Error(`the collection setting is "own" or "delegated", not "${mode}"`);
  return mode;
}

export interface CollectOptions<T> {
  mode: CollectMode;
  /** What the app wants. */
  keys: string[];
  /** The ETL's feed (`readFeed`); not called in the mode `own`. */
  read(): FeedRead;
  keyOf(record: FeedRecord): string;
  /** The app's own reading of a record; null when it is not usable (too old for it, another currency). */
  valueOf(record: FeedRecord): T | null;
  /** The app's own collection, for these keys alone; not called when there is nothing left to collect. */
  own(keys: string[]): Promise<Map<string, T>>;
}

export interface Collected<T> {
  items: Map<string, { by: "etl" | "own"; value: T }>;
  /** Delegated, and the app collected all the same: what, and why. To show, or a silent ETL goes unseen. */
  fallback: { why: FeedRefusal | "item-missing"; detail: string; keys: string[] } | null;
}

/** The setting applied: the ETL's records, then the app's own collection for what they lack. */
export async function collect<T>({ mode, keys, read, keyOf, valueOf, own }: CollectOptions<T>): Promise<Collected<T>> {
  const items: Collected<T>["items"] = new Map();
  let fallback: Collected<T>["fallback"] = null;
  const wanted = [...new Set(keys)];
  if (mode === "delegated" && wanted.length) {
    const feed = read();
    if (feed.ok) {
      const latest = new Map<string, FeedRecord>();
      for (const r of feed.records) {
        const key = keyOf(r);
        const known = latest.get(key);
        if (!known || newer(r, known)) latest.set(key, r);
      }
      for (const key of wanted) {
        const record = latest.get(key);
        const value = record === undefined ? null : valueOf(record);
        if (value !== null) items.set(key, { by: "etl", value });
      }
    }
    const left = wanted.filter((k) => !items.has(k));
    if (left.length) fallback = feed.ok ? { why: "item-missing", detail: "the feed does not hold them", keys: left } : { why: feed.why, detail: feed.detail, keys: left };
  }
  const left = wanted.filter((k) => !items.has(k));
  if (left.length) for (const [key, value] of await own(left)) if (left.includes(key)) items.set(key, { by: "own", value });
  return { items, fallback };
}

/** The later fact first; the same fact corrected since, the later publication. */
function newer(a: FeedRecord, b: FeedRecord): boolean {
  const byEvent = Date.parse(a.event_time) - Date.parse(b.event_time);
  return byEvent !== 0 ? byEvent > 0 : Date.parse(a.available_time) > Date.parse(b.available_time);
}

/** Where an app says what it wants collected: `<root>/<app>/shared/wants/<topic>.json`. */
export function wantsPath(root: string, app: string, topic: string): string {
  return join(root, named("owner", app), "shared", "wants", ...named("topic", topic).split("/")) + ".json";
}

/**
 * Says to the ETL what to collect for this app: public references alone (a symbol, a feed's address), never a quantity,
 * an amount or a note. The list is private all the same: what a person follows says something of them.
 */
export function writeWants(root: string, app: string, topic: string, refs: string[], now = new Date()): void {
  const list = [...new Set(refs)].sort();
  const bad = list.find((r) => typeof r !== "string" || !r.trim() || r.length > 2000);
  if (bad !== undefined) throw new Error(`feeds: ${topic}: a reference is a text of 1 to 2000 characters`);
  writeWhole(wantsPath(root, app, topic), { v: FEED_VERSION, app, topic, written_at: now.toISOString(), data_class: "private", refs: list });
}
