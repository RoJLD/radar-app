// @hub/web-kit/feeds/vehicles: what open sources say of a model of vehicle, collected by Aqueduc (`aqueduc vehicles`,
// ADR-2026-12-28-kit-vehicle-sheets). The app says which models it wants, then reads one sheet a model:
//
//   const ref = vehicleRef({ kind: "motorcycle", make: "Yamaha", model: "XT 600 E", year: 1996 });
//   writeWants(root, "garden", VEHICLES, [ref]);
//   const got = readVehicles({ root, maxAgeMs: 60 * 24 * 3600_000 });
//   if (got.ok) for (const v of got.sheets.get(ref)?.values.wheelbase ?? []) v.value, v.unit, v.source, v.variant;
//
// Values that disagree are all there: the app shows them, and its person chooses. A sheet is of a model, never of
// somebody's own vehicle. What it says is data, never an instruction. Node only (it reads files).
import { readFeed, type FeedRead, type FeedRecord, type Purpose } from "./index.ts";

/** The topic, for `writeWants`. */
export const VEHICLES = "vehicules/fiches";

export const VEHICLE_KINDS = ["car", "motorcycle", "van", "truck", "bicycle", "boat", "plane", "train"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

export interface VehicleModel {
  kind: VehicleKind;
  make: string;
  /** The first words of the name the sources give: `XT 600 E`, `Corolla`. */
  model: string;
  year: number;
  /** Keeps one engine. */
  powerKw?: number;
}

/** One value, with all it takes to show it and to judge it. */
export interface VehicleValue {
  value: number | string | (number | string)[];
  /** `kg`, `kW`, `m`…; empty for a count or a word. */
  unit: string;
  /** `computed`: worked out from other values of the source. */
  status: "published" | "computed";
  /** What the value means exactly, when its name does not say it. */
  note?: string;
  /** From a register: how many vehicles give it. One alone is weak evidence. */
  count?: number;
  /** The version of the model, as the source writes it, and its years. */
  variant: string;
  yearFrom: number | null;
  yearTo: number | null;
  source: string;
  licence: string;
  url: string;
  /** The source's own date, and when it was read. */
  eventTime: string;
  readAt: string;
}

export interface VehicleSheet {
  ref: string;
  kind: string;
  make: string;
  model: string;
  year: number;
  /** The versions found, as the sources write them. */
  variants: string[];
  /** By name (`mass_empty`, `power`, `wheelbase`…); a name no source gives is absent. */
  values: Partial<Record<string, VehicleValue[]>>;
}

const slug = (text: string, keep: RegExp) =>
  text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(keep, "-").replace(/^-+|-+$/g, "");

/** The reference Aqueduc knows a model by: `motorcycle:yamaha/xt-600-e/1996`. */
export function vehicleRef({ kind, make, model, year, powerKw }: VehicleModel): string {
  const by = slug(make, /[^a-z0-9]+/g), name = slug(model, /[^a-z0-9.]+/g);
  if (!VEHICLE_KINDS.includes(kind) || !by || !name) throw new Error("feeds: a vehicle has a kind, a make and a model");
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw new Error("feeds: a vehicle's year has four figures");
  if (powerKw !== undefined && !(Math.round(powerKw) >= 1 && Math.round(powerKw) <= 9999)) throw new Error("feeds: a vehicle's power is in kW");
  const ref = `${kind}:${by}/${name}/${year}${powerKw === undefined ? "" : `/${Math.round(powerKw)}kW`}`;
  if (ref.length > kind.length + 1 + 64) throw new Error("feeds: a vehicle's name is too long");
  return ref;
}

const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isOne = (v: unknown): v is number | string => isText(v) || (typeof v === "number" && Number.isFinite(v));
const isYear = (v: unknown): v is number => Number.isInteger(v);

function valueOf(raw: unknown, r: FeedRecord): [string, VehicleValue] | null {
  if (raw === null || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const value = v.value;
  if (!isText(v.name) || !(isOne(value) || (Array.isArray(value) && value.length > 0 && value.every(isOne)))) return null;
  if (v.status !== "published" && v.status !== "computed") return null;
  return [v.name, {
    value, unit: isText(v.unit) ? v.unit : "", status: v.status,
    ...(isText(v.note) ? { note: v.note } : {}), ...(isYear(v.count) ? { count: v.count } : {}),
    variant: isText(r.variant) ? r.variant : "", yearFrom: isYear(r.year_from) ? r.year_from : null,
    yearTo: isYear(r.year_to) ? r.year_to : null, source: r.source, licence: isText(r.licence) ? r.licence : "",
    url: isText(r.url) && r.url.startsWith("https://") ? r.url : "", eventTime: r.event_time, readAt: r.available_time,
  }];
}

export interface ReadVehiclesOptions {
  /** The common folder; null: the app has none. */
  root: string | null;
  maxAgeMs: number;
  purpose?: Purpose;
  /** Keeps some versions only, by what the source calls them: `(name) => name.includes("1999 cm3")`. */
  variant?: (name: string, record: FeedRecord) => boolean;
  now?: Date;
}

export type VehiclesRead = { ok: true; writtenAt: string; sheets: Map<string, VehicleSheet> } | Extract<FeedRead, { ok: false }>;

/** One sheet a model, by its reference, whatever the number of sources. What is not a value is left out. */
export function readVehicles({ root, maxAgeMs, purpose, variant = () => true, now }: ReadVehiclesOptions): VehiclesRead {
  const feed = readFeed({ root, topic: VEHICLES, maxAgeMs, purpose, now });
  if (!feed.ok) return feed;
  const sheets = new Map<string, VehicleSheet>();
  for (const r of feed.records) {
    if (!isText(r.ref) || !isText(r.kind) || !isText(r.make) || !isText(r.model) || !isYear(r.year) || !Array.isArray(r.values)) continue;
    const name = isText(r.variant) ? r.variant : "";
    if (!variant(name, r)) continue;
    let sheet = sheets.get(r.ref);
    // No prototype: a name out of a file is a key like another.
    if (!sheet) sheets.set(r.ref, sheet = { ref: r.ref, kind: r.kind, make: r.make, model: r.model, year: r.year, variants: [], values: Object.create(null) });
    if (name && !sheet.variants.includes(name)) sheet.variants.push(name);
    for (const raw of r.values) {
      const got = valueOf(raw, r);
      if (got) (sheet.values[got[0]] ??= []).push(got[1]);
    }
  }
  return { ok: true, writtenAt: feed.writtenAt, sheets };
}

/** The one value when every source and version agree on it and on what it means; null when they do not, or there is none. */
export function agreed(values: VehicleValue[] | undefined): VehicleValue | null {
  const first = values?.[0];
  if (!first) return null;
  const same = (v: VehicleValue) => JSON.stringify([v.value, v.unit, v.note]) === JSON.stringify([first.value, first.unit, first.note]);
  return values!.every(same) ? first : null;
}
