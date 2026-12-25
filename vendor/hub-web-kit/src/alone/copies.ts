// The data's copies: made whole while the app runs, checked before they count, put back by an update that failed.
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AloneConfig } from "./config.ts";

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

/** Copies the store and checks the copy; null when there is no store yet. */
export function copyStore(cfg: AloneConfig, now = new Date()): string | null {
  if (!existsSync(cfg.store)) return null;
  openCopies(cfg);
  const file = join(cfg.copies, `app-${now.toISOString().replace(/[:.]/g, "")}.db`);
  const part = `${file}.part`;
  rmSync(part, { force: true });
  try {
    const db = new DatabaseSync(cfg.store);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      db.prepare("VACUUM INTO ?").run(part);
    } finally {
      db.close();
    }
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
  closeCopies(cfg);
  return file;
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

/** One copy a day, the ones older than KEEP_DAYS removed, never the newest. Answers the copy made, or null. */
export function dailyCopy(cfg: AloneConfig, now = new Date()): string | null {
  const day = now.toISOString().slice(0, 10);
  const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const store = copiesOf(cfg).some((n) => n.startsWith(`app-${day}`)) ? null : copyStore(cfg, now);
  const folder = folderCopiesOf(cfg).some((n) => n.startsWith(`files-${day}`)) ? null : copyFolder(cfg, now);
  for (const n of copiesOf(cfg).slice(1)) if (n.slice(4, 14) < oldest) rmSync(join(cfg.copies, n));
  for (const n of folderCopiesOf(cfg).slice(1)) if (n.slice(6, 16) < oldest) rmSync(join(cfg.copies, n), { recursive: true });
  return folder ?? store;
}

/** Puts a copy back as the store; null: there was no store, so none is left. The app must be stopped. */
export function putBack(cfg: AloneConfig, copy: string | null): void {
  if (copy && !existsSync(copy)) throw new Error(`the copy ${copy} is gone: the data is left as it is`);
  for (const end of ["", "-wal", "-shm"]) rmSync(cfg.store + end, { force: true });
  if (!copy) return;
  mkdirSync(dirname(cfg.store), { recursive: true });
  copyFileSync(copy, cfg.store);
}
