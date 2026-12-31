// « Exporter mes données » read back (GET /api/account/export, format radar-export/1): into a new Radar, or into one that
// has data already. The merge is the GitHub export's (./restore.ts): what the store lacks is added, nothing is deleted
// nor renamed, and a second import of the same file adds nothing. What cannot come back is left out: the addresses
// given to others (the export never held their tokens), the passkeys, the unlocks of the reward mode.
import type { SqlDb, Statement } from "@hub/web-kit/store";
import { parseAction, parseProject, type ActionFields, type Project } from "../core/actions.ts";
import { IDEA_ANSWERS, type IdeaAnswer } from "../core/ideas.ts";
import { InputError, parseSettingsPatch, type Item, type Settings } from "../core/model.ts";
import { reportHtml, reportText } from "../core/report-html.ts";
import type { Report } from "../core/report.ts";
import { OUTCOMES, type Outcome } from "../core/trials.ts";
import { RestoreError, fields, isObject, planRestore, readFollows, readSeen, type ExportData, type RestorePlan } from "./restore.ts";

export const ACCOUNT_FORMAT = "radar-export/1";
export const ACCOUNT_FILE = "radar-export.json";

type Row = Record<string, unknown>;
interface Kept<T> { id: string; row: T }

export interface AccountData extends ExportData {
  settings: Partial<Settings> | null;
  reports: Report[];
  projects: Project[];
  actions: Kept<ActionFields & { itemId: string | null; url: string | null; createdAt: string; doneAt: string | null }>[];
  trials: Kept<{ reportId: string | null; title: string; article: string; url: string | null; askOn: string; outcome: Outcome | null; lesson: string; createdAt: string; answeredAt: string | null }>[];
  ideas: Kept<{ projectId: string; itemId: string | null; title: string; test: string; article: string; url: string | null; createdAt: string; answer: IdeaAnswer | null; answeredAt: string | null }>[];
  /** The entries that are not understood: left out, and counted for the user. */
  refused: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const web = (url: string | null): string | null => (url && /^https?:\/\//i.test(url) ? url : null);

/** The file read and checked. A file that is not one, or a bad follow, is refused whole; a bad entry elsewhere is left out. */
export function parseAccount(text: string): AccountData {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new RestoreError("ce fichier est abîmé, ou n’est pas un export de Radar");
  }
  if (!isObject(v) || typeof v.format !== "string" || !v.format.startsWith("radar-export/")) throw new RestoreError("ce fichier n’est pas un export de Radar");
  if (v.format !== ACCOUNT_FORMAT) throw new RestoreError(`ce fichier est au format ${v.format}, que ce Radar ne sait pas lire : mets Radar à jour, puis recommence`);
  if (!Array.isArray(v.follows)) throw new RestoreError("ce fichier n’a pas de liste de suivis");
  const doc = v;
  let refused = 0;
  const each = <T>(key: string, read: (at: string, raw: unknown) => T): T[] =>
    (Array.isArray(doc[key]) ? (doc[key] as unknown[]) : []).flatMap((raw, i) => {
      try {
        return [read(`${key}[${i}]`, raw)];
      } catch (e) {
        if (!(e instanceof RestoreError) && !(e instanceof InputError) && !(e instanceof TypeError) && !(e instanceof RangeError)) throw e;
        refused++;
        return [];
      }
    });
  const entry = (at: string, raw: unknown) => {
    const f = fields(ACCOUNT_FILE, at, raw);
    const stamp = (field: string): string => (STAMP.test(f.str(field, 40)) ? (f.o[field] as string) : f.bad(field, "must be an instant"));
    return { ...f, stamp, stampOrNull: (field: string) => (f.o[field] == null ? null : stamp(field)), id: f.str("id", 200) };
  };
  const PRIORITIES: readonly unknown[] = ["now", "week", "later"];
  const count = (n: unknown): number | null => (Number.isInteger(n) ? (n as number) : null);
  const read = {
    // The export lists the newest first: written the oldest first, those of one instant keep their order.
    follows: readFollows(ACCOUNT_FILE, v.follows).reverse(),
    seen: each("items", (at, raw) => {
      const s = readSeen(ACCOUNT_FILE, at, raw);
      const { o, bad, stamp, stampOrNull } = entry(at, raw);
      stamp("createdAt");
      if (!PRIORITIES.includes(o.priority)) bad("priority", "is unknown");
      return { ...s, url: web(s.url), audioUrl: web(s.audioUrl), savedAt: stampOrNull("savedAt"), more: { seen: o.seen === true, seenAt: stampOrNull("seenAt"), priority: o.priority as Item["priority"], score: count(o.score), minutes: count(o.minutes), summary: typeof o.summary === "string" ? o.summary.slice(0, 5000) : "" } };
    }).reverse(),
    settings: isObject(v.settings) ? safely(() => parseSettingsPatch(v.settings)) : null,
    reports: each("reports", (at, raw) => {
      const f = entry(at, raw);
      const r = { id: f.id, followId: f.str("followId", 200), start: f.stamp("start"), end: f.stamp("end"), every: f.o.every, final: f.o.final === true, content: f.o.content, createdAt: f.stamp("createdAt"), mail: null } as Report;
      if (r.every !== "weekly" && r.every !== "monthly") f.bad("every", "is unknown");
      // Read as the page will read it: one that cannot be written out would break the list.
      if (!reportHtml(r) || !reportText(r)) f.bad("content", "is empty");
      return r;
    }),
    projects: each("projects", (at, raw) => ({ id: entry(at, raw).id, ...parseProject(raw as Row) })),
    actions: each("actions", (at, raw) => {
      const f = entry(at, raw);
      return { id: f.id, row: { ...parseAction(f.o), projectId: f.optional("projectId", 200), itemId: f.optional("itemId", 200), url: web(f.optional("url")), createdAt: f.stamp("createdAt"), doneAt: f.stampOrNull("doneAt") } };
    }),
    trials: each("trials", (at, raw) => {
      const f = entry(at, raw);
      const outcome = (f.o.outcome ?? null) as Outcome | null;
      if (outcome && !OUTCOMES.includes(outcome)) f.bad("outcome", "is unknown");
      const askOn = f.str("askOn", 10);
      if (!DAY.test(askOn)) f.bad("askOn", "must be a day");
      return { id: f.id, row: { reportId: f.optional("reportId", 200), title: f.str("title"), article: f.anyText("article"), url: web(f.optional("url")), askOn, outcome, lesson: f.anyText("lesson"), createdAt: f.stamp("createdAt"), answeredAt: f.stampOrNull("answeredAt") } };
    }),
    ideas: each("ideas", (at, raw) => {
      const f = entry(at, raw);
      const answer = (f.o.answer ?? null) as IdeaAnswer | null;
      if (answer && !IDEA_ANSWERS.includes(answer)) f.bad("answer", "is unknown");
      return { id: f.id, row: { projectId: f.str("projectId", 200), itemId: f.optional("itemId", 200), title: f.str("title"), test: f.anyText("test"), article: f.anyText("article"), url: web(f.optional("url")), createdAt: f.stamp("createdAt"), answer, answeredAt: f.stampOrNull("answeredAt") } };
    }),
  };
  return { ...read, refused };
}

function safely<T>(read: () => T): T | null {
  try {
    return read();
  } catch (e) {
    if (e instanceof InputError) return null;
    throw e;
  }
}

export interface AccountPlan extends RestorePlan {
  /** What else comes back, by kind. */
  more: { reports: number; projects: number; actions: number; trials: number; ideas: number };
  /** Whether the feed's settings and recipes come back: only into a Radar whose user never set any. */
  settings: boolean;
}

/** What importing the file would do, written nowhere; `applyRestore` writes it. */
export async function planAccount(db: SqlDb, userId: string, data: AccountData, options: { now?: () => Date; newId?: () => string } = {}): Promise<AccountPlan> {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const base = await planRestore(db, userId, data, options);
  const plan: AccountPlan = { ...base, more: { reports: 0, projects: 0, actions: 0, trials: 0, ideas: 0 }, settings: false };
  const write = (sql: string, params: Statement["params"]) => void plan.statements.push({ sql, params });
  const used = new Set<string>();
  const idFor = async (table: string, id: string): Promise<string> => {
    const free = !used.has(`${table} ${id}`) && !(await db.first(`SELECT id FROM ${table} WHERE id = ?`, [id]));
    const own = free ? id : newId();
    used.add(`${table} ${own}`);
    return own;
  };
  const item = (id: string | null): string | null => (id && base.ids.items.get(id)) ?? null;

  const had = await db.all<{ id: string; follow_id: string; every: string; period_start: string }>("SELECT id, follow_id, every, period_start FROM reports WHERE user_id = ?", [userId]);
  const reports = new Map(had.map((r) => [`${r.follow_id} ${r.every} ${r.period_start}`, r.id]));
  const reportIds = new Map<string, string>();
  for (const r of data.reports) {
    const followId = base.ids.follows.get(r.followId);
    if (!followId) continue;
    const key = `${followId} ${r.every} ${r.start}`;
    const known = reports.get(key);
    const id = known ?? (await idFor("reports", r.id));
    reportIds.set(r.id, id);
    if (known) continue;
    reports.set(key, id);
    plan.more.reports++;
    // email = 0: an old report never leaves again
    write("INSERT INTO reports (id, user_id, follow_id, period_start, period_end, every, final, content, created_at, email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)", [id, userId, followId, r.start, r.end, r.every, r.final ? 1 : 0, JSON.stringify(r.content), r.createdAt]);
  }

  const projects = new Map((await db.all<{ id: string; name: string }>("SELECT id, name FROM projects WHERE user_id = ?", [userId])).map((p) => [p.name, p.id]));
  const projectIds = new Map<string, string>();
  for (const p of data.projects) {
    const known = projects.get(p.name);
    const id = known ?? (await idFor("projects", p.id));
    projectIds.set(p.id, id);
    if (known) continue; // the user's own, as they have it now
    projects.set(p.name, id);
    plan.more.projects++;
    write("INSERT INTO projects (id, user_id, name, words, about, ideas, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, userId, p.name, JSON.stringify(p.words), p.about ?? "", p.ideas ? 1 : 0, (options.now?.() ?? new Date()).toISOString()]);
    for (const f of p.follows ?? []) {
      const followId = base.ids.follows.get(f);
      if (followId) write("INSERT OR IGNORE INTO project_follows (project_id, follow_id) VALUES (?, ?)", [id, followId]);
    }
  }
  const project = (id: string | null): string | null => (id && projectIds.get(id)) ?? null;

  // An entry has no key of its own: the same words of the same instant are the same entry.
  const known = async (table: "actions" | "trials" | "ideas") => new Set((await db.all<{ title: string; created_at: string }>(`SELECT title, created_at FROM ${table} WHERE user_id = ?`, [userId])).map((r) => `${r.created_at} ${r.title}`));
  const fresh = async <T extends { title: string; createdAt: string }>(table: "actions" | "trials" | "ideas", list: Kept<T>[], columns: (row: T) => Record<string, string | null> | null) => {
    const have = await known(table);
    for (const { id, row } of list) {
      const key = `${row.createdAt} ${row.title}`;
      const values = have.has(key) ? null : columns(row);
      if (!values) continue;
      have.add(key);
      plan.more[table]++;
      const all = { id: await idFor(table, id), user_id: userId, title: row.title, created_at: row.createdAt, ...values };
      write(`INSERT INTO ${table} (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")})`, Object.values(all));
    }
  };
  await fresh("actions", data.actions, (a) => ({ item_id: item(a.itemId), project_id: project(a.projectId), kind: a.kind, note: a.note, url: a.url, day: a.day, time: a.time, done_at: a.doneAt }));
  await fresh("trials", data.trials, (t) => ({ report_id: (t.reportId && reportIds.get(t.reportId)) ?? null, article: t.article, url: t.url, ask_on: t.askOn, outcome: t.outcome, lesson: t.lesson, answered_at: t.answeredAt }));
  await fresh("ideas", data.ideas, (i) => {
    const projectId = project(i.projectId);
    return projectId ? { project_id: projectId, item_id: item(i.itemId), test: i.test, article: i.article, url: i.url, answer: i.answer, answered_at: i.answeredAt } : null;
  });

  if (data.settings && !(await db.first("SELECT user_id FROM settings WHERE user_id = ?", [userId]))) {
    const s = data.settings;
    plan.settings = true;
    write("INSERT INTO settings (user_id, filter, reward, digest_frequency, focus_bridge, algorithm, discover) VALUES (?, ?, ?, ?, ?, ?, ?)", [userId, s.filter ?? "all", s.reward ? 1 : 0, s.digestFrequency ?? "weekly", s.focusBridge ? 1 : 0, s.algorithm ? JSON.stringify(s.algorithm) : null, s.discover ? 1 : 0]);
  }
  return plan;
}
