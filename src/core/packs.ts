// Ready-made themes: a name, its sort by relevance and its sources, added in one go (POST /api/packs/:id). Once added
// it is a follow like any other, whose keywords and sources the user changes.
import type { Relevance } from "./relevance.ts";
import type { ReportSettings } from "./report.ts";

export interface Pack {
  id: string;
  name: string;
  /** Shown by the page (French, the page's language). */
  description: string;
  relevance: Relevance;
  report: ReportSettings;
  /** Addresses of RSS or Atom feeds. */
  feeds: string[];
}

/** Google News' feed of a search, over the last 35 days; its notice allows personal feed readers. */
const news = (search: string): string =>
  `https://news.google.com/rss/search?${new URLSearchParams({ q: `${search} when:35d`, hl: "fr", gl: "FR", ceid: "FR:fr" })}`;

export const PACKS: readonly Pack[] = [
  {
    id: "management",
    name: "Veille managériale",
    description: "8 podcasts et 7 recherches d’actualité sur le management collaboratif, l’intelligence collective et les émotions au travail, triés par pertinence, avec un rapport chaque mois.",
    feeds: [
      "https://feeds.acast.com/public/shows/a36b5d2a-020f-478e-a88f-dd70bd93c620", // Émotions (au travail)
      "https://feed.ausha.co/odl7MrcRAD79", // Les intelligences collectives
      "https://feed.ausha.co/3qnjMUaMa3wm", // Entre-Nous
      "https://feed.ausha.co/GgdkNIA97dVp", // Potentiel 2 manager
      "https://feed.ausha.co/BDXK0HkgerxD", // Les Infaillibles
      "https://feed.ausha.co/bjlAEUQL6OwA", // Le Sas des leaders
      "https://feed.ausha.co/xq3GLHrnx1vr", // La graine inspirante
      "https://feeds.audiomeans.fr/feed/89d5bc78-4dbd-410c-af43-c4fe76bb0f0a.xml", // L'entreprise de demain
      news('"management collaboratif"'),
      news('"intelligence collective" management'),
      news('"intelligence émotionnelle" manager'),
      news('"sécurité psychologique" équipe'),
      news("site:hbrfrance.fr (management OR leadership OR équipe OR manager)"),
      news("site:revuegestion.ca (gestion OR équipe OR leadership)"),
      news("site:courriercadres.com management"),
    ],
    report: { every: "monthly", email: false, notify: true, summary: false },
    relevance: {
      topics: [
        "management collaborati", "management participati", "intelligence collective", "intelligence émotionnelle",
        "sécurité psychologique", "collectif", "coopérati", "collaborati", "émotion", "confiance", "conflit", "tension",
        "désaccord", "écoute", "feedback", "vulnérab", "empathi", "assertiv", "dialogue", "bienveillan", "soft skill",
        "communication non violente", "cohésion", "engagement", "ego",
      ],
      context: ["manag", "leader", "équipe", "dirigeant", "dirige", "collaborateur", "salarié", "au travail", "patron", "chef", "n+1"],
      excluded: [
        "sponsor", "publi-rédactionnel", "publireportage", "partenariat", "webinar", "webinaire", "replay", "teaser",
        "bande-annonce", "logiciel", "meilleurs outils", "comparatif", "code promo", "cpf", "recrute", "offre d'emploi",
        "directeur·trice", "atelier", "salon", "trophée", "cérémonie", "honoré", "lauréat", "élu", "élue", "classement",
        "wealth management", "football", "rugby", "ferrari", "pilotes", "ligue 1", "harcel", "condamné",
      ],
      minimum: 4,
    },
  },
];
