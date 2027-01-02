// What the user publishes themselves: an app, some code, an artefact, an idea, a photo. It is the way out of the sharing network,
// where the watch is the way in: nothing of a follow, a source or a report goes here. Private for now. Pure.
import { InputError } from "./model.ts";
import { type Photo, parsePhoto } from "./photo.ts";
import type { Publication } from "./publication.ts";

export const CREATION_TYPES = ["app", "code", "artifact", "note", "photo"] as const;
export type CreationType = (typeof CREATION_TYPES)[number];

/** The channel's name on the network; each user has this one. */
export const CREATIONS_CHANNEL = "mes-creations";

const MAX_TITLE = 200;
const MAX_BODY = 10_000;
const MAX_URL = 2000;
const MAX_THEME = 60;
const MAX_SUMMARY = 500;
export const MAX_PHOTOS = 10;

export interface CreationFields {
  type: CreationType;
  title: string;
  /** Markdown, or nothing when the link says it all. */
  body: string;
  /** Of a photo: where its original is, in the user's own library; http is taken there, for a library at home. */
  url: string | null;
  theme: string;
}

export interface Creation extends CreationFields {
  id: string;
  /** The size of the copy kept here, the first one's in an album; null for the other types. */
  photo: { width: number; height: number } | null;
  /** Every photo's, in their order. */
  photos: { width: number; height: number }[];
  createdAt: string;
  updatedAt: string | null;
}

function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw new InputError(field, `${field} must be a text`);
  if (v.trim().length > max) throw new InputError(field, `${field} is longer than ${max} characters`);
  return v.trim();
}

function link(v: unknown, home: boolean): string | null {
  const said = text(v ?? "", "url", MAX_URL);
  if (!said) return null;
  const u = URL.canParse(said) ? new URL(said) : null;
  if (!u || !(u.protocol === "https:" || (home && u.protocol === "http:")) || u.username || u.password) throw new InputError("url", `url must be an ${home ? "http or https" : "https"} address`);
  return said;
}

/** A name as the network's tags are written: « Théâtre & co » gives « theatre-co ». */
export const tagOf = (theme: string): string =>
  theme
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 64)
    .replace(/^-|-$/g, "");

/** What a publication and a draft have in common: a known type, and each field within its limits. */
function fieldsOf(body: Record<string, unknown>, title: unknown): CreationFields {
  const type = body.type as CreationType;
  if (!CREATION_TYPES.includes(type)) throw new InputError("type", `type must be one of ${CREATION_TYPES.join(", ")}`);
  return { type, title: text(title, "title", MAX_TITLE), body: text(body.body ?? "", "body", MAX_BODY), url: link(body.url, type === "photo"), theme: text(body.theme ?? "", "theme", MAX_THEME) };
}
/** What is sent of the photos: each one a new JPEG, or the place of one already kept. Undefined: nothing said of them. */
function sentPhotos(body: Record<string, unknown>, type: CreationType, kept: number): (Photo | number)[] | undefined {
  const said = body.photos ?? (body.photo === undefined || body.photo === null ? undefined : [body.photo]);
  if (said === undefined) return undefined;
  if (!Array.isArray(said)) throw new InputError("photos", "photos must be a list");
  if (said.length && type !== "photo") throw new InputError("photo", "only the type photo takes one");
  if (said.length > MAX_PHOTOS) throw new InputError("photos", `a publication has ${MAX_PHOTOS} photos at most`);
  const places = said.filter((p) => typeof p === "number");
  if (new Set(places).size !== places.length || places.some((p) => !Number.isInteger(p) || p < 0 || p >= kept)) throw new InputError("photos", "photos must name photos that are there, each once");
  return said.map((p: unknown) => (typeof p === "number" ? p : parsePhoto(p)));
}

/** A publication as it is sent. `photos` undefined: those it has stay. */
export type SentCreation = CreationFields & { photos?: (Photo | number)[] };

/** `kept`: how many photos the publication has already, which stay when none is said. A note may be its title alone. */
export function parseCreation(body: Record<string, unknown>, kept = 0): SentCreation {
  const fields = fieldsOf(body, body.title);
  if (!fields.title) throw new InputError("title", "title must be a non-empty string");
  const photos = sentPhotos(body, fields.type, kept);
  if (fields.type === "photo" && !(photos ? photos.length : kept)) throw new InputError("photo", "a photo is needed");
  if (fields.type !== "note" && fields.type !== "photo" && !fields.body && !fields.url) throw new InputError("body", "a publication needs a text or a link");
  return photos ? { ...fields, photos } : fields;
}

/** A draft may lack anything, but not everything. */
export function parseDraft(body: Record<string, unknown>, kept = 0): SentCreation {
  const fields = fieldsOf(body, body.title ?? "");
  const photos = sentPhotos(body, fields.type, kept);
  const some = fields.type === "photo" && (photos ? photos.length : kept);
  if (!fields.title && !fields.body && !fields.url && !some) throw new InputError("body", "a draft needs a title, a text, a link or a photo");
  return photos ? { ...fields, photos } : fields;
}

/** `photoUrl`: where its reader gets the photo at a place. An original at an http address is for the user alone: it is not told. */
export function publicationOfCreation(c: Creation, author: string, photoUrl?: (place: number) => string): Publication {
  const tag = tagOf(c.theme);
  const flat = c.body.replace(/\s+/g, " ");
  return {
    v: 1,
    id: c.id,
    channel: CREATIONS_CHANNEL,
    author: { kind: "person", name: author },
    type: c.type,
    title: c.title,
    ...(flat && { summary: flat.length > MAX_SUMMARY ? `${flat.slice(0, MAX_SUMMARY - 1).trimEnd()}…` : flat, body: c.body }),
    ...(c.url?.startsWith("https:") && { url: c.url }),
    ...(c.photo && photoUrl && { media: c.photos.map((_, i) => ({ kind: "image" as const, url: photoUrl(i), alt: c.photos.length > 1 ? `${c.title} (${i + 1}/${c.photos.length})` : c.title })) }),
    ...(tag && { tags: [tag] }),
    published_at: c.createdAt,
    ...(c.updatedAt && { updated_at: c.updatedAt }),
    visibility: "private",
    origin: { kind: "channel", ref: CREATIONS_CHANNEL },
  };
}
