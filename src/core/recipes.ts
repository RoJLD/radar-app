// The guided recipes (POST /api/recipes): from a name, what to follow and how to sort it. « entreprise » follows a
// company's news (job offers are left to the app that applies to them); « droits » follows a subject's laws, grants,
// calls for projects and trainings; « question » follows what is published on one, for its reports to answer; « outils » the
// versions and the flaws of what an app is built with; « prix », « bien » and « abonnement » what touches one's money; « agenda » the events of
// public calendars; « savoir » the studies and the books on a subject; « annonces », « erreurs »
// and « produits » what leboncoin, Dealabs and idealo send by e-mail. The news come from Google News' feed for the search; the pages given are watched
// for their changes (sources/page.ts), in a follow of their own, since every change there counts whatever its words.
import { ALERT_SITES, type AlertSite } from "./inbox.ts";
import { InputError } from "./model.ts";
import { packagesIn } from "../sources/package.ts";
import { found, plain, type Relevance } from "./relevance.ts";
import type { ReportSettings } from "./report.ts";

export const RECIPES = ["entreprise", "droits", "question", "outils", "prix", "bien", "abonnement", "agenda", "savoir", "annonces", "erreurs", "produits"] as const;
export type RecipeId = (typeof RECIPES)[number];
export const MAX_PAGES = 5;
const MAX_NAME = 80;
const MAX_QUESTION = 200;
const MAX_WORDS = 8;

export interface PlannedFollow {
  name: string;
  relevance: Relevance | null;
  report: ReportSettings | null;
  sources: { source: "rss" | "page" | "package" | "price" | "renewal" | "events" | "hal" | "arxiv" | "bnf" | AlertSite; ref: string; settings?: Record<string, unknown> }[];
}

type Named = Exclude<RecipeId, "question" | "outils" | "prix" | "bien" | "abonnement" | "agenda" | "savoir" | "annonces" | "erreurs" | "produits">;
const TOPICS: Record<Named, string[]> = {
  entreprise: [
    "recrut", "embauch", "emploi", "nomm", "nomination", "dirige", "directeur", "directrice", "direction", "pdg", "stratégi", "résultat", "croissance", "chiffre d'affaires",
    "acquisition", "acquiert", "rachat", "rachèt", "fusion", "cession", "investi", "levée de fonds", "partenariat", "ouvr", "ferm", "implant", "suppression", "licenci", "restructur",
    "plan social", "grève", "salari", "syndic", "accord", "télétravail", "management", "manager", "formation", "transformation", "innov", "rse",
  ],
  droits: [
    "aide", "subvention", "prime", "allocation", "crédit d'impôt", "loi", "décret", "arrêté", "réforme", "obligat", "droit", "démarche", "changement", "ce qui change", "entrée en vigueur",
    "appel à projet", "appels à projet", "appel à candidature", "candidature", "concours", "date limite", "échéance", "inscription", "formation", "certification", "financement", "financé", "cpf",
  ],
};
const QUERY: Record<Named, string> = {
  entreprise: "",
  droits: ' (aide OR loi OR décret OR formation OR "appel à projets" OR "date limite")',
};
const EXCLUDED: Record<Named, string[]> = { entreprise: ["bon plan", "promo", "code promo", "soldes", "black friday"], droits: ["promo"] };

/** Google News' feed of a search, in French, the last month's. */
export function newsSearch(query: string): string {
  const u = new URL("https://news.google.com/rss/search");
  u.search = new URLSearchParams({ q: `${query} when:30d`, hl: "fr", gl: "FR", ceid: "FR:fr" }).toString();
  return u.toString();
}

