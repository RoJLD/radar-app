// The reading of a title's words, the page's own (web/words.js), typed here.
// @ts-expect-error no types: served to the page as it is
import * as words from "../../web/words.js";

export interface Token {
  stem: string;
  text: string;
  at: number;
  end: number;
}

export const { tokens, titleOf } = words as { tokens(title: string): Token[]; titleOf(title: string): string };
