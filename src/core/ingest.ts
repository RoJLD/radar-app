// The ingestor's run, the same wherever it runs (ADR « Radar's architecture »): ask the sink for the sources due,
// ask each one's adapter, report what it found. The run, the sink and the HTTP sink are the hub kit's ingest contract
// (@hub/web-kit/ingest, hub-apps ADR-046); Radar's part is the check of one source by its adapter. The sink is the
// store itself (local, Workers cron) or the ingest API over HTTP (an ingestor on another host).
import { runIngest as kitRunIngest, type RunResult, type Sink as KitSink } from "@hub/web-kit/ingest";
import { priorityOf } from "./priority.ts";
import type { Adapter, Entry, Upcoming } from "./sources.ts";

export type { RunResult };

export interface DueSource {
  id: string;
  source: string;
  ref: string;
  settings: Record<string, unknown>;
  cursor: string | null;
}

export interface ReportedEntry extends Entry {
  priority: "now" | "week" | "later";
}

export interface Report {
  sourceId: string;
  /** The entries found; on the first check they are recorded as already seen (the baseline, no flood). */
  entries: ReportedEntry[];
  cursor: string | null;
  error: string | null;
  /** What the source calls itself, when the check read it. */
  name?: string;
  /** The source's releases to come, when its adapter read them (its whole list); absent, the stored list stays. */
  upcoming?: Upcoming[];
}

/** Radar's sink: the kit's, over its due sources and its reports. */
export type Sink = KitSink<DueSource, Report>;

export const MAX_ENTRIES = 50;
/** At most this many releases to come per source. */
export const MAX_UPCOMING = 20;

/** One source checked by its adapter: at most MAX_ENTRIES entries, each with the priority its kind gives. */
export async function checkSource(
  s: DueSource,
  { adapters, fetch: fetchFn = globalThis.fetch, now = () => new Date() }: { adapters: Record<string, Adapter>; fetch?: typeof fetch; now?: () => Date },
): Promise<Report> {
  const adapter = adapters[s.source];
  if (!adapter) throw new Error(`no adapter for source ${s.source}`);
  const r = await adapter.fetch({ ref: s.ref, settings: s.settings, cursor: s.cursor, fetch: fetchFn, now: now() });
  const entries = r.entries.slice(0, MAX_ENTRIES).map((e) => ({ ...e, priority: priorityOf(e.kind) }));
  return {
    sourceId: s.id,
    entries,
    cursor: r.cursor === undefined ? s.cursor : r.cursor,
    error: null,
    ...(r.name && { name: r.name }),
    ...(r.upcoming && { upcoming: r.upcoming.slice(0, MAX_UPCOMING) }),
  };
}

/** A failed check's report: no entry, the cursor kept, the error recorded (the store backs the source off). */
export const failedReport = (s: DueSource, error: string): Report => ({ sourceId: s.id, entries: [], cursor: s.cursor, error });

export async function runIngest({
  sink,
  adapters,
  fetch: fetchFn = globalThis.fetch,
  now = () => new Date(),
  limit = 100,
}: {
  sink: Sink;
  adapters: Record<string, Adapter>;
  fetch?: typeof fetch;
  now?: () => Date;
  limit?: number;
}): Promise<RunResult> {
  return kitRunIngest({ sink, limit, failed: failedReport, check: (s) => checkSource(s, { adapters, fetch: fetchFn, now }) });
}
