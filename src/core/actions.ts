// What the user prepares from an item: a task, an event or a message, always a draft. Radar fills it in, the user
// changes it and carries it where it goes (a file for their calendar, their own mail app, a text to copy). Radar
// sends nothing. A project is a name and the words that say an article touches it. Pure.
import { deadlinesIn } from "./deadlines.ts";
import { InputError } from "./model.ts";
import { found, plain } from "./relevance.ts";

export const ACTION_KINDS = ["task", "event", "message"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export interface Project {
  id: string;
  name: string;
  /** The starts of words that say an article touches it; those of SHORT letters or fewer match whole words only. */
  words: string[];
  /** The follows whose every item touches it: the people and the themes it learns from. */
  follows?: string[];
  /** What it is and what the user wants of it, for the AI that proposes ideas (core/ideas.ts). */
  about?: string;
  /** Whether the AI proposes ideas for it, once a week. */
  ideas?: boolean;
}

export interface ActionFields {
  kind: ActionKind;
  title: string;
  note: string;
  /** YYYY-MM-DD: the event's day, or the day a task is due. */
  day: string | null;
  /** HH:MM; an event without it lasts the day. */
  time: string | null;
  projectId: string | null;
}

export interface Action extends ActionFields {
  id: string;
  itemId: string | null;
  url: string | null;
  createdAt: string;
  doneAt: string | null;
}

const SHORT = 4;
const MAX_WORDS = 30;
const MAX_FOLLOWS = 200;
const MAX_ABOUT = 600;
const MAX_TITLE = 300;
const MAX_NOTE = 2000;
const EXTRACT = 400;

/** Whether a text holds a word: the start of one, or the whole of it when it is short. */
export const says = (text: string, word: string): boolean => found(plain(text), [plain(word)], word.length <= SHORT).length > 0;

/** The words of a project that a title holds. */
export const wordsIn = (title: string, project: Project): string[] => project.words.filter((w) => says(title, w));

/** The projects a title touches. */
export const touched = (title: string, projects: readonly Project[]): Project[] => projects.filter((p) => wordsIn(title, p).length > 0);

/** The projects an item touches: by a word of its title, or because they follow who published it. */
export const touching = (item: { title: string; followId?: string }, projects: readonly Project[]): Project[] =>
  projects.filter((p) => (item.followId !== undefined && p.follows?.includes(item.followId)) || wordsIn(item.title, p).length > 0);

/** What Radar proposes from an item: its first limit still to come, its extract, the project it touches. */
export function draftOf(item: { title: string; summary: string; followId?: string }, projects: readonly Project[], now: Date): ActionFields {
  const day = deadlinesIn([item.title, ...item.summary.split(/(?<=[.!?])\s+|\n/)], now)[0]?.date ?? null;
  const extract = item.summary.trim();
  return {
    kind: day ? "event" : "task",
    title: item.title.slice(0, MAX_TITLE),
    note: extract.length > EXTRACT ? `${extract.slice(0, EXTRACT - 1)}…` : extract,
    day,
    time: null,
    projectId: touching(item, projects)[0]?.id ?? null,
  };
}

function text(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw new InputError(field, `${field} must be a text`);
  if (v.trim().length > max) throw new InputError(field, `${field} is longer than ${max} characters`);
  return v.trim();
}

export function parseProject(body: Record<string, unknown>): Omit<Project, "id"> {
  const name = text(body.name, "name", 80);
  if (!name) throw new InputError("name", "name must be a non-empty string");
  const words = body.words ?? [];
  if (!Array.isArray(words) || words.length > MAX_WORDS) throw new InputError("words", `words must be a list of at most ${MAX_WORDS}`);
  const list = [...new Set(words.map((w) => text(w, "words", 80)).filter(Boolean))];
  const project: Omit<Project, "id"> = { name, words: list.length ? list : [name] };
  // Left out, these keep what they were.
  if (body.follows !== undefined) {
    if (!Array.isArray(body.follows) || body.follows.length > MAX_FOLLOWS || !body.follows.every((f) => typeof f === "string")) throw new InputError("follows", `follows must be a list of at most ${MAX_FOLLOWS} follows' ids`);
    project.follows = [...new Set(body.follows as string[])];
  }
  if (body.about !== undefined) project.about = text(body.about, "about", MAX_ABOUT);
  if (body.ideas !== undefined) {
    if (typeof body.ideas !== "boolean") throw new InputError("ideas", "ideas must be a boolean");
    project.ideas = body.ideas;
  }
  return project;
}

export function parseAction(body: Record<string, unknown>): ActionFields {
  const kind = body.kind as ActionKind;
  if (!ACTION_KINDS.includes(kind)) throw new InputError("kind", `kind must be one of ${ACTION_KINDS.join(", ")}`);
  const title = text(body.title, "title", MAX_TITLE);
  if (!title) throw new InputError("title", "title must be a non-empty string");
  // a message has no date, whatever the form still held
  const day = kind === "message" ? null : body.day || null;
  const time = kind === "event" ? body.time || null : null;
  if (day !== null && (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) throw new InputError("day", "day must be a date, YYYY-MM-DD");
  if (time !== null && (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new InputError("time", "time must be HH:MM");
  if (kind === "event" && !day) throw new InputError("day", "an event needs its day");
  const projectId = body.projectId || null;
  if (projectId !== null && typeof projectId !== "string") throw new InputError("projectId", "projectId must be a project's id");
  return { kind, title, note: text(body.note ?? "", "note", MAX_NOTE), day, time, projectId };
}

const icsText = (s: string): string => s.replace(/\\/g, "\\\\").replace(/[;,]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n");

/** A line of at most 75 bytes, carried on by the next ones (RFC 5545, 3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let part = "";
  let bytes = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (bytes + n > 74) {
      out.push(part);
      part = "";
      bytes = 0;
    }
    part += ch;
    bytes += n;
  }
  return [...out, part].join("\r\n ");
}

/** The event as a calendar file: an hour at its time, in the zone of the calendar that opens it, or the whole day. */
export function icsOf(a: Action, project: string | null): string {
  if (!a.day) throw new InputError("day", "this action has no day");
  const compact = (d: Date) => d.toISOString().replace(/[-:]|\.\d+Z$/g, "");
  const start = new Date(`${a.day}T${a.time ?? "00:00"}:00Z`);
  const end = new Date(start.getTime() + (a.time ? 3_600_000 : 86_400_000));
  const at = (d: Date) => (a.time ? `:${compact(d)}` : `;VALUE=DATE:${compact(d).slice(0, 8)}`);
  const about = [a.note, project && `Projet : ${project}`, a.url].filter(Boolean).join("\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Radar//FR",
    "BEGIN:VEVENT",
    `UID:${a.id}@radar`,
    `DTSTAMP:${compact(new Date(a.createdAt))}Z`,
    `DTSTART${at(start)}`,
    `DTEND${at(end)}`,
    `SUMMARY:${icsText(a.title)}`,
    ...(about ? [`DESCRIPTION:${icsText(about)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}

/** By day, those without a day last. */
export const byDay = (a: Action, b: Action): number => (a.day ?? "9999").localeCompare(b.day ?? "9999") || b.createdAt.localeCompare(a.createdAt);
