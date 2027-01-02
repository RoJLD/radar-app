// The hub's logbook (journal de bord): what the household's other apps did, told as lines of the feed. It reads the
// household journal the hub's bridge keeps (hub docs/bus.md, GET /api/journal) on this computer, and tells only
// the facts of the table below, with the table's words: a message's own texts are never shown but for the keys the
// table names. Offered only where Radar runs with the hub (HUB_BUS_URL or HUB_JOURNAL_URL), and read only once its
// user attaches it to a follow.
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, readCapped, type Adapter, type Entry } from "../core/sources.ts";

/**
 * The facts that are told: hub contracts/logbook.json (ADR-2026-12-25-logbook), copied here until the kit
 * carries it. A summary takes the named keys of the message's data, when they are a text or a number.
 */
export const LOGBOOK: Record<string, { title: string; summary?: string }> = {
  "hub/focus/session_fin": { title: "Session de travail terminée", summary: "{minutes} min" },
  "hub/plantes/arrosee": { title: "Plante arrosée", summary: "{nom}" },
  "hub/radar/rapport_pret": { title: "Rapport de veille prêt", summary: "{titre}" },
};

/** The names the page shows for the apps of the table. */
export const APPS: Record<string, string> = { creation: "Création", focus: "App Focus", plantes: "Plantes", radar: "Radar" };

const DEFAULT_URL = "http://127.0.0.1:8795";
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2 * 1024 * 1024;
const FIRST_DAYS = 7;
export const LIMIT = 500;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ALL = "tout";

/** One row of the bridge's journal, as far as it is read here. */
export interface JournalRow {
  id?: unknown;
  topic?: unknown;
  valid?: unknown;
  duplicate?: unknown;
  eventId?: unknown;
  msg?: { source?: unknown; ts?: unknown; data?: unknown } | null;
}

export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const instant = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const fill = (text: string, data: unknown): string =>
  text
    .replace(/\{([A-Za-z0-9_]+)\}/g, (_, k: string) => {
      const v = (data as Record<string, unknown> | null)?.[k];
      return typeof v === "string" || typeof v === "number" ? String(v) : "";
    })
    .replace(/\s+/g, " ")
    .trim();

/** An app's own publication (hub/<app>/publication): told only while it is private and signed by its app. */
export function ownPublication(data: unknown): { title: string; summary: string; url: string | null } | null {
  const p = data as { v?: unknown; title?: unknown; summary?: unknown; url?: unknown; visibility?: unknown; author?: { kind?: unknown }; origin?: { kind?: unknown } } | null;
  if (p?.v !== 1 || p.visibility !== "private" || p.author?.kind !== "app" || p.origin?.kind !== "app") return null;
  if (typeof p.title !== "string" || !p.title.trim()) return null;
  return { title: p.title.trim(), summary: typeof p.summary === "string" ? p.summary : "", url: typeof p.url === "string" && /^https:\/\//i.test(p.url) ? p.url : null };
}

/** The fact a row tells: null for a row the journal refused or saw twice, and for a message that is not its app's own. */
export function factOf(row: JournalRow): { topic: string; app: string; name: string; ts: string; data: unknown } | null {
  if (row.valid === false || row.duplicate) return null;
  const m = typeof row.topic === "string" ? /^hub\/([a-z0-9][a-z0-9_-]{0,63})\/([a-z0-9][a-z0-9_-]{0,63})$/.exec(row.topic) : null;
  const ts = instant(row.msg?.ts);
  return m && ts && row.msg?.source === m[1] ? { topic: m[0], app: m[1]!, name: m[2]!, ts, data: row.msg?.data } : null;
}

/**
 * The feed's entry a row of the journal stands for, or null: a row the journal refused or saw twice, a message that
 * is not its app's own, a fact the table does not tell, and Radar's own facts, which its feed already holds.
 */
export function entryOfRow(row: JournalRow, only: string | null): Entry | null {
  const fact = factOf(row);
  if (!fact) return null;
  const { topic, app, name, ts, data } = fact;
  if (app === "radar" || (only && app !== only)) return null;
  const externalId = typeof row.eventId === "string" && row.eventId ? `evt_${row.eventId}` : `evt_${app}.${name}.${ts}`;
  const by = APPS[app] ?? app;
  if (name === "publication") {
    const p = ownPublication(data);
    return p && { externalId, kind: "article", title: cut(p.title, 200), detail: cut([by, p.summary].filter(Boolean).join(" · "), 300), url: p.url, publishedAt: ts };
  }
  const line = LOGBOOK[topic];
  if (!line) return null;
  const summary = line.summary ? fill(line.summary, data) : "";
  return { externalId, kind: "article", title: line.title, detail: cut([by, summary].filter(Boolean).join(" · "), 300), publishedAt: ts };
}

/** The bridge's address: this computer's alone, since the bridge serves the journal there and asks for no key. */
export function journalBase(url: string | undefined): string {
  let u: URL;
  try {
    u = new URL(url?.trim() || DEFAULT_URL);
  } catch {
    throw new SourceError("HUB_JOURNAL_URL is not an address");
  }
  if (u.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) || u.username || u.password) {
    throw new SourceError("the hub's journal is read on this computer only (http://127.0.0.1): reading it from another machine is not built");
  }
  return u.origin;
}

