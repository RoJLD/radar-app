// The products followed, shared with the app Erreurs de prix by files of the hub's common folder: each app writes its
// own and reads the other's, never the reverse. What the other's says is data: a name to search, prices, words to leave
// out. An unknown field is ignored, a product badly written is skipped, another version is not read.
import { plain } from "./relevance.ts";

export const PRODUCTS_KIND = "hub.followed-products/v1";
export const MAX_PRODUCTS = 200;

export interface Product {
  id: string;
  name: string;
  /** Words that set a listing aside. */
  without: string[];
  least: number;
  /** The maximum price, delivery included. */
  most: number;
  currency: string;
  new_only: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isPrice = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const sameName = (a: string, b: string) => plain(squash(a)) === plain(squash(b));

export const productsFile = (products: Product[], now: Date) => ({ kind: PRODUCTS_KIND, at: now.toISOString(), products: products.slice(0, MAX_PRODUCTS) });

/** The products of a file; null when it is not one of this version. */
export function readProducts(v: unknown): Product[] | null {
  if (!isObject(v) || v.kind !== PRODUCTS_KIND || !Array.isArray(v.products)) return null;
  return v.products.slice(0, MAX_PRODUCTS).flatMap((p: unknown): Product[] => {
    if (!isObject(p) || typeof p.name !== "string" || !isPrice(p.most) || p.most === 0) return [];
    const name = squash(p.name);
    const least = p.least ?? 0;
    if (!/[\p{L}\p{N}]/u.test(name) || name.length > 200 || !isPrice(least) || least >= p.most) return [];
    const without = Array.isArray(p.without) ? p.without.filter((w): w is string => typeof w === "string" && /[\p{L}\p{N}]/u.test(w) && w.length <= 80).slice(0, 50) : [];
    return [{ id: String(p.id ?? name), name, without, least, most: p.most, currency: typeof p.currency === "string" ? p.currency : "EUR", new_only: p.new_only === true }];
  });
}
