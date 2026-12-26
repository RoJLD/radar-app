// The month told aloud: a text made to be heard, from what each theme's report holds (core/report.ts). A voice of the
// machine reads it (src/node/voice.ts), or the browser's (web/audio.js). Pure, and written by rules: no AI is needed.
import { DIGEST_TIME_ZONE, wallClock, type Period } from "./digest.ts";
import type { ReportContent, ReportEntry } from "./report.ts";

export interface MonthAudio {
  /** « 2026-12 ». */
  month: string;
  title: string;
  /** What is said, one paragraph for each breath. */
  paragraphs: string[];
  /** About how long it lasts. */
  minutes: number;
}

/** How much is said: change them here. A commute is about 5 to 10 minutes. */
const THEMES = 6;
const READS = 3;
const TOLD = 3;
const WORDS_A_MINUTE = 150;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

/** A title or an extract as a voice can say it: no address, no sign it would spell. */
export function sayable(s: string): string {
  return s
    .replace(/https?:\/\/\S+|\bwww\.\S+/g, "")
    .replace(/[«»"“”*_#|<>[\]{}~^\\]|\p{Extended_Pictographic}/gu, " ")
    .replace(/&/g, " et ")
    .replace(/\s[/–—-]\s/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

/** Ended as a sentence, so that the voice pauses. */
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

/** The whole sentences of an extract cut short; '' when it holds none. */
const whole = (s: string): string => (s.endsWith("…") ? (/^.*[.!?](?=\s|$)/s.exec(s.slice(0, -1))?.[0] ?? "") : s);

const cited = (title: string, by: string): string => sentence(by ? `${sayable(title).replace(/\.$/, "")}, dans ${sayable(by)}` : sayable(title));
const listed = (names: string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : (names[0] ?? ""));

/** Who published an entry, without an episode's length. */
const by = (e: ReportEntry): string => e.detail.replace(/ · (\d+ min|\d+ h \d\d)$/, "");

function theme(c: ReportContent): string[] {
  const out = [`${sentence(sayable(c.name))} ${sentence(count(c.found, "contenu retenu", "contenus retenus"))}`];
  if (c.summary) out.push(sentence(sayable(c.summary)));
  const f = c.favourite;
  if (f) {
    const extract = sayable(whole(f.summary));
    out.push(`${f.audioUrl ? "À écouter" : "À lire"} en premier : ${cited(f.title, by(f))}${extract ? ` ${sentence(extract)}` : ""}`);
  }
  for (const t of (c.told ?? []).slice(0, TOLD)) {
    const doubt = [...(t.disputed ? ["Un titre évoque un démenti ou un désaccord."] : []), ...(t.figures?.length ? [`Attention, les chiffres diffèrent : ${sentence(sayable(t.figures.join(" ; ").replace(/ \(([^)]*)\)/g, (_, who: string) => ` selon ${listed(who.split(", "))}`)))}`] : [])];
    out.push([`${count(t.publishers.length, "média raconte", "médias racontent")} ceci : ${sentence(sayable(t.title))}`, ...doubt].join(" "));
  }
  const up = [...(c.emerging ?? []), ...c.rising].map((r) => sayable(r.word)).slice(0, 3);
  if (up.length) out.push(`Ce qui monte : ${listed(up)}.`);
  for (const d of (c.debates ?? []).slice(0, 2)) out.push(`Des avis opposés sur ${sayable(d.subject)}. D’un côté : ${cited(d.for.title, d.for.detail)} De l’autre : ${cited(d.against.title, d.against.detail)}`);
  const more = [...c.podcasts.slice(0, 1), ...c.articles].slice(0, READS);
  if (more.length) out.push(`Et aussi : ${more.map((e) => cited(e.title, by(e))).join(" ")}`);
  if (c.trial) out.push(c.trial.idea ? `À essayer avec ton équipe : ${sentence(sayable(c.trial.idea))}` : `Une chose à essayer avec ton équipe, dans l’article : ${sentence(sayable(c.trial.title))}`);
  return out;
}

/** The month as it is told; null when no theme brought anything. */
export function monthAudio(period: Period, contents: readonly ReportContent[], { running = false }: { running?: boolean } = {}): MonthAudio | null {
  if (!contents.length) return null;
  const w = wallClock(new Date(period.start), DIGEST_TIME_ZONE);
  const name = new Date(period.start).toLocaleDateString("fr-FR", { timeZone: DIGEST_TIME_ZONE, month: "long", year: "numeric" });
  const themes = [...contents].sort((a, b) => b.found - a.found);
  const total = themes.reduce((n, c) => n + c.found, 0);
  const rest = themes.slice(THEMES);
  const paragraphs = [
    `Ta veille, ${name}${running ? ", jusqu’à aujourd’hui" : ""}. ${sentence(`${count(total, "contenu retenu", "contenus retenus")}, dans ${count(themes.length, "thème")}`)}`,
    ...themes.slice(0, THEMES).flatMap(theme),
    ...(rest.length ? [`Il y a aussi du nouveau dans ${listed(rest.map((c) => sayable(c.name)))}.`] : []),
    `C’est tout pour ${name}. Les liens t’attendent dans Radar.`,
  ];
  const words = paragraphs.join(" ").split(/\s+/).length;
  return { month: `${w.y}-${String(w.m).padStart(2, "0")}`, title: name, paragraphs, minutes: Math.max(1, Math.round(words / WORDS_A_MINUTE)) };
}
