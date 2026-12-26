// The price of a product on its page, as the shop writes it for the search engines (schema.org's Product and Offer, or
// the page's price tags): never guessed from the text. An item when it goes down, « now » under the price one waits for.
import { parse } from "node-html-parser";
import { InputError } from "../core/model.ts";
import { SourceError, sha256, type Adapter } from "../core/sources.ts";
import { isThing, listOf, said, thingsOf, type Thing } from "./jsonld.ts";
import { publicUrl, readPolitely, type PoliteCursor } from "./polite.ts";

/** A drop smaller than this part of the price is not told. */
const LEAST_DROP = 0.01;

interface Cursor extends PoliteCursor {
  /** The last price read, and its currency. */
  price?: number;
  currency?: string;
  name?: string;
  /** Whether the price waited for was reached at the last check. */
  reached?: boolean;
}

/** « 1 299,90 € », « 1,299.90 » or 1299.9 as a number; null for anything else. */
export function amountOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[^\d.,]/g, "");
  const cents = /[.,](\d{1,2})$/.exec(s);
  s = cents ? `${s.slice(0, cents.index).replace(/[.,]/g, "")}.${cents[1]}` : s.replace(/[.,]/g, "");
  const n = Number(s);
  return s && Number.isFinite(n) && n > 0 ? n : null;
}

export const money = (n: number, currency: string): string => {
  try {
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(n).replace(/[\u00a0\u202f]/g, " ");
  } catch {
    return `${n} ${currency}`;
  }
};

export interface Offer {
  name: string;
  price: number;
  currency: string;
}

/** The product a page sells and its lowest price; null when the page does not say it. */
export function offerOf(html: string): Offer | null {
  const root = parse(html);
  const title = said(root.querySelector('meta[property="og:title"]')?.getAttribute("content") ?? root.querySelector("title")?.text);
  const priceIn = (o: Thing): { price: number; currency: string }[] => {
    const spec = listOf(o.priceSpecification).filter(isThing);
    const price = amountOf(o.lowPrice ?? o.price) ?? spec.map((s) => amountOf(s.price)).find((p) => p !== null) ?? null;
    const currency = said(o.priceCurrency) || spec.map((s) => said(s.priceCurrency)).find(Boolean) || "EUR";
    return price === null ? listOf(o.offers).filter(isThing).flatMap(priceIn) : [{ price, currency }];
  };
  // The first product is the page's; the others are often what the shop recommends beside it.
  for (const p of thingsOf(root, /^(Product|ProductGroup|IndividualProduct|ProductModel|Vehicle|Book)$/)) {
    const prices = [p, ...listOf(p.hasVariant).filter(isThing)].flatMap((x) => listOf(x.offers).filter(isThing).flatMap(priceIn));
    const lowest = prices.sort((a, b) => a.price - b.price)[0];
    if (lowest) return { name: said(p.name) || title, ...lowest };
  }
  const meta = (key: string) => root.querySelector(`meta[property="${key}"]`)?.getAttribute("content");
  const tag = root.querySelector('[itemprop="price"]');
  const price = amountOf(meta("product:price:amount") ?? meta("og:price:amount") ?? tag?.getAttribute("content") ?? tag?.text);
  if (price === null) return null;
  return { name: title, price, currency: meta("product:price:currency") ?? meta("og:price:currency") ?? root.querySelector('[itemprop="priceCurrency"]')?.getAttribute("content") ?? "EUR" };
}

function checkTarget(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = amountOf(v);
  if (n === null) throw new InputError("settings.target", "must be a price, such as 80 or 79,90");
  return n;
}

export const price: Adapter = {
  id: "price",
  label: "Prix d'un produit (dire quand il baisse)",
  hint: "L'adresse de la page du produit, chez un marchand qui y écrit son prix pour les moteurs de recherche",
  families: ["theme", "oeuvre"],
  fields: [{ key: "target", label: "Me prévenir à partir de ce prix seulement (facultatif)", placeholder: "79,90" }],
  normalise(ref, settings) {
    const target = checkTarget(settings.target);
    return { ref: publicUrl(ref), settings: target === null ? {} : { target: String(target) } };
  },
  async fetch({ ref, settings, cursor, fetch, now }) {
    const target = checkTarget(settings.target);
    const c = (cursor ? JSON.parse(cursor) : {}) as Cursor;
    const r = await readPolitely(ref, c, "text/html, application/xhtml+xml;q=0.9, */*;q=0.5", fetch, now);
    if (r.text === null) return { entries: [], cursor: JSON.stringify({ ...c, ...r.cursor }) };
    const offer = offerOf(r.text);
    if (!offer) throw new SourceError("the page does not write its price for the search engines: Radar cannot follow it");
    const { name, price: is, currency } = offer;
    const reached = target !== null && is <= target;
    const next: Cursor = { ...r.cursor, price: is, currency, name, reached };
    // Another currency is another price list: nothing to compare.
    const was = c.currency === currency ? c.price : undefined;
    const dropped = was !== undefined && is <= was * (1 - LEAST_DROP);
    const tell = target === null ? dropped : reached && (!c.reached || dropped);
    if (!tell) return { entries: [], ...(name && { name: name.slice(0, 300) }), cursor: JSON.stringify(next) };
    const id = await sha256(`${ref}\n${is}\n${now.toISOString().slice(0, 10)}`);
    return {
      entries: [
        {
          externalId: `price:${id.slice(0, 32)}`,
          kind: reached ? "alert" : "announcement",
          title: `${name || new URL(ref).hostname} : ${money(is, currency)}`.slice(0, 300),
          detail: [dropped && `au lieu de ${money(was!, currency)} (−${Math.round((1 - is / was!) * 100)} %)`, reached && `sous ton prix de ${money(target!, currency)}`, new URL(ref).hostname.replace(/^www\./, "")].filter(Boolean).join(" · ").slice(0, 300),
          url: ref,
          publishedAt: now.toISOString(),
        },
      ],
      ...(name && { name: name.slice(0, 300) }),
      cursor: JSON.stringify(next),
    };
  },
};
