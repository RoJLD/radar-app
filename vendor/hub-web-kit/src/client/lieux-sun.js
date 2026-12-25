// The sun over a place (Lieux, hub-apps ADR-2026-12-25-lieux-place-format), taken out of Maison: its altitude and
// azimuth by month and clock hour, with the clock's solar time (the longitude, the equation of time, daylight saving), and
// its direction in the 3D scene. What a window receives stays the app's. A browser module, plain JavaScript with its types
// in JSDoc, served as it is at /kit; no import, so Node runs it too.

/** The time zone when the place gives none. */
export const DEFAULT_TIME_ZONE = "Europe/Paris";

const RAD = Math.PI / 180;

/** Each month's representative day of the year. */
export const MONTH_DAY = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];

/** Solar noon on the clock when the home has no longitude: v1's rule, Paris in winter. */
export const LEGACY_NOON = 13;
/**
 * The year whose calendar gives a time zone's offset on a month's representative day. The representative days lie
 * far from the daylight-saving changes (16 March, 15 October), so any year gives the same offsets in Europe and North
 * America; a fixed year keeps the rules pure.
 */
export const REF_YEAR = 2026;

/**
 * @typedef {{longitude?: number | null, timeZone?: string}} Place where the clock is read: without a longitude,
 *   solar noon is taken at 13:00
 */

/**
 * A month's representative day.
 * @param {number} month
 */
function dayOf(month) {
  const n = MONTH_DAY[month - 1];
  if (n === undefined) throw new RangeError(`not a month: ${month}`);
  return n;
}

/**
 * The sun's declination on day `n` of the year (degrees), Cooper's formula.
 * @param {number} n
 */
export function declination(n) {
  return 23.44 * Math.sin((2 * Math.PI * (284 + n)) / 365);
}

/**
 * The equation of time on day `n` (minutes): apparent solar time minus mean solar time. Spencer (1971), as NOAA's
 * « General Solar Position Calculations » gives it; about −14.2 min in mid-February, +16.4 min early in November.
 * @param {number} n
 */
export function equationOfTime(n) {
  const g = (2 * Math.PI * (n - 1)) / 365;
  return 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
}

/** @type {Map<string, number>} */
const offsets = new Map();

/**
 * A time zone's offset from UTC at noon on day `n` of the reference year (hours, daylight saving included), read
 * with `Intl`.
 * @param {string} timeZone
 * @param {number} n
 */
export function utcOffset(timeZone, n) {
  const key = `${timeZone}/${n}`;
  const hit = offsets.get(key);
  if (hit !== undefined) return hit;
  const at = Date.UTC(REF_YEAR, 0, n, 12);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric",
    day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(at));
  /** @param {string} type */
  const p = (type) => Number(parts.find((o) => o.type === type)?.value);
  const local = Date.UTC(p("year"), p("month") - 1, p("day"), p("hour"), p("minute"));
  const out = (local - at) / 3_600_000;
  offsets.set(key, out);
  return out;
}

/**
 * The solar time (hours, noon at 12) at a clock hour on day `n`: the clock less the zone's offset gives UTC, the
 * longitude moves it to local mean time, the equation of time to apparent solar time. Without a longitude, v1's
 * rule: solar noon at 13:00.
 * @param {number} hour the clock hour, decimal
 * @param {number} n the day of the year
 * @param {Place} [place]
 */
export function solarTime(hour, n, place) {
  if (place?.longitude === undefined || place.longitude === null) return hour - LEGACY_NOON + 12;
  return hour - utcOffset(place.timeZone ?? DEFAULT_TIME_ZONE, n) + place.longitude / 15 + equationOfTime(n) / 60;
}

/**
 * The clock hour of solar noon on day `n` (decimal hours).
 * @param {number} n
 * @param {Place} [place]
 */
export function solarNoonOnDay(n, place) {
  return 24 - solarTime(12, n, place);
}

/**
 * The clock hour of solar noon in a month, at its representative day (decimal hours).
 * @param {number} month
 * @param {Place} [place]
 */
export function solarNoon(month, place) {
  return solarNoonOnDay(dayOf(month), place);
}

/**
 * The sun's altitude and azimuth in a month, at its representative day (degrees; azimuth from north, clockwise, 0
 * to 360).
 * @param {number} latitude degrees, north positive
 * @param {number} month 1 to 12
 * @param {number} hour the clock hour, decimal
 * @param {Place} [place] the longitude and time zone; without a longitude solar noon is taken at 13:00
 * @returns {{alt: number, az: number}}
 */
export function sunAt(latitude, month, hour, place) {
  return sunOnDay(latitude, dayOf(month), hour, place);
}

/**
 * The sun's altitude and azimuth on day `n` of the year.
 * @param {number} latitude
 * @param {number} n 1 to 365
 * @param {number} hour the clock hour, decimal
 * @param {Place} [place]
 * @returns {{alt: number, az: number}}
 */
export function sunOnDay(latitude, n, hour, place) {
  const dec = declination(n) * RAD;
  const H = 15 * (solarTime(hour, n, place) - 12) * RAD;
  const ph = latitude * RAD;
  const alt = Math.asin(Math.sin(ph) * Math.sin(dec) + Math.cos(ph) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(ph) - Math.tan(dec) * Math.cos(ph)) / RAD + 180;
  return { alt: alt / RAD, az: ((az % 360) + 360) % 360 };
}

/**
 * A bearing brought into 0 to 360.
 * @param {number} deg
 */
export const norm = (deg) => ((deg % 360) + 360) % 360;

/**
 * The sun as a direction in the scene: a unit vector from the scene's centre towards the sun, in the plan's frame (its
 * top looks to `nord`), off below the horizon. The hour is the clock's.
 * @param {Place & {latitude: number, nord: number}} where
 * @param {number} month
 * @param {number} hour
 * @returns {{on: boolean, alt: number, az: number, dir: [number, number, number]}}
 */
export function sunDirection(where, month, hour) {
  const s = sunAt(where.latitude, month, hour, where);
  const a = norm(s.az - where.nord) * RAD, e = s.alt * RAD;
  // the plan's top (-z) is bearing 0 in the plan's frame, east of it (+x) is 90
  return { on: s.alt > 0, alt: s.alt, az: s.az, dir: [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)] };
}
