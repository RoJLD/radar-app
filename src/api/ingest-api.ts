// The ingest API (SPEC §5.3): an ingestor elsewhere asks for the sources due and reports what it found, with the
// token the host's configuration holds (RADAR_INGEST_TOKEN). Without a token configured, these routes answer 404. The
// routes and the token's check are the hub kit's (@hub/web-kit/ingest, hub-apps ADR-046); the report's check is Radar's.
import { ingestRoutes } from "@hub/web-kit/ingest";
import type { Hono } from "hono";
import { MAX_UPCOMING, type DueSource, type Report } from "../core/ingest.ts";
import { InputError } from "../core/model.ts";
import { priorityOf } from "../core/priority.ts";
import { ENTRY_KINDS, type EntryKind, type Upcoming } from "../core/sources.ts";
import type { SourceStore } from "../store/sources.ts";

/** A cursor may hold a watched page's text (sources/page.ts: 60 000 characters, more once written as JSON). */
export const MAX_CURSOR = 200_000;

const str = (v: unknown, field: string, max: number, optional = false): string | null => {
  if (optional && (v === undefined || v === null || v === "")) return null;
  if (typeof v !== "string" || !v || v.length > max) throw new InputError(field, `${field} must be a string of 1 to ${max} characters`);
  return v;
};

const kindOf = (v: unknown, field: string): EntryKind => {
  if (!ENTRY_KINDS.includes(v as EntryKind)) throw new InputError(field, `kind must be one of ${ENTRY_KINDS.join(", ")}`);
  return v as EntryKind;
};
const minutesOf = (v: unknown, field: string): number | null => {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 10_000) throw new InputError(field, "minutes must be an integer from 1 to 10000");
  return v as number;
};
const httpOrNull = (v: unknown, field: string): string | null => {
  const url = str(v, field, 2000, true);
  if (url && !/^https?:\/\//i.test(url)) throw new InputError(field, "url must be http(s)");
  return url;
};

/** The releases to come of a report (SPEC §5.6), when it has them: at most MAX_UPCOMING, each dated. */
function parseUpcoming(v: unknown): Upcoming[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > MAX_UPCOMING) throw new InputError("upcoming", `upcoming must be a list of at most ${MAX_UPCOMING}`);
  return v.map((u: Record<string, unknown>, i: number) => {
    const at = str(u?.at, `upcoming[${i}].at`, 40)!;
    if (Number.isNaN(Date.parse(at))) throw new InputError(`upcoming[${i}].at`, "at must be an ISO instant");
    return {
      externalId: str(u.externalId, `upcoming[${i}].externalId`, 500)!,
      kind: kindOf(u.kind, `upcoming[${i}].kind`),
      title: str(u.title, `upcoming[${i}].title`, 300)!,
      detail: str(u.detail, `upcoming[${i}].detail`, 300, true) ?? undefined,
      url: httpOrNull(u.url, `upcoming[${i}].url`),
      at: new Date(at).toISOString(),
    };
  });
}

/** Checks a report; the priority is set here from each entry's kind, never taken from the ingestor. */
export function parseReport(body: unknown): Report {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be a JSON object");
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.entries) || b.entries.length > 200) throw new InputError("entries", "entries must be a list of at most 200");
  const upcoming = parseUpcoming(b.upcoming);
  const name = str(b.name, "name", 300, true);
  return {
    ...(upcoming && { upcoming }),
    ...(name && { name }),
    sourceId: str(b.sourceId, "sourceId", 100)!,
    cursor: str(b.cursor, "cursor", MAX_CURSOR, true),
    error: str(b.error, "error", 1000, true),
    entries: b.entries.map((e: Record<string, unknown>, i: number) => {
      const kind = kindOf(e?.kind, `entries[${i}].kind`);
      const url = httpOrNull(e.url, `entries[${i}].url`);
      return {
        externalId: str(e.externalId, `entries[${i}].externalId`, 500)!,
        kind,
        priority: priorityOf(kind),
        title: str(e.title, `entries[${i}].title`, 300)!,
        detail: str(e.detail, `entries[${i}].detail`, 300, true) ?? undefined,
        url,
        audioUrl: httpOrNull(e.audioUrl, `entries[${i}].audioUrl`),
        summary: str(e.summary, `entries[${i}].summary`, 5000, true) ?? undefined,
        publishedAt: str(e.publishedAt, `entries[${i}].publishedAt`, 40, true),
        minutes: minutesOf(e.minutes, `entries[${i}].minutes`),
        contentHash: str(e.contentHash, `entries[${i}].contentHash`, 100, true),
      };
    }),
  };
}

export function ingestApi(sources: SourceStore, token: string | undefined): Hono {
  return ingestRoutes<DueSource, Report>({ token, due: (limit) => sources.due(limit), report: (r) => sources.report(r), parse: parseReport });
}
