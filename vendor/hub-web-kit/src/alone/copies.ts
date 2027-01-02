// The data's copies: made whole while the app runs, checked before they count, put back by an update that failed.
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { settled } from "../store/sqlite-node.ts";
import type { AloneConfig } from "./config.ts";
import { readStore } from "./dump.ts";

export const KEEP_DAYS = 14;
const COPY = /^app-\d{4}-\d{2}-\d{2}T\d{9}Z\.db$/;

/** The copies, newest first. */
export const copiesOf = (cfg: AloneConfig): string[] => (existsSync(cfg.copies) ? readdirSync(cfg.copies).filter((n) => COPY.test(n)).sort().reverse() : []);

/**
 * Keeps the copies for their owner alone (0700, 0600), the ones made before this rule too; answers what stopped it, or
 * null. A copy that cannot be closed is still worth having: its maker goes on. Under Windows these modes mean nothing:
 * the folder has the rights of the one it is in.
 */
export function closeCopies(cfg: AloneConfig): string | null {
  if (process.platform === "win32" || !existsSync(cfg.copies)) return null;
  const close = (path: string) => {
    const is = lstatSync(path);
    if (is.isSymbolicLink()) return;
    if (is.mode & 0o077) chmodSync(path, is.isDirectory() ? 0o700 : 0o600);
    if (is.isDirectory()) for (const name of readdirSync(path)) close(join(path, name));
  };
  try {
    chmodSync(cfg.copies, 0o700);
    for (const name of readdirSync(cfg.copies)) close(join(cfg.copies, name));
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** The folder of the copies, closed before anything is written there. */
function openCopies(cfg: AloneConfig): void {
  mkdirSync(cfg.copies, { recursive: true, mode: 0o700 });
  closeCopies(cfg);
}

/** One whole file of a store, its app running or not. */
export function copyStoreTo(store: string, to: string): void {
  settled(() => {
    rmSync(to, { force: true }); // what a first try began
    const db = new DatabaseSync(store);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      db.prepare("VACUUM INTO ?").run(to);
    } finally {
      db.close();
    }
  });
}

/** Copies the store and checks the copy; null when there is no store yet. */
export function copyStore(cfg: AloneConfig, now = new Date()): string | null {
  if (!existsSync(cfg.store)) return null;
  const { file, part } = partOf(cfg, now);
  try {
    copyStoreTo(cfg.store, part);
  } catch (e) {
    rmSync(part, { force: true });
    throw new Error(`the data could not be copied: ${(e as Error).message}`, { cause: e });
  }
  return keepPart(cfg, file, part, now);
}

/** A copy made by `make` (the data of an app that lives elsewhere, ./cloudflare.ts), checked and kept like the others. */
export async function copyFile(cfg: AloneConfig, make: (part: string) => Promise<void>, now = new Date()): Promise<string> {
  const { file, part } = partOf(cfg, now);
  try {
    await make(part);
  } catch (e) {
    rmSync(part, { force: true });
    throw new Error(`the data could not be copied: ${(e as Error).message}`, { cause: e });
  }
  return keepPart(cfg, file, part, now);
}

function partOf(cfg: AloneConfig, now: Date): { file: string; part: string } {
  openCopies(cfg);
  const file = join(cfg.copies, `app-${now.toISOString().replace(/[:.]/g, "")}.db`);
  rmSync(`${file}.part`, { force: true });
  return { file, part: `${file}.part` };
}

/** A copy counts once it is checked. */
function keepPart(cfg: AloneConfig, file: string, part: string, now: Date): string {
  try {
    const copy = new DatabaseSync(part, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") throw new Error("the copy is damaged");
    } finally {
      copy.close();
    }
  } catch (e) {
    rmSync(part, { force: true });
    throw new Error(`the data could not be copied: ${(e as Error).message}`, { cause: e });
  }
  renameSync(part, file);
  const marks = readMarks(cfg);
  marks.sums[basename(file)] = sumOf(file);
  notePeople(marks, peopleIn(file), now);
  for (const n of Object.keys(marks.sums)) if (!existsSync(join(cfg.copies, n))) delete marks.sums[n];
  writeMarks(cfg, marks);
  closeCopies(cfg);
  return file;
}

const sumOf = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** What each copy was when it was made, and the last one proven. */
interface Marks {
  sums: Record<string, string>;
  /** The accounts of the store when it was last copied or put back, and the ones gone since, with the day it was seen. */
  people?: string[];
  gone?: Record<string, string>;
  proven?: { at: string; copy: string };
}
const marksOf = (cfg: AloneConfig) => join(cfg.copies, "copies.json");
export const readMarks = (cfg: AloneConfig): Marks => (existsSync(marksOf(cfg)) ? (JSON.parse(readFileSync(marksOf(cfg), "utf8")) as Marks) : { sums: {} });
const writeMarks = (cfg: AloneConfig, marks: Marks) => writeFileSync(marksOf(cfg), JSON.stringify(marks, null, 2) + "\n", "utf8");

const peopleIn = (file: string): string[] =>
  readStore(file, (db) => (db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'id'").get() ? (db.prepare("SELECT id FROM users").all() as { id: unknown }[]).map((u) => String(u.id)) : []));

/**
 * Who left since the last copy, by the id alone: the day the store is lost, nothing else says that somebody had their
 * account erased. A store that has nobody of the last one is another store, which says nothing of who left.
 */
function notePeople(marks: Marks, now: string[], at: Date): void {
  if (!now.length) return;
  const here = new Set(now);
  if (marks.people?.some((id) => here.has(id))) for (const id of marks.people) if (!here.has(id)) (marks.gone ??= {})[id] ??= at.toISOString().slice(0, 10);
  for (const id of now) delete marks.gone?.[id];
  marks.people = now;
}

/** The accounts erased since, as the copies here and the ones beside `copy` (a folder brought from another computer) know them. */
export function goneSince(cfg: AloneConfig, copy: string): string[] {
  const beside = join(dirname(copy), "copies.json");
  return [...new Set([readMarks(cfg), existsSync(beside) ? (JSON.parse(readFileSync(beside, "utf8")) as Marks) : null].flatMap((m) => Object.keys(m?.gone ?? {})))];
}

/** After a copy was put back: whoever it lacks did not leave, the copy is from before them. */
export function samePeople(cfg: AloneConfig): void {
  if (!existsSync(marksOf(cfg))) return;
  const marks = readMarks(cfg);
  marks.people = peopleIn(cfg.store);
  for (const id of marks.people) delete marks.gone?.[id];
  writeMarks(cfg, marks);
}

/** A copy is proven every 28 days, by whoever makes the day's copy. */
export const PROOF_DAYS = 28;

/**
 * The newest copy restored into a file of its own, as a lost store would be: the same bytes as the day it was made, whole
 * for SQLite, each row's links leading somewhere. Null when the last proof is recent, or when there is nothing to prove.
 * It never starts the app on it: an app started twice would send its reminders twice.
 */
export function proveCopy(cfg: AloneConfig, now = new Date()): string | null {
  const marks = readMarks(cfg), copy = copiesOf(cfg)[0];
  if (!copy || (marks.proven && now.getTime() - Date.parse(marks.proven.at) < PROOF_DAYS * 86_400_000)) return null;
  const trial = join(cfg.copies, "proof.db");
  try {
    copyFileSync(join(cfg.copies, copy), trial);
    if (marks.sums[copy] && sumOf(trial) !== marks.sums[copy]) throw new Error("it changed since it was made");
    const db = new DatabaseSync(trial);
    try {
      if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") throw new Error("it is damaged");
      if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("rows name others that are not there");
    } finally {
      db.close();
    }
  } catch (e) {
    throw new Error(`the copy ${join(cfg.copies, copy)} would not bring the data back: ${(e as Error).message}`, { cause: e });
  } finally {
    for (const end of ["", "-wal", "-shm"]) rmSync(trial + end, { force: true });
  }
  writeMarks(cfg, { ...marks, proven: { at: now.toISOString(), copy } });
  return copy;
}

const FOLDER_COPY = /^files-\d{4}-\d{2}-\d{2}T\d{9}Z$/;

/** The copies of the data folder outside the app's, newest first. */
export const folderCopiesOf = (cfg: AloneConfig): string[] => (cfg.folder && existsSync(cfg.copies) ? readdirSync(cfg.copies).filter((n) => FOLDER_COPY.test(n)).sort().reverse() : []);

/** Each file of a folder and what it holds (its hash); a write in progress (.tmp) is not one. */
function filesIn(dir: string, under = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(join(dir, under)).sort()) {
    const rel = under ? `${under}/${name}` : name;
    if (statSync(join(dir, rel)).isDirectory()) for (const [k, v] of filesIn(dir, rel)) files.set(k, v);
    else if (!name.endsWith(".tmp")) files.set(rel, createHash("sha256").update(readFileSync(join(dir, rel))).digest("hex"));
  }
  return files;
}
const same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** Copies the data folder outside the app's, and checks the copy; null when there is none. */
export function copyFolder(cfg: AloneConfig, now = new Date()): string | null {
  if (!cfg.folder || !existsSync(cfg.folder)) return null;
  const to = join(cfg.copies, `files-${now.toISOString().replace(/[:.]/g, "")}`);
  const part = `${to}.part`;
  openCopies(cfg);
  rmSync(part, { recursive: true, force: true });
  try {
    mkdirSync(part, { recursive: true });
    const files = filesIn(cfg.folder);
    for (const rel of files.keys()) {
      mkdirSync(dirname(join(part, rel)), { recursive: true });
      copyFileSync(join(cfg.folder, rel), join(part, rel));
    }
    // The app writes while it runs: a copy that holds half of a change is none.
    if (!same(files, filesIn(part)) || !same(files, filesIn(cfg.folder))) throw new Error("it changed meanwhile, try again");
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw new Error(`the data in ${cfg.folder} could not be copied: ${(e as Error).message}`, { cause: e });
  }
  renameSync(part, to);
  closeCopies(cfg);
  return to;
}

/** Puts a copy of the data folder back, when something changed since; what was there is copied first. */
export function putFolderBack(cfg: AloneConfig, copy: string | null): void {
  // No copy: there was no folder. One made since is outside the app's own: it is left.
  if (!copy || !cfg.folder) return;
  if (!existsSync(copy)) throw new Error(`the copy ${copy} is gone: the data is left as it is`);
  const former = filesIn(copy);
  const now = existsSync(cfg.folder) ? filesIn(cfg.folder) : new Map<string, string>();
  if (same(former, now)) return;
  copyFolder(cfg);
  for (const rel of now.keys()) if (!former.has(rel)) rmSync(join(cfg.folder, rel));
  for (const [rel, hash] of former) {
    if (now.get(rel) === hash) continue;
    const file = join(cfg.folder, rel);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(join(copy, rel), `${file}.tmp`);
    renameSync(`${file}.tmp`, file);
  }
}

const BESIDE = /^beside-\d{4}-\d{2}-\d{2}T\d{9}Z(\.part)?$/;

/**
 * Copies the folders kept beside the store, before an update; null when the app names none. Only the last one is kept:
 * photos weigh much more than a store, and the day's copy leaves them out. The app must be stopped.
 */
export function copyBeside(cfg: AloneConfig, now = new Date()): string | null {
  if (!cfg.beside.length) return null;
  const to = join(cfg.copies, `beside-${now.toISOString().replace(/[:.]/g, "")}`), part = `${to}.part`;
  openCopies(cfg);
  try {
    mkdirSync(part, { recursive: true });
    for (const name of cfg.beside) {
      const from = join(cfg.root, "data", name), into = join(part, name);
      if (!existsSync(from)) continue;
      const files = filesIn(from);
      for (const rel of files.keys()) {
        mkdirSync(dirname(join(into, rel)), { recursive: true });
        copyFileSync(join(from, rel), join(into, rel));
      }
      if (files.size && !same(files, filesIn(into))) throw new Error(`the copy of data/${name} is not whole`);
    }
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw new Error(`the files beside the data could not be copied: ${(e as Error).message}`, { cause: e });
  }
  renameSync(part, to);
  for (const n of readdirSync(cfg.copies)) if (BESIDE.test(n) && join(cfg.copies, n) !== to) rmSync(join(cfg.copies, n), { recursive: true, force: true });
  closeCopies(cfg);
  return to;
}

/** Puts back what an update changed or erased beside the store. A file it added stays: the kit erases nobody's photo. */
export function putBesideBack(cfg: AloneConfig, copy: string | null): void {
  if (!copy) return;
  if (!existsSync(copy)) throw new Error(`the copy ${copy} is gone: the files are left as they are`);
  for (const name of readdirSync(copy)) {
    const into = join(cfg.root, "data", name), now = existsSync(into) ? filesIn(into) : new Map<string, string>();
    for (const [rel, hash] of filesIn(join(copy, name))) {
      if (now.get(rel) === hash) continue;
      const file = join(into, rel);
      mkdirSync(dirname(file), { recursive: true });
      copyFileSync(join(copy, name, rel), `${file}.tmp`);
      renameSync(`${file}.tmp`, file);
    }
  }
}

/** One copy a day, the ones older than KEEP_DAYS removed, never the newest. Answers the copy made, or null. */
export function dailyCopy(cfg: AloneConfig, now = new Date()): string | null {
  const day = now.toISOString().slice(0, 10);
  const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const store = copiesOf(cfg).some((n) => n.startsWith(`app-${day}`)) ? null : copyStore(cfg, now);
  const folder = folderCopiesOf(cfg).some((n) => n.startsWith(`files-${day}`)) ? null : copyFolder(cfg, now);
  for (const n of copiesOf(cfg).slice(1)) if (n.slice(4, 14) < oldest) rmSync(join(cfg.copies, n));
  for (const n of folderCopiesOf(cfg).slice(1)) if (n.slice(6, 16) < oldest) rmSync(join(cfg.copies, n), { recursive: true });
  // The ones made in the app's folder before 0.38.0 go by the same rule, once there is one outside.
  if (existsSync(cfg.olderCopies) && copiesOf(cfg).length) for (const n of readdirSync(cfg.olderCopies)) if (COPY.test(n) && n.slice(4, 14) < oldest) rmSync(join(cfg.olderCopies, n));
  return folder ?? store;
}

/** Puts a copy back as the store; null: there was no store, so none is left. The app must be stopped. */
export function putBack(cfg: AloneConfig, copy: string | null): void {
  if (copy && !existsSync(copy)) throw new Error(`the copy ${copy} is gone: the data is left as it is`);
  // The copy is whole beside the store before the store goes: a disk that is full, or stops, leaves the former one.
  const next = `${cfg.store}.next`;
  if (copy) {
    mkdirSync(dirname(cfg.store), { recursive: true });
    copyFileSync(copy, next);
  }
  for (const end of ["-wal", "-shm", ""]) settled(() => rmSync(cfg.store + end, { force: true }));
  if (copy) settled(() => renameSync(next, cfg.store));
}