const text = (v: unknown, field: string, optional = false, max = MAX_NAME): string => {
  if (optional && (v === undefined || v === null || v === "")) return "";
  const s = typeof v === "string" ? v.replace(/["\s]+/g, " ").trim() : "";
  if (!s || s.length > max) throw new InputError(field, `${field} must be a text of 1 to ${max} characters`);
  return s;
};

const words = (v: unknown, field: string): string[] => {
  const list = [...new Set(text(v, field, false, MAX_QUESTION).split(",").map((w) => w.trim()).filter(Boolean))];
  if (!list.length || list.length > MAX_WORDS) throw new InputError(field, `${field} must hold 1 to ${MAX_WORDS} words or phrases, separated by commas`);
  return list;
};

/**
 * A question followed over time, {name: the question, about, on}: an article is kept when its title speaks of both
 * (« IA, intelligence artificielle » and « manager, encadrement »). Its monthly report answers it, from the one before.
 */
function planQuestion(b: Record<string, unknown>): PlannedFollow[] {
  const name = text(b.name, "name", false, MAX_QUESTION).replace(/\s*\?*$/, " ?");
  const [about, on] = [words(b.about, "about"), words(b.on, "on")];
  const any = (list: string[]) => `(${list.map((w) => `"${w}"`).join(" OR ")})`;
  return [
    {
      name,
      relevance: { topics: about, context: on, excluded: [], minimum: 5 },
      report: { every: "monthly", email: false, notify: false, summary: true },
      sources: [{ source: "rss", ref: newsSearch(`${any(about)} ${any(on)}`) }],
    },
  ];
}

const MAX_LIST = 50_000;

/** The tools of an app, {name, list}: the new versions and the flaws of each (sources/package.ts). */
function planTools(b: Record<string, unknown>): PlannedFollow[] {
  if (typeof b.list !== "string" || !b.list.trim() || b.list.length > MAX_LIST) throw new InputError("list", `list must be a text of 1 to ${MAX_LIST} characters`);
  return [{ name: text(b.name, "name"), relevance: null, report: null, sources: packagesIn(b.list).map((p) => ({ source: "package" as const, ...p })) }];
}

export const RENEWALS = "Mes abonnements";

/** What touches the user's money: a product's price at one shop or more, a property's pages, a subscription. */
function planMoney(recipe: "prix" | "bien" | "abonnement", b: Record<string, unknown>): PlannedFollow[] {
  const name = text(b.name, "name");
  if (recipe === "abonnement") {
    const { date, every, notice, price } = b;
    return [{ name: RENEWALS, relevance: null, report: null, sources: [{ source: "renewal", ref: name, settings: { date, every, notice, price } }] }];
  }
  const refs = pagesOf(b);
  if (!refs.length) throw new InputError("pages", "give at least one address");
  const sources = refs.map((ref) => (recipe === "prix" ? { source: "price" as const, ref, settings: { target: b.target } } : { source: "page" as const, ref }));
  return [{ name, relevance: null, report: null, sources }];
}

/** What leboncoin, Dealabs and idealo send by e-mail (sources/mail-alerts.ts): a product under a price, or the price errors reported. */
function planAlerts(recipe: "annonces" | "erreurs" | "produits", b: Record<string, unknown>): PlannedFollow[] {
  const plan = (name: string, sources: PlannedFollow["sources"]) => [{ name, relevance: null, report: null, sources }];
  if (recipe === "erreurs") return plan("Erreurs de prix signalées", [{ source: "dealabs", ref: "erreur de prix" }]);
  if (recipe === "produits") return plan("Mes produits d’Erreurs de prix", ALERT_SITES.map((source) => ({ source, ref: "Mes produits d’Erreurs de prix", settings: { list: true } })));
  const name = text(b.name, "name");
  if (!b.target) throw new InputError("target", "give your maximum price");
  return plan(name, ALERT_SITES.map((source) => ({ source, ref: name, settings: { most: b.target, without: b.without } })));
}

/** What happens near the user, or in their field: public calendars, narrowed by words. */
function planAgenda(b: Record<string, unknown>): PlannedFollow[] {
  const refs = pagesOf(b);
  if (!refs.length) throw new InputError("pages", "give at least one address");
  return [{ name: text(b.name, "name"), relevance: null, report: null, sources: refs.map((ref) => ({ source: "events" as const, ref, settings: { match: b.match } })) }];
}

/** What research and publishing bring on a subject, {name, about, on, english}: studies, books, and preprints when English words are given. */
function planKnowledge(b: Record<string, unknown>): PlannedFollow[] {
  const settings = { with: b.on };
  const english = typeof b.english === "string" ? b.english.trim() : "";
  const sources: PlannedFollow["sources"] = [{ source: "hal", ref: String(b.about ?? ""), settings }, { source: "bnf", ref: String(b.about ?? ""), settings }];
  if (english) sources.push({ source: "arxiv", ref: english });
  return [{ name: text(b.name, "name"), relevance: null, report: { every: "monthly", email: false, notify: false, summary: false }, sources }];
}

/** The addresses given, each once; checked by their adapter. */
function pagesOf(b: Record<string, unknown>): string[] {
  const pages = b.pages ?? [];
  if (!Array.isArray(pages) || pages.length > MAX_PAGES || !pages.every((p) => typeof p === "string")) throw new InputError("pages", `pages must be a list of at most ${MAX_PAGES} addresses`);
  return [...new Set((pages as string[]).map((p) => p.trim()).filter(Boolean))];
}

/** What a recipe follows, from {recipe, name, precision, pages}; the pages' addresses are checked by their adapter. */
export function planRecipe(b: Record<string, unknown>): PlannedFollow[] {
  const recipe = b.recipe as RecipeId;
  if (!RECIPES.includes(recipe)) throw new InputError("recipe", `recipe must be one of ${RECIPES.join(", ")}`);
  if (recipe === "question") return planQuestion(b);
  if (recipe === "outils") return planTools(b);
  if (recipe === "savoir") return planKnowledge(b);
  if (recipe === "agenda") return planAgenda(b);
  if (recipe === "prix" || recipe === "bien" || recipe === "abonnement") return planMoney(recipe, b);
  if (recipe === "annonces" || recipe === "erreurs" || recipe === "produits") return planAlerts(recipe, b);
  const name = text(b.name, "name");
  // A word that tells it from its namesakes (« Orange » and « télécom »), asked of the search.
  const precision = text(b.precision, "precision", true);
  const refs = pagesOf(b);
  // A keyword the name already holds (« formation ») would let everything in.
  const topics = TOPICS[recipe].filter((t) => !found(plain(name), [plain(t)]).length);
  const plan: PlannedFollow[] = [
    {
      name,
      relevance: { topics, context: [name], excluded: EXCLUDED[recipe], minimum: 5 },
      report: { every: "monthly", email: false, notify: false, summary: false },
      sources: [{ source: "rss", ref: newsSearch(`"${name}"${precision && ` ${precision}`}${QUERY[recipe]}`) }],
    },
  ];
  if (refs.length) plan.push({ name: `${name} · ses pages`, relevance: null, report: null, sources: refs.map((ref) => ({ source: "page" as const, ref })) });
  return plan;
}
