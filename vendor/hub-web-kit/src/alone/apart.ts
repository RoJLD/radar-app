// The data of an app taken as a package (ADR-2026-12-26-package-data-apart): out of the package's folder, so that
// deleting the folder, or taking the next version in another one, leaves it. `data` in the folder is a link to it (a junction
// under Windows, which asks for no right): the app and every command here go on reading `data/`, and nothing else changes.
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** The brain's folder on this computer, where what outlives an app's folder is kept. */
export const brainHome = (): string => process.env.BRAIN_HOME || join(homedir(), ".brain");
/** Where a packaged app's data lives: one place per app and account, the Store's version of it included. */
export const apartOf = (app: string): string => join(brainHome(), "app-package-data", app);

/** Whether this folder is a package of the app (tools/release/pack.mjs), and not a clone of its code. */
export function isPackage(root: string, app: string): boolean {
  if (existsSync(join(root, ".git")) || !existsSync(join(root, "release.json"))) return false;
  try {
    return (JSON.parse(readFileSync(join(root, "release.json"), "utf8")) as { app?: unknown }).app === app;
  } catch {
    return false;
  }
}

/** What `data` is in the folder: nothing, a folder of its own, the link to `home`, or a link someone else made. */
export function dataIs(root: string, home: string): "none" | "own" | "apart" | "other" {
  const at = join(root, "data"), is = lstatSync(at, { throwIfNoEntry: false });
  if (!is) return "none";
  if (!is.isSymbolicLink()) return "own";
  try {
    return realpathSync(at) === realpathSync(home) ? "apart" : "other";
  } catch {
    return resolve(readlinkSync(at)) === resolve(home) ? "apart" : "other"; // it leads nowhere yet
  }
}

/** Each file of a folder and its hash; a link is named, never followed. */
function filesIn(dir: string, under = ""): string[] {
  return readdirSync(join(dir, under), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const rel = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory()) return filesIn(dir, rel);
    return [e.isFile() ? `${rel} ${createHash("sha256").update(readFileSync(join(dir, rel))).digest("hex")}` : rel];
  });
}

const HELD = ["EPERM", "EBUSY", "EACCES"];
/**
 * Renames, and tries again for `waitMs` while something holds the folder: Windows goes on holding a server's files, its log
 * and its store, for a moment after its process is gone, and refuses to move the folder they are in.
 */
export function renameWhenFree(from: string, to: string, waitMs = process.platform === "win32" ? 5000 : 0, rename: (from: string, to: string) => void = renameSync): void {
  for (const end = Date.now() + waitMs; ; ) {
    try {
      return rename(from, to);
    } catch (e) {
      if (!HELD.includes((e as NodeJS.ErrnoException).code ?? "") || Date.now() >= end) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

const erase = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

/**
 * Moves a folder, to another disk too: there, the copy is compared before the first one goes. Answers the former copy's folder
 * when it could not be erased: the move is done all the same, the data is at its new place.
 */
export function moveFolder(from: string, to: string, rename: (from: string, to: string) => void = (a, b) => renameWhenFree(a, b), gone: (dir: string) => void = erase): string | null {
  try {
    rename(from, to);
    return null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
  }
  const part = `${to}.part`;
  rmSync(part, { recursive: true, force: true });
  try {
    cpSync(from, part, { recursive: true, verbatimSymlinks: true });
    if (filesIn(from).join("\n") !== filesIn(part).join("\n")) throw new Error(`${from} was not copied whole`);
    renameSync(part, to);
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw e;
  }
  // Out of the way in one gesture: a folder half deleted would pass for the app's data.
  const old = `${from}.moved`;
  try {
    rename(from, old);
  } catch (e) {
    rmSync(to, { recursive: true, force: true });
    throw e;
  }
  try {
    gone(old);
    return null;
  } catch {
    return old;
  }
}

/**
 * Puts the data of a package apart. `holds`: whether the folder's own data/ has something of the person's. Answers what was
 * done: "apart" (nothing to move), "moved", or "kept" when the folder keeps its own, with why.
 */
export function putApart(root: string, home: string, holds: boolean): { done: "apart" | "moved" | "kept"; why?: string; left?: string } {
  const data = join(root, "data"), next = join(root, "data.link"), is = dataIs(root, home);
  if (is === "other") return { done: "kept", why: `data leads to ${readlinkSync(data)}, as someone chose` };
  if (is === "apart") {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    return { done: "apart" };
  }
  const there = existsSync(home) && readdirSync(home).length > 0;
  // Two sets of data are never merged: the choice is a person's.
  if (holds && there) return { done: "kept", why: `there is other data of this app in ${home}` };
  mkdirSync(dirname(home), { recursive: true, mode: 0o700 });
  try {
    rmSync(next, { force: true });
    symlinkSync(home, next, "junction"); // made before anything moves: a disk without links keeps its data in the folder
  } catch (e) {
    return { done: "kept", why: `this disk takes no link (${(e as Error).message})` };
  }
  let left: string | null = null;
  try {
    if (is === "own" && holds) {
      if (existsSync(home)) rmSync(home, { recursive: true });
      left = moveFolder(data, home);
    } else {
      rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // the kit's own marks, no data
      mkdirSync(home, { recursive: true, mode: 0o700 });
    }
  } catch (e) {
    rmSync(next, { force: true });
    return { done: "kept", why: `it could not be moved, the next opening tries again (${(e as Error).message})` };
  }
  renameWhenFree(next, data);
  return { done: holds ? "moved" : "apart", ...(left ? { left } : {}) };
}
