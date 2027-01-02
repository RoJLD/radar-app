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
  /** The size of the copy kept here; null for the other types. */
  photo: { width: number; height: number } | null;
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
const sentPhoto = (body: Record<string, unknown>): boolean => body.photo !== undefined && body.photo !== null;

/** `kept`: the publication has a photo already, which stays when none is sent. A note may be its title alone. */
export function parseCreation(body: Record<string, unknown>, kept = false): CreationFields & { photo?: Photo } {
  const fields = fieldsOf(body, body.title);
  if (!fields.title) throw new InputError("title", "title must be a non-empty string");
  const { type } = fields;
  const sent = sentPhoto(body);
  if (type === "photo") {
    if (!sent && !kept) throw new InputError("photo", "a photo is needed");
    return sent ? { ...fields, photo: parsePhoto(body.photo) } : fields;
  }
  if (sent) throw new InputError("photo", "only the type photo takes one");
  if (type !== "note" && !fields.body && !fields.url) throw new InputError("body", "a publication needs a text or a link");
  return fields;
}

/** A draft may lack anything, but not everything. */
export function parseDraft(body: Record<string, unknown>, kept = false): CreationFields & { photo?: Photo } {
  const fields = fieldsOf(body, body.title ?? "");
  const sent = sentPhoto(body);
  if (sent && fields.type !== "photo") throw new InputError("photo", "only the type photo takes one");
  if (!fields.title && !fields.body && !fields.url && !sent && !(kept && fields.type === "photo")) throw new InputError("body", "a draft needs a title, a text, a link or a photo");
  return sent ? { ...fields, photo: parsePhoto(body.photo) } : fields;
}

/** `photoUrl`: where its reader gets the photo. An original at an http address is for the user alone: it is not told. */
export function publicationOfCreation(c: Creation, author: string, photoUrl?: string): Publication {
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
    ...(c.photo && photoUrl && { media: [{ kind: "image" as const, url: photoUrl, alt: c.title }] }),
    ...(tag && { tags: [tag] }),
    published_at: c.createdAt,
    ...(c.updatedAt && { updated_at: c.updatedAt }),
    visibility: "private",
    origin: { kind: "channel", ref: CREATIONS_CHANNEL },
  };
}
