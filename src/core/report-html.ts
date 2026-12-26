// A report as a page of its own: what the app shows, prints to PDF, gives to download and sends by e-mail. No script
// and nothing loaded from elsewhere.
import { DIGEST_TIME_ZONE } from "./digest.ts";
import type { Report, ReportEntry, ReportView } from "./report.ts";

export const REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (iso: string, o: Intl.DateTimeFormatOptions): string => new Date(iso).toLocaleDateString("fr-FR", { timeZone: DIGEST_TIME_ZONE, ...o });
const day = (iso: string): string => fmt(iso, { day: "numeric", month: "long" });

/** « décembre 2026 », or « semaine du 7 décembre 2026 ». */
export function periodName(r: Pick<Report, "every" | "start">): string {
  return r.every === "monthly" ? fmt(r.start, { month: "long", year: "numeric" }) : `semaine du ${fmt(r.start, { day: "numeric", month: "long", year: "numeric" })}`;
}

export const reportTitle = (r: Report): string => `${r.content.name} : ${periodName(r)}`;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

function entry(e: ReportEntry): string {
  const title = e.url ? `<a href="${esc(e.url)}">${esc(e.title)}</a>` : esc(e.title);
  const listen = e.audioUrl && e.audioUrl !== e.url ? ` · <a href="${esc(e.audioUrl)}">Écouter</a>` : "";
  const line = [e.detail, day(e.date)].filter(Boolean).map(esc).join(" · ");
  return `<p class="t">${title}</p><p class="m">${line}${listen}</p>${e.summary ? `<p class="s">${esc(e.summary)}</p>` : ""}`;
}

const section = (title: string, entries: ReportEntry[]): string =>
  entries.length ? `<h2>${title}</h2><ul class="e">${entries.map((e) => `<li>${entry(e)}</li>`).join("")}</ul>` : "";

const STYLE = `
body{margin:0 auto;max-width:680px;padding:28px 24px 40px;background:#fff;color:#14161a;font:16px/1.5 Figtree,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
h1{font-size:28px;line-height:1.2;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px;break-after:avoid}
p{margin:0}a{color:#0a4fd6}ul{margin:0;padding-left:20px}ul.e{list-style:none;padding:0}ul.e li{padding:10px 0;border-top:1px solid #dfe3ea;break-inside:avoid}
.m{color:#5b6472;font-size:14px}.t{font-weight:600}.s{font-size:15px;margin-top:4px}
.fav{background:#f3f5f9;border-radius:12px;padding:16px 18px;break-inside:avoid}.fav .t{font-size:19px;line-height:1.3}
.ai{margin-top:18px;font-size:17px}
@media print{body{padding:0;max-width:none;font-size:11pt}}
`;

