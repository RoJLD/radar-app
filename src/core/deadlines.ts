// The dates not to miss written on a watched page (sources/page.ts): « dépôt avant le 30 juin 2027 », « clôture le
// 15/05/2027 », « du 1er mars au 30 avril ». Read by rules, in French, never guessed further: a line counts only when
// it speaks of a limit, and a date without its year is taken for the coming months only. Each is shown with its line.
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const LIMIT = /date limite|limite de|avant le|avant fin|jusqu'au|au plus tard|cloture|echeance|depot|depose|candidature|inscription|postuler/;
/** What stands just before the date that matters, when a line holds several. */
const MARKER = /(?:date limite|avant le|jusqu'au|au plus tard|cloture|echeance|\bau)[^\d]{0,40}$/;
const DATES = new RegExp(`(?<![\\d/])(\\d{4})-(\\d{2})-(\\d{2})(?!\\d)|(?<![\\d/])(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})(?!\\d)|(?<![\\d/])(\\d{1,2})(?:er)?\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?(?![\\p{L}\\d])`, "gu");
/** A date without its year is the next one, when it is at most this many months away. */
const MONTHS_AHEAD = 6;

export interface Deadline {
  /** YYYY-MM-DD. */
  date: string;
  /** The line that says it. */
  line: string;
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

function valid(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${two(m)}-${two(d)}` : null;
}

/** The date of a day and a month alone: this year's or the next one's, whichever comes within MONTHS_AHEAD. */
function coming(m: number, d: number, now: Date): string | null {
  const last = dayOf(new Date(now.getFullYear(), now.getMonth() + MONTHS_AHEAD, now.getDate()));
  for (const y of [now.getFullYear(), now.getFullYear() + 1]) {
    const date = valid(y, m, d);
    if (date && date >= dayOf(now) && date <= last) return date;
  }
  return null;
}

/** The date a line sets as a limit: the one after « avant le », « jusqu'au », « au »…, else the last it holds. */
function limitIn(text: string, now: Date): string | null {
  const found = [...text.matchAll(DATES)].map((m) => ({
    after: MARKER.test(text.slice(0, m.index)),
    date: m[1]
      ? valid(Number(m[1]), Number(m[2]), Number(m[3]))
      : m[4]
        ? valid(Number(m[6]), Number(m[5]), Number(m[4]))
        : m[9]
          ? valid(Number(m[9]), MONTHS.indexOf(m[8]!) + 1, Number(m[7]))
          : coming(MONTHS.indexOf(m[8]!) + 1, Number(m[7]), now),
  }));
  return (found.find((f) => f.after) ?? found.at(-1))?.date ?? null;
}

/** The limits still to come in a page's lines, soonest first; a line that is only a date is read with the one above. */
export function deadlinesIn(lines: string[], now: Date): Deadline[] {
  const today = dayOf(now);
  const out = new Map<string, Deadline>();
  lines.forEach((own, i) => {
    let line = own;
    if (!LIMIT.test(plain(own))) {
      const above = lines[i - 1];
      const onlyDate = !/\p{L}/u.test(plain(own).replace(DATES, "").replace(/\b(le|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|a|h)\b/g, ""));
      if (!onlyDate || !above || !LIMIT.test(plain(above)) || limitIn(plain(above), now)) return;
      line = `${above} ${own}`;
    }
    const date = limitIn(plain(line), now);
    if (date && date >= today) out.set(`${date} ${line}`, { date, line });
  });
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}
