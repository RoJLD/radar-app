// The projects and the decisions of the user's « brain », a folder of theirs on this machine: a registry of projects
// and, for each, a log of decisions in Markdown (src/node/brain.ts reads them, never writes). An article that touches
// a project by a word is shown with the decisions of that project that hold the word too. Rules only, on words the
// user chose: Radar says that both speak of it, not that the decision must change. Pure.
import { says } from "./actions.ts";
import { plain } from "./relevance.ts";

export interface Decision {
  /** YYYY-MM-DD. */
  date: string;
  title: string;
  body: string;
}

export interface BrainProject {
  /** Its name in the registry; a project of Radar with that name is the same one. */
  id: string;
  title: string;
  decisions: Decision[];
}

/** A decision to read again, on an article's card. */
export interface ToReread {
  project: string;
  /** The word both hold. */
  word: string;
  date: string;
  title: string;
  /** The passage that holds the word, when the title does not. */
  line: string;
}

/** « ## 2026-01-31 — The title », or « ## ADR-012: The title (2026-01-31) ». */
const DATED = /^(\d{4}-\d{2}-\d{2})\s+[—–-]\s+(.+)$/;
const NUMBERED = /^(?:ADR-\S+:\s+)?(.+?)\s+\((\d{4}-\d{2}-\d{2})\)$/;
const REVERSAL = /^REVERSAL:\s*/i;
const MAX_LINE = 220;
const PER_ARTICLE = 3;

/** The decisions of a log, in its order; a heading that is not one is passed over. */
export function decisionsIn(markdown: string): Decision[] {
  const out: Decision[] = [];
  for (const part of markdown.replace(/\r\n?/g, "\n").split(/^## /m).slice(1)) {
    const end = part.indexOf("\n");
    const heading = (end < 0 ? part : part.slice(0, end)).trim();
    const body = end < 0 ? "" : part.slice(end + 1).trim();
    const dated = DATED.exec(heading);
    const numbered = dated ? null : NUMBERED.exec(heading);
    if (dated) out.push({ date: dated[1]!, title: dated[2]!, body });
    else if (numbered) out.push({ date: numbered[2]!, title: numbered[1]!, body });
  }
  return out;
}

/** Those still in force: one that a later « REVERSAL: <its title> » takes back is left out. */
export function inForce(decisions: readonly Decision[]): Decision[] {
  const reversed = new Map<string, string>();
  for (const d of decisions) if (REVERSAL.test(d.title)) reversed.set(plain(d.title.replace(REVERSAL, "")), d.date);
  return decisions.filter((d) => !((reversed.get(plain(d.title)) ?? "") >= d.date));
}

function passage(body: string, word: string): string {
  const sentence = body.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).find((s) => says(s, word)) ?? "";
  const text = sentence.replace(/[*`]/g, "").trim();
  if (text.length <= MAX_LINE) return text;
  const at = plain(text).indexOf(plain(word));
  const from = Math.max(0, Math.min(at - MAX_LINE / 2, text.length - MAX_LINE));
  return `${from ? "…" : ""}${text.slice(from, from + MAX_LINE).trim()}…`;
}

/** Looks each (project, word) up once, however many articles hold it. */
export function rereader(brain: readonly BrainProject[]): (project: string, words: readonly string[]) => ToReread[] {
  const kept = new Map<string, ToReread[]>();
  const about = (p: BrainProject, word: string): ToReread[] => {
    const key = `${p.id}\n${word}`;
    let list = kept.get(key);
    if (!list) {
      const newest = [...p.decisions].sort((a, b) => b.date.localeCompare(a.date));
      const inTitle = newest.filter((d) => says(d.title, word));
      const inBody = inTitle.length >= PER_ARTICLE ? [] : newest.filter((d) => !inTitle.includes(d) && says(d.body, word));
      list = [...inTitle, ...inBody].slice(0, PER_ARTICLE).map((d) => ({ project: p.id, word, date: d.date, title: d.title, line: inTitle.includes(d) ? "" : passage(d.body, word) }));
      kept.set(key, list);
    }
    return list;
  };
  return (project, words) => {
    const p = brain.find((b) => plain(b.id) === plain(project));
    const out = new Map<string, ToReread>();
    if (p) for (const w of words) for (const r of about(p, w)) if (!out.has(r.title)) out.set(r.title, r);
    return [...out.values()].slice(0, PER_ARTICLE);
  };
}
