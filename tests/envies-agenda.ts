// Envies' own reader of an app's agenda (hub/<app>/etat/agenda, version 1), copied as it is from envies
// src/bus/agenda.ts (RoJLD/envies, commit 9c7378c: from MAX_EXTERNAL_ITEMS to agendaOf, the code between
// BEGIN and END below), so that Radar's tests check what Radar publishes with the parser Envies runs (SPEC §5.6).
// tests/agenda.test.ts compares this copy with the sibling checkout's file when one is there.
// BEGIN envies src/bus/agenda.ts
export const MAX_EXTERNAL_ITEMS = 500;

export interface ExternalItem {
  id: string;
  /** YYYY-MM-DD. */
  date: string;
  /** HH:MM, or null. */
  heure: string | null;
  titre: string;
  /** What it is (« épisode », « chapitre »…), or null. */
  genre: string | null;
  detail: string | null;
  /** An http(s) link, or null. */
  lien: string | null;
}

export interface ExternalSource {
  app: string;
  /** The source's own updatedAt, or null. */
  updatedAt: string | null;
  /** When Envies received it. */
  receivedAt: string;
  items: ExternalItem[];
  /** The items set aside as not well formed. */
  setAside: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);

function day(v: unknown): string | null {
  if (typeof v !== "string" || !DAY.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

function link(v: unknown): string | null {
  const s = str(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** One item as a source sends it, or null when it is not well formed (an id, a date and a title are required). */
export function externalItemOf(raw: unknown): ExternalItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = str(o.id, 200);
  const date = day(o.date);
  const titre = str(o.titre, 200);
  if (!id || !date || !titre) return null;
  const heure = typeof o.heure === "string" && HOUR.test(o.heure) ? o.heure : null;
  return { id, date, heure, titre, genre: str(o.genre, 40), detail: str(o.detail, 200), lien: link(o.lien) };
}

/** A source's agenda message (version 1): its items, well formed, in date order; or why it is set aside. */
export function agendaOf(msg: { version?: unknown; data?: unknown } | null): { items: ExternalItem[]; updatedAt: string | null; setAside: number } | string {
  if (!msg || msg.version !== 1) return "not version 1";
  const d = msg.data as Record<string, unknown> | undefined;
  if (!d || !Array.isArray(d.items)) return "data.items missing";
  const items: ExternalItem[] = [];
  let setAside = 0;
  const seen = new Set<string>();
  for (const raw of d.items) {
    const item = externalItemOf(raw);
    if (!item || seen.has(item.id) || items.length >= MAX_EXTERNAL_ITEMS) {
      setAside++;
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  items.sort((a, b) => (a.date + (a.heure ?? "")).localeCompare(b.date + (b.heure ?? "")));
  return { items, updatedAt: str(d.updatedAt, 40), setAside };
}
// END envies src/bus/agenda.ts
