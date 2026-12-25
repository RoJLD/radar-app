// The guided recipes (POST /api/recipes): from a name, what to follow and how to sort it. « entreprise » follows a
// company's news (job offers are left to the app that applies to them); « droits » follows a subject's laws, grants,
// calls for projects and trainings. The news come from Google News' feed for the search; the pages given are watched
// for their changes (sources/page.ts), in a follow of their own, since every change there counts whatever its words.
import { InputError } from "./model.ts";
import { found, plain, type Relevance } from "./relevance.ts";
import type { ReportSettings } from "./report.ts";

export const RECIPES = ["entreprise", "droits"] as const;
export type RecipeId = (typeof RECIPES)[number];
export const MAX_PAGES = 5;
const MAX_NAME = 80;

export interface PlannedFollow {
  name: string;
  relevance: Relevance | null;
  report: ReportSettings | null;
  sources: { source: "rss" | "page"; ref: string }[];
}

const TOPICS: Record<RecipeId, string[]> = {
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
const QUERY: Record<RecipeId, string> = {
  entreprise: "",
  droits: ' (aide OR loi OR décret OR formation OR "appel à projets" OR "date limite")',
};
const EXCLUDED: Record<RecipeId, string[]> = { entreprise: ["bon plan", "promo", "code promo", "soldes", "black friday"], droits: ["promo"] };

/** Google News' feed of a search, in French, the last month's. */
export function newsSearch(query: string): string {
  const u = new URL("https://news.google.com/rss/search");
  u.search = new URLSearchParams({ q: `${query} when:30d`, hl: "fr", gl: "FR", ceid: "FR:fr" }).toString();
  return u.toString();
}

const text = (v: unknown, field: string, optional = false): string => {
  if (optional && (v === undefined || v === null || v === "")) return "";
  const s = typeof v === "string" ? v.replace(/["\s]+/g, " ").trim() : "";
  if (!s || s.length > MAX_NAME) throw new InputError(field, `${field} must be a text of 1 to ${MAX_NAME} characters`);
  return s;
};

/** What a recipe follows, from {recipe, name, precision, pages}; the pages' addresses are checked by their adapter. */
export function planRecipe(b: Record<string, unknown>): PlannedFollow[] {
  const recipe = b.recipe as RecipeId;
  if (!RECIPES.includes(recipe)) throw new InputError("recipe", `recipe must be one of ${RECIPES.join(", ")}`);
  const name = text(b.name, "name");
  // A word that tells it from its namesakes (« Orange » and « télécom »), asked of the search.
  const precision = text(b.precision, "precision", true);
  const pages = b.pages ?? [];
  if (!Array.isArray(pages) || pages.length > MAX_PAGES || !pages.every((p) => typeof p === "string")) throw new InputError("pages", `pages must be a list of at most ${MAX_PAGES} addresses`);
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
  const refs = [...new Set((pages as string[]).map((p) => p.trim()).filter(Boolean))];
  if (refs.length) plan.push({ name: `${name} · ses pages`, relevance: null, report: null, sources: refs.map((ref) => ({ source: "page" as const, ref })) });
  return plan;
}
