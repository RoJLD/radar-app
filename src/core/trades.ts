// The recipes ready by trade: themes for people Radar's author does not know, so their sources are public feeds their
// publishers give for this use, most of them of the French administration (found on service-public.gouv.fr/P10008,
// vie-publique.fr/flux-rss, economie.gouv.fr and education.gouv.fr's lists), never Google News, kept for a personal
// use. Offered on the first start and in the Suivis tab; once added, a follow like any other.
import type { Pack } from "./packs.ts";

const FEEDS = {
  servicePro: "https://www.service-public.gouv.fr/abonnements/rss/actu-actu-pro.rss",
  viePublique: "https://www.vie-publique.fr/actualites-feeds.xml",
  laws: "https://www.vie-publique.fr/lois-feeds.xml",
  reports: "https://www.vie-publique.fr/rapports-feeds.xml",
  government: "https://www.info.gouv.fr/rss/actualites.xml",
  economy: "https://www.economie.gouv.fr/rss/toutesactualites",
  canope: "https://reseau-canope.fr/?type=100",
  cultureRh: "https://culture-rh.com/feed/",
};
const REPORT = { every: "monthly", email: false, notify: false, summary: false } as const;
const ADS = ["webinaire sponsorisé", "code promo", "livre blanc"];

export const TRADES: Pack[] = [
  {
    id: "metier-manager",
    name: "Mon métier : manager",
    description: "Équipes, travail, conditions de travail : la loi, les rapports publics et la pratique.",
    feeds: [FEEDS.cultureRh, FEEDS.servicePro, FEEDS.viePublique, FEEDS.reports],
    report: REPORT,
    relevance: { topics: ["manag", "encadre", "équipe", "télétravail", "conditions de travail", "qualité de vie", "qvct", "motivation", "feedback", "entretien", "réunion", "leadership", "santé au travail", "risques psychosociaux", "temps de travail", "salari", "compétence", "intelligence artificielle"], context: [], excluded: ADS, minimum: 3 },
  },
  {
    id: "metier-rh",
    name: "Mon métier : ressources humaines",
    description: "Droit du travail, recrutement, formation, paie : ce qui change et quand.",
    feeds: [FEEDS.cultureRh, FEEDS.servicePro, FEEDS.laws, FEEDS.viePublique],
    report: REPORT,
    relevance: { topics: ["salari", "employeur", "recrut", "embauch", "contrat de travail", "licenci", "rupture conventionnelle", "congé", "arrêt maladie", "formation", "apprenti", "alternance", "paie", "smic", "salaire", "rémunération", "retraite", "handicap", "égalité professionnelle", "dialogue social", "cse", "code du travail", "chômage", "titres-restaurant", "rh"], context: [], excluded: ADS, minimum: 3 },
  },
  {
    id: "metier-enseignant",
    name: "Mon métier : enseignant",
    description: "École, élèves, programmes et ressources pour la classe.",
    feeds: [FEEDS.canope, FEEDS.government, FEEDS.viePublique, FEEDS.reports],
    report: REPORT,
    relevance: { topics: ["enseign", "professeur", "école", "élève", "collège", "lycée", "pédagog", "classe", "programme scolaire", "éducation", "scolaire", "baccalauréat", "brevet", "parcoursup", "harcèlement", "inclusion", "numérique éducatif", "lecture", "orientation"], context: [], excluded: ADS, minimum: 3 },
  },
  {
    id: "metier-artisan",
    name: "Mon métier : artisan ou petite entreprise",
    description: "Obligations, aides, impôts et facturation des petites entreprises.",
    feeds: [FEEDS.servicePro, FEEDS.economy, FEEDS.laws],
    report: REPORT,
    relevance: { topics: ["artisan", "entrepris", "micro-entrepr", "auto-entrepr", "tpe", "tva", "cotisation", "urssaf", "factur", "aide", "subvention", "apprenti", "chantier", "rénovation", "bâtiment", "impôt", "déclaration", "fonds de commerce", "marché public", "trésorerie", "obligation", "cfe"], context: [], excluded: ADS, minimum: 3 },
  },
];
