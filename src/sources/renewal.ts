// A subscription and its renewal date, both typed by the user: Radar says when to decide, before the notice runs out.
// It reads nothing outside. The last day to cancel is among the dates not to miss, and an item two weeks before for a
// subscription of three months or more (a monthly one would say it each month).
import { InputError } from "../core/model.ts";
import { sha256, type Adapter } from "../core/sources.ts";

const DAY = 86_400_000;
const TELL_DAYS = 14;
const LEAST_MONTHS = 3;

const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/** « 2027-03-01 » from that or from « 1/3/2027 »; throws on what is no date. */
export function dayFrom(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const iso = fr ? `${fr[3]}-${fr[2]!.padStart(2, "0")}-${fr[1]!.padStart(2, "0")}` : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(utc(iso)) || isoOf(utc(iso)) !== iso) throw new InputError("settings.date", "must be a date, such as 01/03/2027");
  return iso;
}

const whole = (v: unknown, field: string, fallback: number, max: number, min: number): number => {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new InputError(`settings.${field}`, `must be a whole number from ${min} to ${max}`);
  return n;
};

/** A date some months later; the 31st becomes the month's last day. */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return isoOf(Date.UTC(y, m - 1 + months, Math.min(d, last)));
}

/** The next renewal whose last day to cancel is not past, and that day. */
export function nextRenewal(date: string, every: number, notice: number, today: string): { renewal: string; last: string } {
  for (let i = 0; ; i++) {
    const renewal = addMonths(date, i * every);
    const last = isoOf(utc(renewal) - (notice + 1) * DAY);
    if (last >= today) return { renewal, last };
  }
}

const longDay = (iso: string) => new Date(utc(iso)).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/^1 /, "1er ");

export const renewal: Adapter = {
  id: "renewal",
  label: "Abonnement (rappel avant le renouvellement)",
  hint: "Son nom, comme tu l'appelles",
  families: ["theme"],
  fields: [
    { key: "date", label: "Son prochain renouvellement", placeholder: "01/03/2027", required: true },
    { key: "every", label: "Il se renouvelle tous les combien de mois ? (12 si tu ne dis rien)", placeholder: "12" },
    { key: "notice", label: "Son préavis, en jours (0 si tu ne dis rien)", placeholder: "30" },
    { key: "price", label: "Son prix (facultatif)", placeholder: "12,99 € par mois" },
  ],
  normalise(ref, s) {
    const name = ref.replace(/\s+/g, " ").trim();
    if (!name || name.length > 80) throw new InputError("ref", "must be a name of 1 to 80 characters");
    const cost = s.price === undefined || s.price === null ? "" : String(s.price).replace(/\s+/g, " ").trim();
    if (cost.length > 40) throw new InputError("settings.price", "must be 40 characters at most");
    return { ref: name, settings: { date: dayFrom(s.date), every: whole(s.every, "every", 12, 120, 1), notice: whole(s.notice, "notice", 0, 365, 0), ...(cost && { price: cost }) } };
  },
  async fetch({ ref, settings, now }) {
    const s = settings as { date: string; every: number; notice: number; price?: string };
    // The day where the server is: Radar runs at its user's.
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const { renewal: on, last } = nextRenewal(s.date, s.every, s.notice, today);
    const id = (await sha256(ref)).slice(0, 16);
    const [y, m, d] = last.split("-").map(Number) as [number, number, number];
    const title = `${ref} : se renouvelle le ${longDay(on)}`;
    const detail = [s.price, `dernier jour pour résilier : ${longDay(last)}`].filter(Boolean).join(" · ");
    const soon = s.every >= LEAST_MONTHS && utc(last) - utc(today) <= TELL_DAYS * DAY;
    return {
      name: ref,
      entries: soon ? [{ externalId: `renewal:${on}:${id}`, kind: "alert", title, detail, publishedAt: now.toISOString() }] : [],
      upcoming: [{ externalId: `renewal:due:${last}:${id}`, kind: "announcement", title: `Dernier jour pour résilier : ${ref}`, ...(s.price && { detail: s.price }), at: new Date(y, m - 1, d, 23, 59).toISOString() }],
    };
  },
};
