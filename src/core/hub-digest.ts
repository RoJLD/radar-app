// The notices of the hub's other apps shown at the end of the digest: what is not urgent waits there instead of
// disturbing. Pure: the host gives the file's content (src/node/hub-digest.ts).
export interface HubNotice {
  title: string;
  body: string;
  /** The app that says it, a hub id. */
  app: string;
  /** ISO instant. */
  at: string;
}

/** Older than this, the hub's run has stopped: what it left may be over. */
const STALE_MS = 24 * 3_600_000;
const MAX_ITEMS = 50;

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

export function readHubDigest(raw: unknown, now: Date): HubNotice[] {
  const doc = raw as { v?: unknown; at?: unknown; items?: unknown } | null;
  if (doc?.v !== 1 || typeof doc.at !== "string" || !Array.isArray(doc.items)) return [];
  if (!(now.getTime() - Date.parse(doc.at) <= STALE_MS)) return [];
  return doc.items
    .map((i: Record<string, unknown> | null) => ({ title: text(i?.title, 200), body: text(i?.body, 400), app: text(i?.app, 64), at: text(i?.at, 40) }))
    .filter((i) => i.title && !Number.isNaN(Date.parse(i.at)))
    .slice(0, MAX_ITEMS);
}
