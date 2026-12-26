// The same fact told by several publishers. Two titles tell the same story when they share enough of their rare words
// within a few days; rules only, on the titles, so a story can be missed but the page always shows what was put
// together. Pure: GET /api/stories, the feed's cards and the reports read it.
import { plain } from "./relevance.ts";
import { publisherOf } from "./report.ts";
import { figuresOf, type Figures } from "./debates.ts";
import type { Item } from "./model.ts";
import { tokens } from "./words.ts";

/** Two titles further apart than this tell two stories. */
export const STORY_DAYS = 5;
/** The share of rare words two titles must have in common (a cosine, 0 to 1), and how many at the least. */
const LIKE = 0.45;
const SHARED = 3;
const DAY_MS = 86_400_000;
export interface Story {
  /** Its items, the first published first. */
  items: Item[];
  /** The publishers, each once. */
  publishers: string[];
  /** A title says the fact is denied or disputed. */
  disputed: boolean;
  /** The figures its titles do not agree on. */
  figures: Figures[];
}

/** A story whose sources do not agree, as far as their titles tell. */
export const isContested = (s: Story): boolean => s.disputed || s.figures.length > 0;

/** The rare words of a title: without accents, endings nor the words every title has; a number stays whole. */
export const wordsOf = (title: string): Set<string> => new Set(tokens(title).filter((t) => t.text.length > 2 || /\d/.test(t.text)).map((t) => t.stem));

const DISPUTED = /\b(dement|dementi\w*|dementent|conteste\w*|contestation|faux|fausse|infox|intox|fake news|refute\w*|vrai ou faux)\b/;

/** Who published an item, compared: « Le Monde.fr » and « Le Monde » are one. */
const who = (i: Item): string => plain(publisherOf(i)).replace(/\.(fr|com|org|net|eu|info)$/, "").replace(/[^\p{L}\p{N}]/gu, "");
const when = (i: Item): number => Date.parse(i.publishedAt ?? i.createdAt);

/** The stories that at least two publishers tell, the most told first; read in the feeds only (an anime's episodes are none). */
export function storiesOf(items: readonly Item[]): Story[] {
  const docs = items.filter((i) => i.source === "rss").map((item) => ({ item, words: wordsOf(item.title), at: when(item) })).sort((a, b) => a.at - b.at || a.item.id.localeCompare(b.item.id));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.words) df.set(w, (df.get(w) ?? 0) + 1);
  const weight = (w: string) => Math.log(1 + docs.length / df.get(w)!);
  const norm = docs.map((d) => Math.sqrt([...d.words].reduce((n, w) => n + weight(w) ** 2, 0)));
  const like = (a: number, b: number): number => {
    const shared = [...docs[a]!.words].filter((w) => docs[b]!.words.has(w));
    if (shared.length < SHARED) return 0;
    return shared.reduce((n, w) => n + weight(w) ** 2, 0) / (norm[a]! * norm[b]!);
  };
  // Each title joins the story whose titles it is the most like on average: one common title never chains two stories.
  const groups: number[][] = [];
  docs.forEach((d, i) => {
    let best: number[] | null = null;
    let top = LIKE;
    for (const g of groups) {
      if (d.at - docs[g.at(-1)!]!.at > STORY_DAYS * DAY_MS) continue;
      const mean = g.reduce((n, j) => n + like(i, j), 0) / g.length;
      if (mean >= top) [best, top] = [g, mean];
    }
    if (best) best.push(i);
    else groups.push([i]);
  });
  return groups
    .map((g) => {
      const list = g.map((i) => docs[i]!.item);
      const names = new Map(list.filter((i) => who(i)).map((i) => [who(i), publisherOf(i)] as const));
      return { items: list, publishers: [...names.values()], disputed: list.some((i) => DISPUTED.test(plain(i.title))), figures: figuresOf(list) };
    })
    .filter((s) => s.publishers.length > 1)
    .sort((a, b) => b.publishers.length - a.publishers.length || when(b.items[0]!) - when(a.items[0]!));
}