/** One page of the journal's rows, oldest first; `base` is journalBase's. */
export async function readJournal(fetchFn: typeof fetch, base: string, query: Record<string, string>): Promise<JournalRow[]> {
  let res: Response;
  try {
    res = await fetchFn(`${base}/api/journal?${new URLSearchParams({ ...query, limit: String(LIMIT) })}`, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new SourceError("the hub's journal does not answer on this computer: the hub's bridge (hub-bus) is not running here");
  }
  if (!res.ok) throw new SourceError(`the hub's journal answered HTTP ${res.status}`);
  try {
    const doc = JSON.parse(await readCapped(res, MAX_BYTES, "the hub's journal")) as { events?: unknown };
    if (!Array.isArray(doc.events)) throw new Error("no events");
    return doc.events.map((r) => (r ?? {}) as JournalRow);
  } catch (e) {
    if (e instanceof SourceError) throw e;
    throw new SourceError("the hub's journal did not answer as a journal");
  }
}

/** The id of a page's last row, from which the next one goes on. */
export const lastId = (rows: JournalRow[]): number | null => rows.reduce<number | null>((max, r) => (typeof r.id === "number" && Number.isInteger(r.id) && (max === null || r.id > max) ? r.id : max), null);

export function hubJournal(url?: string): Adapter {
  return {
    id: "hub-journal",
    label: "Journal de bord du hub (ce que tes autres apps ont fait)",
    hint: "« tout », ou une seule app : focus, plantes…",
    families: ["theme"],
    normalise(ref) {
      const r = ref.trim().toLowerCase() || ALL;
      if (r !== ALL && !SLUG.test(r)) throw new InputError("ref", "must be « tout » or an app's id, such as focus or plantes");
      return { ref: r, settings: {} };
    },
    async fetch({ ref, cursor, fetch: fetchFn, now }) {
      const base = journalBase(url);
      const after = cursor && /^\d+$/.test(cursor) ? cursor : null;
      const rows = await readJournal(fetchFn, base, { topic: "hub/#", ...(after ? { after } : { since: new Date(now.getTime() - FIRST_DAYS * 86_400_000).toISOString() }) });
      const only = ref === ALL ? null : ref;
      const entries = rows.map((r) => entryOfRow(r, only)).filter((e): e is Entry => e !== null);
      const last = lastId(rows);
      return { name: only ? `Journal de bord : ${APPS[only] ?? only}` : "Journal de bord du hub", entries, cursor: last === null ? after : String(last) };
    },
  };
}
