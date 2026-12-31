// @hub/web-kit/prospects: companies to offer something to, found in France's public company directory
// (recherche-entreprises.api.gouv.fr, no key). It finds, sorts and says why; it contacts nobody.
//
//   const got = await findCompanies({
//     areas: [{ name: "Lyon", departments: ["69"], lat: 45.758, lon: 4.835, radiusKm: 15 }],
//     profiles: [{ id: "repair", naf: ["33.12Z"], points: 50, reason: "elle répare des machines" }],
//   }, { refused: store.refusals() });       // SIRENs that said no to the app: they never come back
//   got.companies[0]                         // { siren, name, city, points, reasons, drawbacks, consent, ... }
//
// The trade is in the app's settings, never here. A company that objects to canvassing in the official register is left
// out, and so is a sole trader, who is a person. No director's name is kept. Plain JavaScript, no import: an app
// without the kit's TypeScript may copy this one file.

export const DIRECTORY = "https://recherche-entreprises.api.gouv.fr/search";
/** The directory takes 7 requests a second: 5, to share it. */
export const PAUSE_MS = 200;
const PER_PAGE = 25;
/** The directory answers no further than 10,000 companies for one question. */
const LAST_PAGE = 10_000 / PER_PAGE;

/** INSEE's sizes of a workplace, by code, as an app shows them. */
export const SIZES = /** @type {Record<string, string>} */ ({
  NN: "taille inconnue", "00": "aucun salarié", "01": "1 ou 2 salariés", "02": "3 à 5 salariés", "03": "6 à 9 salariés",
  11: "10 à 19 salariés", 12: "20 à 49 salariés", 21: "50 à 99 salariés", 22: "100 à 199 salariés", 31: "200 à 249 salariés",
  32: "250 à 499 salariés", 41: "500 à 999 salariés", 42: "1 000 à 1 999 salariés", 51: "2 000 à 4 999 salariés",
  52: "5 000 à 9 999 salariés", 53: "10 000 salariés et plus",
});

/**
 * Where to look: whole departments, or a circle in them when `lat`, `lon` and `radiusKm` are given.
 * @typedef {{ name: string, departments: string[], lat?: number, lon?: number, radiusKm?: number }} Area
 */
/**
 * Whom to look for. `naf`: activity codes of the workplace; `sizes`: INSEE codes (all when absent). A code is broad:
 * `not` leaves out by the name, `hint` adds points by the name (patterns, whatever the case and the accents).
 * @typedef {{ id: string, naf: string[], points?: number, reason?: string, sizes?: string[], not?: string, hint?: { words: string, reason: string, points?: number } }} Profile
 */
/** @typedef {{ areas: Area[], profiles: Profile[], max?: number }} Search `max`: how many are kept by area and profile */
/**
 * `consent`: true, it does not object to canvassing; null, the register does not say (an association, a public body): show it.
 * `ledByCompany`: another company directs it.
 * @typedef {{ siren: string, name: string, sign: string, address: string, postcode: string, city: string, area: string, profile: string,
 *   distanceKm: number | null, size: string, category: string | null, ledByCompany: boolean, headElsewhere: boolean, consent: true | null }} Company
 */
/** @typedef {{ points: number, reasons: string[], drawbacks: string[] }} Rank */
/** @typedef {(company: Company, profile: Profile, area: Area) => Rank} Ranking */
/** @typedef {Record<string, any>} DirectoryRecord a company as the directory writes it */
/** @typedef {{ results: DirectoryRecord[], total_pages: number }} DirectoryPage */
/** @typedef {{ page(question: Record<string, string>, n?: number): Promise<DirectoryPage>, all(question: Record<string, string>): AsyncGenerator<DirectoryRecord, void, void> }} Directory */

/** The directory did not answer, or refused the question. */
export class DirectoryError extends Error {
  /** @param {string} message @param {number | null} status */
  constructor(message, status) { super(message); this.name = "DirectoryError"; this.status = status; }
}

/**
 * The directory, asked no faster than it allows, however many ask at once. A refusal for speed, a 5xx or a cut network is
 * tried again, later each time, and everyone waits; another refusal is final.
 * @param {{ fetch?: typeof fetch, pauseMs?: number, tries?: number, timeoutMs?: number, wait?: (ms: number) => Promise<unknown> }} [o]
 * @returns {Directory}
 */
