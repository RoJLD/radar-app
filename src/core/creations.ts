// What the user publishes themselves: an app, some code, an artefact, an idea. It is the way out of the sharing network,
// where the watch is the way in: nothing of a follow, a source or a report goes here. Private for now. Pure.
import { InputError } from "./model.ts";
import type { Publication } from "./publication.ts";

export const CREATION_TYPES = ["app", "code", "artifact", "note"] as const;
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
  url: string | null;
  theme: string;
}

export interface Creation extends CreationFields {
  id: string;
  createdAt: string;
  updatedAt: string | null;
}

function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw new InputError(field, `${field} must be a text`);
  if (v.trim().length > max) throw new InputError(field, `${field} is longer than ${max} characters`);
  return v.trim();
}

function link(v: unknown): string | null {
  const said = text(v ?? "", "url", MAX_URL);
  if (!said) return null;
  const u = URL.canParse(said) ? new URL(said) : null;
  if (u?.protocol !== "https:" || u.username || u.password) throw new InputError("url", "url must be an https address");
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

export function parseCreation(body: Record<string, unknown>): CreationFields {
  const type = body.type as CreationType;
  if (!CREATION_TYPES.includes(type)) throw new InputError("type", `type must be one of ${CREATION_TYPES.join(", ")}`);
  const title = text(body.title, "title", MAX_TITLE);
  if (!title) throw new InputError("title", "title must be a non-empty string");
  const fields = { type, title, body: text(body.body ?? "", "body", MAX_BODY), url: link(body.url), theme: text(body.theme ?? "", "theme", MAX_THEME) };
  if (!fields.body && !fields.url) throw new InputError("body", "a publication needs a text or a link");
  return fields;
}

export function publicationOfCreation(c: Creation, author: string): Publication {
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
    ...(c.url && { url: c.url }),
    ...(tag && { tags: [tag] }),
    published_at: c.createdAt,
    ...(c.updatedAt && { updated_at: c.updatedAt }),
    visibility: "private",
    origin: { kind: "channel", ref: CREATIONS_CHANNEL },
  };
}
