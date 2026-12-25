// Ready-made themes: a name, its sort by relevance and its sources, added in one go (POST /api/packs/:id). Once added
// it is a follow like any other, whose keywords and sources the user changes. What someone watches is theirs: the list
// is in the host's data (data/packs.json, out of git), never in the code; fixtures/packs.json is an invented one.
import { InputError } from "./model.ts";
import { parseRelevance, type Relevance } from "./relevance.ts";
import { parseReportSettings, type ReportSettings } from "./report.ts";

export interface Pack {
  id: string;
  name: string;
  /** Shown by the page (French, the page's language). */
  description: string;
  relevance: Relevance;
  report: ReportSettings;
  /** Addresses of RSS or Atom feeds. */
  feeds: string[];
}

/** Checks the host's own list of themes (data/packs.json). */
export function parsePacks(v: unknown): Pack[] {
  if (!Array.isArray(v)) throw new InputError("packs", "the themes must be a list");
  const packs = v.map((p: Record<string, unknown>, i): Pack => {
    const text = (key: string, max: number): string => {
      const s = p?.[key];
      if (typeof s !== "string" || !s.trim() || s.length > max) throw new InputError(`packs[${i}].${key}`, `${key} must be a text of 1 to ${max} characters`);
      return s.trim();
    };
    const relevance = parseRelevance(p?.relevance);
    const report = parseReportSettings(p?.report);
    if (!relevance || !report) throw new InputError(`packs[${i}]`, "a theme has its relevance and its report");
    if (!Array.isArray(p.feeds) || !p.feeds.length || p.feeds.length > 50 || !p.feeds.every((f) => typeof f === "string" && /^https?:\/\//.test(f))) throw new InputError(`packs[${i}].feeds`, "feeds must be 1 to 50 addresses");
    return { id: text("id", 60), name: text("name", 200), description: text("description", 400), relevance, report, feeds: p.feeds as string[] };
  });
  if (new Set(packs.map((p) => p.id)).size !== packs.length) throw new InputError("packs", "two themes have the same id");
  return packs;
}