export function createDirectory({ fetch: ask = fetch, pauseMs = PAUSE_MS, tries = 5, timeoutMs = 20_000, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  let next = 0;
  const turn = async () => {
    const now = Date.now(), at = Math.max(now, next);
    next = at + pauseMs;
    if (at > now) await wait(at - now);
  };
  /** @type {Directory["page"]} */
  const page = async (question, n = 1) => {
    const url = `${DIRECTORY}?${new URLSearchParams({ ...question, per_page: String(PER_PAGE), page: String(n) })}`;
    for (let i = 1; ; i++) {
      await turn();
      let why = "", status = null, after = 0;
      try {
        const r = await ask(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (r.ok) return /** @type {DirectoryPage} */ (await r.json());
        status = r.status; why = String(status); after = Number(r.headers.get("retry-after")) || 0;
      } catch (e) { why = e instanceof Error ? e.message : String(e); }
      if (i >= tries || (status !== null && status < 500 && status !== 429)) throw new DirectoryError(`the company directory does not answer: ${why}`, status);
      next = Math.max(next, Date.now() + 1000 * Math.min(60, after || 2 ** i));
    }
  };
  /** @type {Directory["all"]} */
  async function* all(question) {
    for (let n = 1, pages = 1; n <= Math.min(LAST_PAGE, pages); n++) {
      const got = await page(question, n);
      pages = got.total_pages;
      yield* got.results;
    }
  }
  return { page, all };
}

/**
 * As the crow flies, in km.
 * @param {{ lat: number, lon: number }} a @param {{ lat: number, lon: number }} b
 */
export function distanceKm(a, b) {
  const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

/**
 * What the register says of canvassing (article R. 123-320 of the French code de commerce): true, it objects; false, it
 * does not; null, it does not say.
 * @param {DirectoryRecord} record
 * @returns {boolean | null}
 */
export function objects(record) {
  if (record.statut_diffusion && record.statut_diffusion !== "O") return true;
  return typeof record.opposition_diffusion_commerciale === "boolean" ? record.opposition_diffusion_commerciale : null;
}

const plain = (/** @type {string} */ s) => s.normalize("NFD").replace(/\p{M}/gu, "");
const says = (/** @type {string} */ words, /** @type {string} */ name) => new RegExp(plain(words), "i").test(plain(name));
const nameOf = (/** @type {Company} */ c) => `${c.name} ${c.sign}`;

/**
 * The ranking an app has when it brings none: its trade, its name, its distance, its size. Each rule gives points and
 * the reason to show.
 * @type {Ranking}
 */
export function rankCompany(c, profile, area) {
  const { hint } = profile, far = c.distanceKm;
  const small = ["02", "03", "11", "12"].includes(c.size), other = ["01", "21"].includes(c.size);
  /** @type {[number, string][]} */
  const reasons = [];
  /** @type {[number, string][]} */
  const drawbacks = [];
  if (profile.reason) reasons.push([profile.points ?? 0, profile.reason]);
  if (hint && says(hint.words, nameOf(c))) reasons.push([hint.points ?? 15, hint.reason]);
  if (far !== null && far <= (area.radiusKm ?? 0) / 3) reasons.push([15, `à ${far < 1 ? "moins de 1" : Math.round(far)} km du centre de ${area.name}`]);
  if (small || other) reasons.push([small ? 20 : 10, SIZES[c.size] ?? ""]);
  if (c.headElsewhere) drawbacks.push([-10, "son siège est ailleurs"]);
  return { points: [...reasons, ...drawbacks].reduce((n, r) => n + r[0], 0), reasons: reasons.map((r) => r[1]), drawbacks: drawbacks.map((r) => r[1]) };
}

/**
 * The company's open workplace of this trade nearest to the area's centre, or null.
 * @param {DirectoryRecord} record @param {Profile} profile @param {Area} area
 * @returns {{ place: DirectoryRecord, far: number | null } | null}
 */
function placeIn(record, profile, area) {
  const { lat, lon, radiusKm } = area, round = lat !== undefined && lon !== undefined && radiusKm !== undefined;
  /** @type {{ place: DirectoryRecord, far: number | null }[]} */
  const found = [];
  for (const place of record.matching_etablissements ?? []) {
    if (place.etat_administratif !== "A" || (place.statut_diffusion_etablissement ?? "O") !== "O" || !profile.naf.includes(place.activite_principale)) continue;
    if (!round) { found.push({ place, far: null }); continue; }
    if (!Number(place.latitude) || !Number(place.longitude)) continue;
    const far = distanceKm({ lat, lon }, { lat: Number(place.latitude), lon: Number(place.longitude) });
    if (far <= radiusKm) found.push({ place, far });
  }
  return found.sort((a, b) => (a.far ?? 0) - (b.far ?? 0))[0] ?? null;
}

/**
 * Looks for the companies of each profile in each area, the best first. `refused`: SIRENs that said no to the app.
 * `left`: who was left out, the objections by SIREN so that an app may keep them. `cut`: the questions with more answers than the directory gives, to ask by smaller areas.
 * @param {Search} search
 * @param {{ refused?: Iterable<string>, directory?: Pick<Directory, "page">, rank?: Ranking }} [o]
 * @returns {Promise<{ companies: (Company & Rank)[], found: number, left: { objecting: string[], soleTraders: number, offTopic: number }, cut: { area: string, profile: string }[] }>}
 */
export async function findCompanies({ areas, profiles, max = 40 }, { refused = [], directory = createDirectory(), rank = rankCompany } = {}) {
  /** @type {(Company & Rank)[]} */
  const found = [];
  /** @type {{ area: string, profile: string }[]} */
  const cut = [];
  const objecting = new Set(), sole = new Set(), off = new Set(), no = new Set(refused);

  const take = (/** @type {DirectoryRecord} */ record, /** @type {Profile} */ profile, /** @type {Area} */ area) => {
    if (record.etat_administratif !== "A") return;
    const against = objects(record);
    if (against) { objecting.add(record.siren); return; }
    if (record.nature_juridique === "1000" || record.complements?.est_entrepreneur_individuel) { sole.add(record.siren); return; }
    const at = placeIn(record, profile, area);
    if (!at) return;
    const { place, far } = at, head = record.siege?.departement;
    /** @type {Company} */
    const company = {
      siren: record.siren, name: record.nom_raison_sociale || record.nom_complet || "", sign: place.nom_commercial ?? "",
      address: place.adresse ?? "", postcode: place.code_postal ?? "", city: place.libelle_commune ?? "", area: area.name, profile: profile.id,
      distanceKm: far === null ? null : Math.round(far * 10) / 10, size: place.tranche_effectif_salarie ?? "NN", category: record.categorie_entreprise ?? null,
      // An auditor is often a company too, and directs nothing.
      ledByCompany: (record.dirigeants ?? []).some((/** @type {DirectoryRecord} */ d) => d.type_dirigeant === "personne morale" && !/commissaire/i.test(d.qualite ?? "")),
      headElsewhere: !!head && !area.departments.includes(head), consent: against === false ? true : null,
    };
    if (profile.not && says(profile.not, nameOf(company))) { off.add(company.siren); return; }
    found.push({ ...company, ...rank(company, profile, area) });
  };
  const read = async (/** @type {Area} */ area, /** @type {Profile} */ profile, /** @type {number} */ n) => {
    /** @type {Record<string, string>} */
    const question = { activite_principale: profile.naf.join(","), departement: area.departments.join(","), etat_administratif: "A", est_entrepreneur_individuel: "false", limite_matching_etablissements: "100" };
    if (profile.sizes) question.tranche_effectif_salarie = profile.sizes.join(",");
    const got = await directory.page(question, n);
    for (const record of got.results) take(record, profile, area);
    return got.total_pages;
  };

  /** @type {[Area, Profile, number][]} */
  const queue = [];
  for (const area of areas) for (const profile of profiles) {
    const pages = await read(area, profile, 1);
    // The directory counts at most 10,000 answers: at the last page, there may be more.
    if (pages >= LAST_PAGE) cut.push({ area: area.name, profile: profile.id });
    for (let n = 2; n <= Math.min(LAST_PAGE, pages); n++) queue.push([area, profile, n]);
  }
  const worker = async () => {
    try { for (let job; (job = queue.shift()); ) await read(...job); } catch (e) { queue.length = 0; throw e; }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  /** @type {Map<string, Company & Rank>} */
  const kept = new Map();
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const c of found.sort((a, b) => b.points - a.points || (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.siren.localeCompare(b.siren))) {
    const key = JSON.stringify([c.area, c.profile]), n = count.get(key) ?? 0;
    if (no.has(c.siren) || kept.has(c.siren) || n >= max) continue;
    kept.set(c.siren, c);
    count.set(key, n + 1);
  }
  return { companies: [...kept.values()], found: new Set(found.map((c) => c.siren)).size, left: { objecting: [...objecting], soleTraders: sole.size, offTopic: off.size }, cut };
}
