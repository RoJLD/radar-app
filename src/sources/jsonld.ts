// What a page says of itself for the machines: its schema.org data, written as JSON-LD.
import type { HTMLElement } from "node-html-parser";

export type Thing = Record<string, unknown>;

export const listOf = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
export const isThing = (v: unknown): v is Thing => typeof v === "object" && v !== null && !Array.isArray(v);
/** A value as text: itself, or its name. */
export const said = (v: unknown): string => {
  const x = listOf(v)[0];
  return (typeof x === "string" || typeof x === "number" ? String(x) : isThing(x) ? said(x.name) : "").replace(/\s+/g, " ").trim();
};

const MAX_DEPTH = 6;

/** The things of a page whose type is one of `types`, wherever they are; a block that is not JSON is passed over. */
export function thingsOf(root: HTMLElement, types: RegExp): Thing[] {
  const out: Thing[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isThing(v)) {
      if (listOf(v["@type"]).some((t) => typeof t === "string" && types.test(t.replace(/^https?:\/\/schema\.org\//, "")))) out.push(v);
      else for (const x of Object.values(v)) if (typeof x === "object") walk(x, depth + 1);
    }
  };
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.rawText.replace(/^\s*(?:<!--|\/\/<!\[CDATA\[)|(?:-->|\/\/\]\]>)\s*$/g, "")), 0);
    } catch {
      /* not JSON */
    }
  }
  return out;
}
