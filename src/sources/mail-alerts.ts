// The listings, the deals and the prices that leboncoin, Dealabs and idealo send by e-mail: the user makes the alert there, and Radar
// reads the e-mail. It never opens their pages (leboncoin and idealo forbid robots). Nothing here is verified: a price far under
// the one waited for is told « à vérifier », never as a price error.
import { parse, type HTMLElement, type Node } from "node-html-parser";
import type { AlertMail, AlertSite, Inbox } from "../core/inbox.ts";
import { InputError } from "../core/model.ts";
import type { Product } from "../core/products.ts";
import { found, plain } from "../core/relevance.ts";
import { SourceError, sha256, type Adapter, type Entry } from "../core/sources.ts";
import { amountOf, money } from "./price.ts";

/** Without a least price, one under this part of the maximum is « à vérifier ». */
const TOO_LOW = 0.4;
/** That many alerts not understood, and none understood: the site changed its e-mails. */
const UNREAD_ALARM = 3;
const MAX_TITLE = 200;
const PRICE = /(\d[\d\s\u00a0\u202f.,]*)\s*€/;
/** The words of a button, a menu or a footer, not of a listing. */
const BUTTON = /^(voir|decouvr|modifier|gerer|supprimer|se desabonner|desabonn|acceder|contacter|cliquez|clique|j'en profite|en profiter|mes recherches|nouvelle recherche|telecharger|aide|confidentialite|mentions)/;

export interface Listing {
  title: string;
  price: number;
  url: string;
}

const squash = (s: string) => s.replace(/[\s\u00a0\u202f\u200b-\u200d\ufeff]+/g, " ").trim();

/** The texts of an e-mail in their order, each with the link that holds it. */
function textsOf(html: string): { text: string; href: string | null }[] {
  const out: { text: string; href: string | null }[] = [];
  const walk = (n: Node, href: string | null) => {
    const tag = (n as HTMLElement).rawTagName?.toLowerCase();
    if (tag === "style" || tag === "script" || tag === "head" || tag === "title") return;
    const link = tag === "a" ? ((n as HTMLElement).getAttribute("href") ?? null) : href;
    if (n.nodeType === 3) {
      const text = squash(n.text);
      if (text) out.push({ text, href: link });
      return;
    }
    for (const c of n.childNodes) walk(c, link);
  };
  walk(parse(html), null);
  return out;
}

/** The listings of an e-mail: each price, with the longest linked text between the price before it and itself. */
export function listingsOf(html: string): Listing[] {
  const list: Listing[] = [];
  let before: { text: string; href: string }[] = [];
  for (const { text, href } of textsOf(html)) {
    const price = PRICE.exec(text);
    const words = price ? squash(text.replace(price[0], " ").replace(/[\s:–—-]+$/, "")) : text;
    if (href && /\p{L}{2}/u.test(words) && !BUTTON.test(plain(words))) before.push({ text: words, href });
    if (!price) continue;
    const amount = amountOf(price[1]!.trim());
    const title = before.sort((a, b) => b.text.length - a.text.length)[0];
    if (amount !== null && title) list.push({ title: title.text.slice(0, MAX_TITLE), price: amount, url: title.href });
    before = [];
  }
  return list;
}

/** A link to the site itself, without what follows the reader; null for another host, which is not opened from Radar. */
export function siteLink(href: string, host: string): string | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" || u.username || u.password || (u.hostname !== host && !u.hostname.endsWith(`.${host}`))) return null;
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|at_|xtor)/.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return null;
  }
}

const wordsOf = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Every word of a name is in the text, as the start of a word. */
export const cites = (text: string, name: string): boolean => {
  const words = wordsOf(name);
  return words.length > 0 && found(plain(text), words).length === words.length;
};

export interface Wanted {
  name: string;
  without: string[];
  least: number;
  most: number | null;
}

