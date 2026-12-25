// The page's ranking (web/algo.js), for the feeds the server gives: the same code, so a feed read elsewhere is in the
// order the page shows. The page's modules are plain JavaScript, typed here.
// @ts-expect-error no types: served to the page as it is
import * as algo from "../../web/algo.js";
import type { Algorithm } from "./algorithm.ts";
import type { Follow, Item } from "./model.ts";

interface Ranking {
  DEFAULT_ALGORITHM: Algorithm;
  rank<T extends Item>(items: T[], follows: Follow[], algorithm: Algorithm, now: number): { item: T }[];
  publisherOf(item: Item, follow: Follow): string;
}

export const { DEFAULT_ALGORITHM, rank, publisherOf } = algo as Ranking;
