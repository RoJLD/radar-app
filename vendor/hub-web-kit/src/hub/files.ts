// @hub/web-kit/hub/files: a hub's reads of documents that lie in a folder of this machine, no program run. A folder is
// named by a setting (an environment variable that holds its whole path), and the same document may have several places:
// the first one whose setting is there is the only one read, never a mix, and never the next one because a file is
// missing: an old copy would pass for the real one. HUB_ROOT, the folder of the hub that started this app, is a setting
// as any other. The files' names are the hub's own; nothing of a request reaches them. A link below the folder is
// refused: what is read is in the folder named, or is not read. Node only.
import { lstat, readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { ReadFailure } from "./reads.ts";

/** A document's place: the setting that names the folder, and its path in it, with forward slashes. */
export interface DataPlace {
  setting: string;
  file: string;
}
export interface DataOptions {
  /** process.env by default. */
  env?: Record<string, string | undefined>;
}
/** One document of several: `id` is what stands at the star. */
export interface DataDocument {
  id: string;
  doc: unknown;
}

const PART = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const ID = /^[a-z0-9][a-z0-9-]*$/;

function checked(places: readonly DataPlace[], stars: 0 | 1): void {
  if (!places.length) throw new Error("a document needs a place");
  for (const { file } of places) {
    const parts = file.split("/");
    if (file.split("*").length - 1 !== stars || !parts.every((p) => PART.test(p.replace("*", "x")))) throw new Error(`not a document's path: ${file}`);
  }
}

function folderOf(places: readonly DataPlace[], env: Record<string, string | undefined>): { folder: string; file: string } {
  for (const { setting, file } of places) {
    const folder = env[setting]?.trim();
    if (!folder) continue;
    if (!isAbsolute(folder)) throw new ReadFailure("setting", null, `${setting} is not a whole path`);
    return { folder, file };
  }
  // (started by the hub it would have HUB_ROOT: the page then says to open it from there)
  throw new ReadFailure(places.some((p) => p.setting === "HUB_ROOT") ? "hub" : "setting", null, `none of ${places.map((p) => p.setting).join(", ")} is set`);
}

async function documentAt(folder: string, parts: readonly string[]): Promise<unknown> {
  const shown = parts.join("/");
  try {
    let at = folder;
    for (const part of parts) if ((await lstat((at = join(at, part)))).isSymbolicLink()) throw new Error("a link");
    return JSON.parse((await readFile(at, "utf8")).replace(/^\uFEFF/, "")) as unknown;
  } catch (err) {
    // (its name in the hub's folder and what went wrong, never where the folder is)
    throw new ReadFailure("unreadable", null, `${shown}: ${(err as NodeJS.ErrnoException).code ?? (err instanceof SyntaxError ? "not JSON" : (err as Error).message)}`);
  }
}

/**
 * Whether nothing is there. What is there and cannot be read is not missing, a link to nowhere among them: reading it
 * then says why. So each part is looked at by itself, never through a link.
 */
async function missing(folder: string, parts: readonly string[]): Promise<boolean> {
  let at = folder;
  for (const part of parts) {
    const seen = await lstat((at = join(at, part))).catch((err: unknown) => (err as NodeJS.ErrnoException).code);
    if (seen === "ENOENT") return true;
    if (typeof seen !== "object" || seen.isSymbolicLink()) return false;
  }
  return false;
}

/** Reads one JSON document. */
export function dataFile(places: readonly DataPlace[], options: DataOptions = {}): () => Promise<unknown> {
  checked(places, 0);
  return async () => {
    const { folder, file } = folderOf(places, options.env ?? process.env);
    return documentAt(folder, file.split("/"));
  };
}

/**
 * Reads every JSON document of a kind, in the order of their ids: a path with one star, `processes/*.json` or
 * `*\/process.json`. An id is made of small letters, digits and dashes: another name (notes, a draft) and a linked folder
 * are not one of them. One that cannot be read fails them all, and so does finding none: a folder named wrong would
 * otherwise look like an empty one.
 */
export function dataFiles(places: readonly DataPlace[], options: DataOptions = {}): () => Promise<DataDocument[]> {
  checked(places, 1);
  return async () => {
    const { folder, file } = folderOf(places, options.env ?? process.env);
    const parts = file.split("/");
    const at = parts.findIndex((p) => p.includes("*"));
    const [before = "", after = ""] = (parts[at] ?? "").split("*");
    let names: string[];
    try {
      names = (await readdir(join(folder, ...parts.slice(0, at)), { withFileTypes: true }))
        // A folder at the star may be another thing's: it counts only when it is one, by itself.
        .filter((e) => (at < parts.length - 1 ? e.isDirectory() : true))
        .map((e) => e.name);
    } catch (err) {
      throw new ReadFailure("unreadable", null, `${file}: ${(err as NodeJS.ErrnoException).code ?? "closed"}`);
    }
    const found: DataDocument[] = [];
    for (const name of names) {
      const id = name.slice(before.length, name.length - after.length);
      if (!name.startsWith(before) || !name.endsWith(after) || !ID.test(id)) continue;
      const path = parts.map((p, i) => (i === at ? name : p));
      if (at < parts.length - 1 && (await missing(folder, path))) continue; // a folder without this kind
      found.push({ id, doc: await documentAt(folder, path) });
    }
    if (!found.length) throw new ReadFailure("unreadable", null, `${file}: none there`);
    return found.sort((a, b) => (a.id < b.id ? -1 : 1));
  };
}
