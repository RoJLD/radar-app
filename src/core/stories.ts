// The same fact told by several publishers. Two titles tell the same story when they share enough of their rare words
// within a few days; rules only, on the titles, so a story can be missed but the page always shows what was put
// together. Pure: GET /api/stories, the feed's cards and the reports read it.
import { plain } from "./relevance.ts";
import { publisherOf } from "./report.ts";
import type { Item } from "./model.ts";

/** Two titles further apart than this tell two stories. */
export const STORY_DAYS = 5;
/** The share of rare words two titles must have in common (a cosine, 0 to 1), and how many at the least. */
const LIKE = 0.45;
const SHARED = 3;
const DAY_MS = 86_400_000;
const STEM = 6;
const STOP = new Set(
  "alors apres au aucun aussi autre aux avant avec avoir bien car ce cela ces cet cette ceux chez comme comment contre dans de des deux devant doit donc dont du elle elles en encore entre est et etaient etait etre eux face faire fait faut font fois ici il ils je jour jours la le les leur leurs lors lui ma mais mes moins mon meme ne ni nos notre nous on ont ou par parce pas pendant peu peut peuvent plus plusieurs pour pourquoi pres quand que quel quelle quelles quels qui quoi sa sans se selon sera ses si son sont sous sur ta tandis te tes toi ton tous tout toute toutes tres trois tu un une va vers veut voici voir vos votre vous annee annees ans mois semaine nouveau nouvel nouvelle nouveaux france francais the of and to in for on with is are".split(" "),
);

export interface Story {
  /** Its items, the first published first. */
  items: Item[];
  /** The publishers, each once. */
  publishers: string[];
  /** A title says the fact is denied or disputed. */
  disputed: boolean;
}

/** The rare words of a title: without accents, endings nor the words every title has; a number stays whole. */
export function wordsOf(title: string): Set<string> {
  const out = new Set<string>();
  for (const w of plain(title).replace(/(?<=\d)[\s\u202f\u00a0](?=\d{3})/g, "").match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (STOP.has(w) || (w.length < 3 && !/^\d{2}$/.test(w))) continue;
    out.add(/\d/.test(w) ? w : w.slice(0, STEM));
  }
  return out;
}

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
      return { items: list, publishers: [...names.values()], disputed: list.some((i) => DISPUTED.test(plain(i.title))) };
    })
    .filter((s) => s.publishers.length > 1)
    .sort((a, b) => b.publishers.length - a.publishers.length || when(b.items[0]!) - when(a.items[0]!));
}