/** A channel's page: its shared reports, newest first, and its feeds. `base` is the channel's own path. */
export function channelHtml(name: string, reports: { report: Report; href: string }[], base: string): string {
  const list = reports.map(({ report: r, href }) => `<li><p class="t"><a href="${esc(href)}">${esc(periodName(r))}</a></p><p class="m">${plural(r.content.found, "contenu retenu", "contenus retenus")}</p>${r.content.favourite ? `<p class="s">Coup de cœur : ${esc(r.content.favourite.title)}</p>` : ""}</li>`).join("");
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(name)}</title>
<link rel="alternate" type="application/feed+json" title="${esc(name)}" href="${esc(base)}/feed.json"><link rel="alternate" type="application/rss+xml" title="${esc(name)}" href="${esc(base)}/feed.xml">
<style>${STYLE}</style></head><body>
<h1>${esc(name)}</h1>
<p class="m">Pour suivre cette chaîne dans un lecteur : <a href="${esc(base)}/feed.xml">RSS</a> ou <a href="${esc(base)}/feed.json">JSON Feed</a></p>
${list ? `<h2>Les rapports</h2><ul class="e">${list}</ul>` : "<h2>Rien pour l’instant</h2><p>Aucun rapport n’est partagé ici.</p>"}
</body></html>`;
}

export function reportHtml(r: Report): string {
  const c = r.content;
  const rising = c.rising.map((t) => `<li>« ${esc(t.word)} » : ${plural(t.count, "titre")}, contre ${t.before} la période précédente</li>`).join("");
  const emerging = (c.emerging ?? []).map((t) => `<li>« ${esc(t.word)} » : ${plural(t.count, "fait")} chez ${plural(t.publishers, "média")}</li>`).join("");
  const told = (c.told ?? []).map((t) => `<li>${t.url ? `<a href="${esc(t.url)}">${esc(t.title)}</a>` : esc(t.title)}<p class="m">${plural(t.publishers.length, "média")} : ${esc(t.publishers.join(", "))}${t.disputed ? " · un titre parle d’un démenti ou d’un désaccord" : ""}</p>${(t.figures ?? []).map((l) => `<p class="m">Les chiffres diffèrent : ${esc(l)}</p>`).join("")}</li>`).join("");
  const view = (v: ReportView) => `${v.url ? `<a href="${esc(v.url)}">${esc(v.title)}</a>` : esc(v.title)} <span class="m">${esc(v.detail)}</span>`;
  const debates = (c.debates ?? []).map((d) => `<li><b>${esc(d.subject)}</b><p>Plutôt pour : ${view(d.for)}</p><p>Plutôt contre : ${view(d.against)}</p></li>`).join("");
  const silent = c.silent.map((s) => `<li>${esc(s.name)} : ${esc(s.why)}</li>`).join("");
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(reportTitle(r))}</title><base target="_blank">
<style>${STYLE}</style></head><body>
<h1>${esc(reportTitle(r))}</h1>
<p class="m">${plural(c.found, "contenu retenu", "contenus retenus")}${r.final ? "" : ` · période en cours, au ${day(r.createdAt)}`}</p>
${c.summary ? `${c.question ? "<h2>La réponse, à ce jour</h2>" : ""}<p class="ai">${esc(c.summary)}</p><p class="m">${c.question ? "Réponse" : "Synthèse"} écrite par une IA à partir des titres et des extraits.</p>` : ""}
${c.question?.before ? `<h2>La réponse d’avant</h2><p class="s">${esc(c.question.before)}</p>` : ""}
${c.favourite ? `<h2>Le coup de cœur</h2><div class="fav">${entry(c.favourite)}</div>` : "<h2>Rien de nouveau</h2><p>Aucun contenu n’a passé le tri sur cette période.</p>"}
${told ? `<h2>Ce que plusieurs médias racontent</h2><ul>${told}</ul>` : ""}
${debates ? `<h2>Des avis opposés</h2><p class="m">Repérés aux mots des titres : lis les deux avant de conclure.</p><ul>${debates}</ul>` : ""}
${section("Podcasts", c.podcasts)}${section("Articles", c.articles)}
${c.trial ? `<h2>Une chose à essayer en équipe</h2>${c.trial.idea ? `<p class="t">${esc(c.trial.idea)}</p><p class="m">Proposé par une IA, d’après ` : "<p>Prends une idée de ce contenu, et essaie-la avec ton équipe : "}${c.trial.url ? `<a href="${esc(c.trial.url)}">${esc(c.trial.title)}</a>` : esc(c.trial.title)}</p>` : ""}
${rising ? `<h2>Les thèmes qui montent</h2><ul>${rising}</ul>` : ""}
${emerging ? `<h2>Des sujets nouveaux, hors de tes mots-clés</h2><ul>${emerging}</ul>` : ""}
${c.discovery ? `<h2>Une source à découvrir</h2><p class="t">${c.discovery.url ? `<a href="${esc(c.discovery.url)}">${esc(c.discovery.title)}</a>` : esc(c.discovery.title)}</p><p class="m">${esc(c.discovery.why)}</p>` : ""}
${silent ? `<h2>Les sources muettes</h2><ul>${silent}</ul>` : ""}
</body></html>`;
}

/** The report in a few lines of plain text: to paste in a chat (Teams), and the e-mail's text. */
export function reportText(r: Report): string {
  const c = r.content;
  if (!c.favourite) return `${reportTitle(r)}\n\nRien de nouveau sur cette période.`;
  const line = (e: ReportEntry) => [e.title, e.detail && ` (${e.detail})`, e.url && `\n${e.url}`].filter(Boolean).join("");
  const more = (title: string, list: ReportEntry[]) => (list.length ? [`${title}\n${list.slice(0, 3).map((e) => `- ${line(e)}`).join("\n")}`] : []);
  return [
    reportTitle(r),
    ...(c.summary ? [c.summary] : []),
    `Coup de cœur : ${line(c.favourite)}`,
    ...(c.told?.length ? [`Ce que plusieurs médias racontent\n${c.told.slice(0, 3).map((t) => `- ${t.title} (${t.publishers.length} médias${t.disputed || t.figures ? ", à vérifier" : ""})`).join("\n")}`] : []),
    ...(c.debates?.length ? [`Avis opposés\n${c.debates.map((d) => `- ${d.subject} : « ${d.for.title} » (${d.for.detail}), mais « ${d.against.title} » (${d.against.detail})`).join("\n")}`] : []),
    ...more("À écouter", c.podcasts),
    ...more("À lire", c.articles),
    ...(c.trial ? [`À essayer en équipe : ${c.trial.idea ?? `une idée de « ${c.trial.title} »`}`] : []),
    ...(c.rising.length ? [`Thèmes qui montent : ${c.rising.map((t) => t.word).join(", ")}`] : []),
    ...(c.emerging?.length ? [`Sujets nouveaux : ${c.emerging.map((t) => t.word).join(", ")}`] : []),
  ].join("\n\n");
}
