// What the user's other apps propose to publish in their own channel (core/creations.ts), read in the hub's journal.
// Only the apps the user allowed are read, each by its own topics; a proposal is never kept and never published by
// itself: the page opens the form with it, and the user corrects, publishes or dismisses it.
//   - an app's own publication (hub/<app>/publication) is one proposal, until the app takes it back
//     (hub/<app>/publication_retiree);
//   - the small facts of the logbook make one proposal per app, for the last finished week.
import type { CreationType } from "../core/creations.ts";
import { lastPeriod } from "../core/digest.ts";
import { APPS, LIMIT, cut, factOf, journalBase, lastId, ownPublication, readJournal, type JournalRow } from "./hub-journal.ts";

export interface AppProposal {
  /** Stable from one reading to the next: an answer is kept under it. */
  ref: string;
  app: string;
  appName: string;
  type: CreationType;
  title: string;
  body: string;
  url: string | null;
  at: string;
}
export interface AppProposals {
  apps: { id: string; name: string; allowed: boolean }[];
  proposals: AppProposal[];
}

const PUBLICATION = "publication";
/** An app takes back what it proposed, by its id: hub contracts/topics.json (ADR-2027-01-01-app-announce). */
const WITHDRAWAL = "publication_retiree";
const DAYS = 30;
/** Twenty pages of the journal under one topic: far above a month of one app. */
const MAX_PAGES = 20;
const MAX_BODY = 10_000;
const many = (n: number, one: string, more: string) => `${n} ${n > 1 ? more : one}`;
/** « game-studio », which the table does not name, is « Game studio ». */
const nameOf = (app: string) => APPS[app] ?? (app[0]!.toUpperCase() + app.slice(1)).replace(/[-_]+/g, " ");
const value = (data: unknown, key: string): unknown => (data as Record<string, unknown> | null)?.[key];

/** The facts worth a line at the end of a week, in the table's words; an app's other facts are not read. */
const WEEKLY: Record<string, { topic: string; tell: (data: unknown[]) => string }> = {
  focus: {
    topic: "hub/focus/session_fin",
    tell(data) {
      const minutes = data.reduce<number>((sum, d) => { const m = value(d, "minutes"); return sum + (typeof m === "number" && m > 0 ? m : 0); }, 0);
      const [h, min] = [Math.floor(minutes / 60), Math.round(minutes % 60)];
      const time = h ? `${h} h${min ? ` ${String(min).padStart(2, "0")}` : ""}` : `${min} min`;
      return `${many(data.length, "session de travail terminée", "sessions de travail terminées")}, ${time} en tout.`;
    },
  },
  plantes: {
    topic: "hub/plantes/arrosee",
    tell(data) {
      const names = [...new Set(data.map((d) => value(d, "nom")).filter((n): n is string => typeof n === "string" && Boolean(n.trim())).map((n) => cut(n.trim(), 60)))];
      return `${many(data.length, "arrosage", "arrosages")}${names.length ? ` : ${names.join(", ")}` : ""}.`;
    },
  },
};

/** The network's types as the channel's; a report stays out, as all of the watch does. */
const TYPES: Record<string, CreationType> = { app: "app", code: "code", artifact: "artifact", video: "artifact", podcast: "artifact", photo: "photo", note: "note", article: "note", event: "note" };

function ofPublication(row: JournalRow): AppProposal | null {
  const fact = factOf(row);
  const p = fact && ownPublication(fact.data);
  const type = TYPES[String(value(fact?.data, "type"))];
  const id = value(fact?.data, "id");
  if (!fact || !p || !type || typeof id !== "string" || !id || id.length > 200) return null;
  const body = value(fact.data, "body");
  return { ref: `pub_${fact.app}_${id}`, app: fact.app, appName: nameOf(fact.app), type, title: cut(p.title, 200), body: cut((typeof body === "string" && body.trim()) || p.summary.trim(), MAX_BODY), url: p.url && p.url.length <= 2000 ? p.url : null, at: fact.ts };
}

/** `url`: the journal's address ("" for the usual one); null tells the apps known without reading anything. */
export async function appProposals({ url, fetch: fetchFn, now, allowed }: { url: string | null; fetch: typeof fetch; now: Date; allowed: string[] }): Promise<AppProposals> {
  const base = url === null ? null : journalBase(url);
  const read = async (topic: string, since: string): Promise<JournalRow[]> => {
    const all: JournalRow[] = [];
    if (base === null) return all;
    let after: number | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await readJournal(fetchFn, base, { topic, since, ...(after !== null && { after: String(after) }) });
      all.push(...rows);
      after = lastId(rows);
      if (rows.length < LIMIT || after === null) break;
    }
    return all;
  };

  // The apps to choose from: those of the table, and those that published. Of an app not allowed, only the id is taken here.
  const since = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  const published = await read(`hub/+/${PUBLICATION}`, since);
  const names = new Set([...Object.keys(WEEKLY), ...allowed, ...published.map((r) => factOf(r)?.app).filter((a): a is string => a !== undefined)]);
  names.delete("radar");
  const apps = [...names].map((id) => ({ id, name: nameOf(id), allowed: allowed.includes(id) })).sort((a, b) => a.name.localeCompare(b.name, "fr"));

  const found = new Map<string, AppProposal>(); // the last message of a publication is the one that counts
  const withdrawn = published.length && allowed.length ? await read(`hub/+/${WITHDRAWAL}`, since) : [];
  const order = (r: JournalRow) => (typeof r.id === "number" ? r.id : 0);
  for (const row of [...published, ...withdrawn].sort((a, b) => order(a) - order(b))) {
    const fact = factOf(row);
    if (fact?.name === WITHDRAWAL) {
      found.delete(`pub_${fact.app}_${String(value(fact.data, "id"))}`);
      continue;
    }
    if (!allowed.includes(fact?.app ?? "")) continue;
    const p = ofPublication(row);
    if (p && p.app !== "radar") found.set(p.ref, p);
  }
  const week = lastPeriod(now, "weekly")!;
  for (const app of allowed) {
    const line = WEEKLY[app];
    if (!line) continue;
    const facts = (await read(line.topic, week.start)).map(factOf).filter((f) => f !== null && Date.parse(f.ts) >= Date.parse(week.start) && Date.parse(f.ts) < Date.parse(week.end));
    if (!facts.length) continue;
    const ref = `week_${app}_${week.start}`;
    found.set(ref, { ref, app, appName: nameOf(app), type: "note", title: `Ma semaine avec ${nameOf(app)}`, body: line.tell(facts.map((f) => f!.data)), url: null, at: new Date(Date.parse(week.end) - 1).toISOString() });
  }
  return { apps, proposals: [...found.values()].sort((a, b) => b.at.localeCompare(a.at)) };
}
