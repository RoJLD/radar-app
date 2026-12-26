// What research and publishing bring on a subject, through three public APIs made for programs, no key: HAL (the French
// open archive: articles, theses, reports), arXiv (preprints, in English; its terms allow a notification tool, one
// request every three seconds) and the BnF's catalogue (books published in France, its SRU service). robots.txt speaks
// to the crawlers of their pages; these are their documented APIs. A search is made once a day.
// The reference is the search itself: words separated by commas, any of them; `settings.with` asks for one of others too.
import { XMLParser } from "fast-xml-parser";
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, readCapped, type Adapter, type Entry } from "../core/sources.ts";

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_WORDS = 8;
export const ROWS = 30;
/** A little under a day, so that a check every three hours keeps the same hour. */
const EVERY_MS = 23 * 3_600_000;
const ARXIV_GAP_MS = 3_000;

/** The words of a search, cleaned of what the services would read as an operator. */
export function wordsOf(v: unknown, field: string, optional = false): string[] {
  const list = typeof v === "string" ? [...new Set(v.split(/[,\n]/).map((w) => w.replace(/["\\()[\]{}*?:^~<>=]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean))] : [];
  if (optional && !list.length) return [];
  if (!list.length || list.length > MAX_WORDS || list.some((w) => w.length < 2 || w.length > 80)) throw new InputError(field, `must be 1 to ${MAX_WORDS} words or phrases, separated by commas`);
  return list;
}

const any = (list: string[], one: (w: string) => string) => `(${list.map(one).join(" OR ")})`;

export function halQuery(about: string[], on: string[]): string {
  const title = any(about, (w) => `title_t:"${w}"`);
  return on.length ? `${title} AND ${any(on, (w) => `title_t:"${w}" OR abstract_t:"${w}"`)}` : title;
}
export function arxivQuery(about: string[], on: string[]): string {
  const title = any(about, (w) => `ti:"${w}"`);
  return on.length ? `${title} AND ${any(on, (w) => `abs:"${w}"`)}` : title;
}
export function bnfQuery(about: string[], on: string[], year: number): string {
  const said = (list: string[]) => `(${list.map((w) => `bib.title all "${w}" or bib.subject all "${w}"`).join(" or ")})`;
  return [said(about), ...(on.length ? [said(on)] : []), `bib.publicationdate >= "${year}"`, 'bib.recordtype any "mon"'].join(" and ");
}

async function ask(url: string, what: string, fetchFn: typeof fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new SourceError(`${what} did not answer (${e instanceof Error ? e.message : String(e)})`);
  }
  if (!res.ok) throw new SourceError(`${what} answered HTTP ${res.status}`);
  return readCapped(res, MAX_BYTES, `${what}'s answer`);
}

const flat = (v: unknown): string => String(v ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const authors = (list: string[]): string => (list.length > 3 ? `${list.slice(0, 2).join(", ")} et ${list.length - 2} autres` : list.join(", "));
const listOf = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const line = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ").slice(0, 300);

const HAL_KINDS: Record<string, string> = { ART: "Article", COMM: "Communication", OUV: "Livre", COUV: "Chapitre", THESE: "Thèse", HDR: "Habilitation", REPORT: "Rapport", UNDEFINED: "Prépublication" };

interface HalDoc {
  halId_s?: string;
  title_s?: string[];
  authFullName_s?: string[];
  uri_s?: string;
  submittedDate_tdate?: string;
  docType_s?: string;
  language_s?: string[];
  abstract_s?: string[];
}

export function halEntries(text: string): Entry[] {
  let docs: HalDoc[] | undefined;
  try {
    docs = (JSON.parse(text) as { response?: { docs?: HalDoc[] } }).response?.docs;
  } catch {
    /* said below */
  }
  if (!Array.isArray(docs)) throw new SourceError("HAL did not answer with a list of documents");
  return docs.flatMap((d): Entry[] => {
    const title = flat(d.title_s?.[0]);
    if (!d.halId_s || !title) return [];
    const summary = flat(d.abstract_s?.[0]).slice(0, 5000);
    return [{ externalId: `hal:${d.halId_s}`, kind: "article", title: title.slice(0, 300), detail: line(HAL_KINDS[d.docType_s ?? ""] ?? "Étude", authors(d.authFullName_s ?? []), "HAL"), url: d.uri_s ?? null, publishedAt: d.submittedDate_tdate ?? null, ...(summary && { summary }) }];
  });
}

const xml = (text: string) => new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, parseTagValue: false }).parse(text) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const textOf = (v: unknown): string => flat(typeof v === "object" && v !== null ? (v as Record<string, unknown>)["#text"] : v);

export function arxivEntries(text: string): Entry[] {
  const { feed } = xml(text);
  if (!feed) throw new SourceError("arXiv did not answer with a feed");
  return listOf<Record<string, unknown>>(feed.entry).flatMap((e): Entry[] => {
    const id = /arxiv\.org\/abs\/(.+?)(?:v\d+)?$/.exec(textOf(e.id))?.[1];
    const title = textOf(e.title);
    if (!id || !title) return [];
    const names = listOf(e.author as { name?: string }[]).map((a) => textOf(a.name)).filter(Boolean);
    return [{ externalId: `arxiv:${id}`, kind: "article", title: title.slice(0, 300), detail: line("Prépublication", authors(names), "arXiv"), url: `https://arxiv.org/abs/${id}`, publishedAt: textOf(e.published) || null, summary: textOf(e.summary).slice(0, 5000) }];
  });
}

/** The books of the BnF's answer, the last ones catalogued first. */
export function bnfEntries(text: string): Entry[] {
  const r = xml(text).searchRetrieveResponse;
  if (!r) throw new SourceError("the BnF did not answer with its records");
  if (r.diagnostics) throw new SourceError("the BnF refused the search");
  return listOf<any>(r.records?.record) // eslint-disable-line @typescript-eslint/no-explicit-any
    .flatMap((rec): (Entry & { at: string })[] => {
      const dc = rec.recordData?.dc;
      const ark = textOf(rec.recordIdentifier);
      // « Title / by X ; preface by Y »: the title alone.
      const title = textOf(listOf(dc?.title)[0]).split(" / ")[0]!.trim();
      if (!ark || !title) return [];
      const by = listOf(dc.creator).map((c) => textOf(c).replace(/\s*\([^)]*\)/g, "").replace(/\.\s.*$/, "").trim().replace(/^([^,]+), ([^,]+)$/, "$2 $1")).filter(Boolean);
      const publisher = textOf(listOf(dc.publisher)[0]).replace(/\s*\([^)]*\)$/, "");
      const day = /^(\d{4})(\d{2})(\d{2})$/.exec(textOf(listOf<any>(rec.extraRecordData?.attr).find((a) => a["@_name"] === "CreationDate"))); // eslint-disable-line @typescript-eslint/no-explicit-any
      const at = day ? `${day[1]}-${day[2]}-${day[3]}T00:00:00.000Z` : "";
      return [{ externalId: `bnf:${ark}`, kind: "release", title: title.slice(0, 300), detail: line("Livre", authors(by), publisher, textOf(listOf(dc.date)[0])), url: `https://catalogue.bnf.fr/${ark}`, publishedAt: at || null, at }];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e) => ({ externalId: e.externalId, kind: e.kind, title: e.title, detail: e.detail, url: e.url, publishedAt: e.publishedAt }));
}

let arxivFree = 0;
/** Waits for arXiv's turn: one request every three seconds, whatever the number of searches. */
async function arxivTurn(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, arxivFree);
  arxivFree = at + ARXIV_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

const HAL_TYPES = Object.keys(HAL_KINDS).join(" OR ");

function searchAdapter(own: { id: string; label: string; hint: string; read: (about: string[], on: string[], fetchFn: typeof fetch, now: Date) => Promise<Entry[]> }): Adapter {
  return {
    id: own.id,
    label: own.label,
    hint: own.hint,
    families: ["theme"],
    fields: [{ key: "with", label: "Et aussi un de ces mots (séparés par des virgules, facultatif)", placeholder: "équipe, travail" }],
    normalise(ref, settings) {
      const on = wordsOf(settings.with, "settings.with", true);
      return { ref: wordsOf(ref, "ref").join(", "), settings: on.length ? { with: on.join(", ") } : {} };
    },
    async fetch({ ref, settings, cursor, fetch, now }) {
      const asked = cursor ? (JSON.parse(cursor) as { at?: string }).at : undefined;
      if (asked && now.getTime() - Date.parse(asked) < EVERY_MS) return { entries: [], cursor };
      const entries = await own.read(wordsOf(ref, "ref"), wordsOf(settings.with, "settings.with", true), fetch, now);
      return { entries, cursor: JSON.stringify({ at: now.toISOString() }) };
    },
  };
}

export const hal = searchAdapter({
  id: "hal",
  label: "Études et thèses (HAL)",
  hint: "Les mots cherchés dans les titres, séparés par des virgules",
  async read(about, on, fetchFn) {
    const p = new URLSearchParams({ q: halQuery(about, on), fq: `docType_s:(${HAL_TYPES})`, sort: "submittedDate_tdate desc", rows: String(ROWS), wt: "json", fl: "halId_s,title_s,authFullName_s,uri_s,submittedDate_tdate,docType_s,abstract_s" });
    return halEntries(await ask(`https://api.archives-ouvertes.fr/search/?${p}`, "HAL", fetchFn));
  },
});

export const arxiv = searchAdapter({
  id: "arxiv",
  label: "Prépublications (arXiv, en anglais)",
  hint: "Les mots cherchés dans les titres, en anglais, séparés par des virgules",
  async read(about, on, fetchFn) {
    await arxivTurn();
    const p = new URLSearchParams({ search_query: arxivQuery(about, on), sortBy: "submittedDate", sortOrder: "descending", max_results: String(ROWS) });
    return arxivEntries(await ask(`https://export.arxiv.org/api/query?${p}`, "arXiv", fetchFn));
  },
});

export const bnf = searchAdapter({
  id: "bnf",
  label: "Livres parus en France (catalogue de la BnF)",
  hint: "Les mots cherchés dans les titres et les sujets, séparés par des virgules",
  async read(about, on, fetchFn, now) {
    // In the first months, a book of the year before is still new.
    const year = now.getUTCMonth() < 3 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
    const p = new URLSearchParams({ version: "1.2", operation: "searchRetrieve", recordSchema: "dublincore", maximumRecords: "50", query: bnfQuery(about, on, year) });
    return bnfEntries(await ask(`https://catalogue.bnf.fr/api/SRU?${p}`, "the BnF", fetchFn));
  },
});