/** Of what an e-mail lists, what a product waits for, as entries. */
async function entriesFor(site: Site, mail: AlertMail, listings: Listing[], w: Wanted): Promise<Entry[]> {
  const out: Entry[] = [];
  // A price error lasts minutes: what a reader reports as one comes first, though nobody checked it.
  const glitch = (title: string) => site.id === "dealabs" && cites(`${title} ${mail.subject}`, "erreur prix");
  // The site's own search found them: an alert that bears the product's name vouches for titles worded otherwise.
  const vouched = cites(mail.subject, w.name);
  for (const l of listings) {
    if (!(vouched || cites(l.title, w.name)) || w.without.some((x) => cites(l.title, x))) continue;
    if (w.most !== null && l.price > w.most) continue;
    const low = l.price < w.least || (w.most !== null && !w.least && l.price < w.most * TOO_LOW);
    const url = siteLink(l.url, site.host);
    const ad = url && /\/(\d{7,})(?:[/?#.]|$)/.exec(url)?.[1];
    const id = await sha256([ad ?? plain(l.title), l.price].join("\n"));
    out.push({
      externalId: `${site.id}:${id.slice(0, 32)}`,
      kind: (w.most !== null && !low) || glitch(l.title) ? "alert" : "announcement",
      title: `${l.title} : ${money(l.price, "EUR")}`,
      detail: [low && `à vérifier : prix très bas, ${site.low}`, w.most !== null && !low && `sous ton prix de ${money(w.most, "EUR")}`, site.note, !url && "ouvre l’e-mail pour voir l’annonce"].filter(Boolean).join(" · "),
      url,
      publishedAt: mail.at,
    });
  }
  return out;
}

export interface Site {
  id: AlertSite;
  host: string;
  label: string;
  note: string;
  /** What a very low price often is there. */
  low: string;
}

const SHADY = "souvent une arnaque ou un objet abîmé";

export const LEBONCOIN: Site = { id: "leboncoin", host: "leboncoin.fr", label: "Leboncoin (par tes alertes e-mail)", note: "leboncoin, hors livraison", low: SHADY };
export const DEALABS: Site = { id: "dealabs", host: "dealabs.com", label: "Dealabs (par tes alertes e-mail)", note: "signalé sur Dealabs, à vérifier", low: "peut-être une erreur, ou un accessoire" };
export const IDEALO: Site = { id: "idealo", host: "idealo.fr", label: "idealo (par tes alertes e-mail)", note: "chez un marchand d’idealo", low: "peut-être une erreur, ou un marchand douteux" };

const priceSetting = (v: unknown, field: string): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = amountOf(v);
  if (n === null) throw new InputError(`settings.${field}`, "must be a price, such as 80 or 79,90");
  return n;
};

/** What a source of this kind waits for, from what the user typed. */
export function wantedFrom(name: string, s: Record<string, unknown>): Wanted {
  const without = typeof s.without === "string" ? s.without.split(",").map(squash).filter((x) => wordsOf(x).length) : [];
  const [most, least] = [priceSetting(s.most, "most"), priceSetting(s.least, "least") ?? 0];
  if (most !== null && least >= most) throw new InputError("settings.least", "must be under the maximum price");
  return { name, without, least, most };
}

/** `others`: the products another app of the user follows, for a source that watches them all (`settings.list`). */
export function mailAlerts(site: Site, inbox: Inbox, others?: () => Promise<Product[]>): Adapter {
  return {
    id: site.id,
    label: site.label,
    hint: `Le produit, en quelques mots. Crée d’abord l’alerte e-mail sur ${site.host}, avec les mêmes mots.`,
    families: ["theme", "oeuvre"],
    fields: [
      { key: "most", label: "Ton prix maximum (facultatif)", placeholder: "150" },
      { key: "least", label: "En dessous de ce prix, « à vérifier » (facultatif)", placeholder: "40" },
      { key: "without", label: "Sans ces mots (facultatif)", placeholder: "housse, pour pièces" },
    ],
    normalise(ref, settings) {
      const name = squash(ref);
      if (others && settings.list === true) return { ref: name, settings: { list: true } };
      if (name.length > 80 || !wordsOf(name).length) throw new InputError("ref", "must be a name of 1 to 80 characters");
      const w = wantedFrom(name, settings);
      return { ref: name, settings: { ...(w.most !== null && { most: String(w.most) }), ...(w.least && { least: String(w.least) }), ...(w.without.length && { without: w.without.join(", ") }) } };
    },
    async fetch({ ref, settings }) {
      const wanted: Wanted[] = settings.list === true ? ((await others?.()) ?? []).filter((p) => p.currency === "EUR") : [wantedFrom(ref, settings)];
      if (!wanted.length) return { name: ref, entries: [], cursor: null };
      const mails = (await inbox.from(site.id)).map((mail) => ({ mail, listings: listingsOf(mail.html) }));
      if (mails.length >= UNREAD_ALARM && mails.every((m) => !m.listings.length)) throw new SourceError(`aucune annonce reconnue dans les ${mails.length} derniers e-mails de ${site.host} : leur forme a peut-être changé`);
      const entries = (await Promise.all(wanted.flatMap((w) => mails.map((m) => entriesFor(site, m.mail, m.listings, w))))).flat();
      return { name: ref, entries: [...new Map(entries.map((e) => [e.externalId, e])).values()], cursor: null };
    },
  };
}
