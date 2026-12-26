// Where the sources do not agree: figures that differ for one fact, a denial, and titles that take opposite sides on one
// subject. Rules on the words of the titles: they show where to look, they never say who is right. Pure: core/stories.ts,
// GET /api/signals and the reports read it.
import type { Item } from "./model.ts";
import { found, plain } from "./relevance.ts";
import { dateOf, publisherOf } from "./report.ts";
import { termsOf } from "./signals.ts";
import { titleOf } from "./words.ts";

/** One thing counted, and the figures given for it, each with who gives it. */
export interface Figures {
  of: string;
  values: { value: string; publishers: string[] }[];
}

const FIGURE = /(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s?(%|€|\p{L}{3,})/gu;
/** What is counted in time, or is a date: two titles rarely speak of the same one. */
const TIME = /^(janv|fevr|mars$|avri|mai$|juin|juil|aout|sept|octo|nove|dece|jour|semai|mois|heure|minute|seconde|ans?$|annee|fois|eme|ieme|premi|derni|nouve|autre)/;

/** The figures the titles of one fact do not agree on; a title that gives several for one thing says nothing of it. */
export function figuresOf(items: readonly Item[]): Figures[] {
  const things = new Map<string, { of: string; values: Map<string, Set<string>> }>();
  for (const i of items) {
    const inTitle = new Map<string, { of: string; values: Set<string> }>();
    for (const [, value, unit] of titleOf(i.title).matchAll(FIGURE)) {
      const u = plain(unit!);
      if (TIME.test(u)) continue;
      const t = inTitle.get(u.slice(0, 5)) ?? { of: unit!.toLowerCase(), values: new Set() };
      t.values.add(value!.replace(".", ","));
      inTitle.set(u.slice(0, 5), t);
    }
    for (const [key, t] of inTitle) {
      if (t.values.size > 1) continue;
      const all = things.get(key) ?? { of: t.of, values: new Map() };
      const [value] = t.values;
      all.values.set(value!, (all.values.get(value!) ?? new Set()).add(publisherOf(i)));
      things.set(key, all);
    }
  }
  return [...things.values()]
    .filter((t) => t.values.size > 1 && new Set([...t.values.values()].flatMap((p) => [...p])).size > 1)
    .map((t) => ({ of: t.of, values: [...t.values].map(([value, p]) => ({ value, publishers: [...p] })) }));
}

/** « 300 postes (Le Courrier), 450 postes (La Gazette) ». */
export const figuresLine = (f: Figures): string => f.values.map((v) => `${v.value.replace(/\B(?=(\d{3})+(?!\d))/g, v.value.includes(",") ? "" : "\u202f")}\u00a0${f.of} (${v.publishers.join(", ")})`).join(", ");

const starts = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})`, "u");
const FOR = starts("amelior|benefi[ct]|bienfait|atouts?\\b|avantage|booste|efficac|gagnant|favoris|plebiscit|succes\\b|levier|renforc|eloge|en faveur|vertus?\\b|vertueu|indispensable|sedui|porte ses fruits|tient ses promesses");
const AGAINST = starts("nui(?:t|sent|sible)|danger|risques?\\b|derives?\\b|pieges?\\b|echecs?\\b|echoue|limites?\\b|inefficac|contre-productif|critique|mefi|menace|degrad|fin d[ue]\\b|abandon|recul|mythe|illusion|toxique|inutile|fragilis|decept|decoi|decu|pervers|ne tient pas");
/** A question or a negation may turn the words round: such a title takes no side here. */
const UNSURE = /\?|(?<![\p{L}])(pas|sans|aucune?|ni|jamais|moins)(?![\p{L}])/u;

/** The side a title takes, from its words; null when it takes none, or both. */
export function sideOf(title: string): "for" | "against" | null {
  const t = plain(title);
  if (UNSURE.test(t.replace(/ne tient pas/g, ""))) return null;
  const [pro, con] = [FOR.test(t), AGAINST.test(t)];
  return pro === con ? null : pro ? "for" : "against";
}

export interface Debate {
  subject: string;
  for: Item[];
  against: Item[];
}

/** The most titles shown on a side. */
const SIDE = 3;

/**
 * The subjects on which publishers take opposite sides: the user's keywords, and the subjects on the rise (their key and
 * their name, core/signals.ts). Newest first within a side; the subject with the most on both sides first.
 */
export function debatesOf(items: readonly Item[], keywords: readonly string[], rising: readonly { key: string; term: string }[] = []): Debate[] {
  const taken = items
    .filter((i) => i.source === "rss" && i.feedback !== "not")
    .flatMap((i) => {
      const side = sideOf(i.title);
      return side ? [{ item: i, side, title: plain(i.title), terms: termsOf(i.title) }] : [];
    })
    .sort((a, b) => dateOf(b.item).localeCompare(dateOf(a.item)));
  const subjects = [
    ...rising.map((r) => ({ subject: r.term, holds: (t: (typeof taken)[number]) => t.terms.has(r.key) })),
    ...[...new Set(keywords)].map((k) => ({ subject: k, holds: (t: (typeof taken)[number]) => found(t.title, [plain(k)]).length > 0 })),
  ];
  const seen = new Set<string>();
  return subjects
    .flatMap(({ subject, holds }) => {
      const on = taken.filter(holds);
      const side = (s: "for" | "against") => on.filter((t) => t.side === s).map((t) => t.item);
      const facing = (list: Item[], others: Item[]) => list.filter((i) => others.some((o) => publisherOf(o) !== publisherOf(i)));
      const [pro, against] = [facing(side("for"), side("against")), facing(side("against"), side("for"))];
      const same = on.map((t) => t.item.id).join();
      if (!pro.length || !against.length || seen.has(same)) return [];
      seen.add(same);
      return [{ subject, for: pro, against }];
    })
    .sort((a, b) => Math.min(b.for.length, b.against.length) - Math.min(a.for.length, a.against.length))
    .map((d) => ({ ...d, for: d.for.slice(0, SIDE), against: d.against.slice(0, SIDE) }));
}
