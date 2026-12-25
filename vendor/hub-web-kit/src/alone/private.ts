// @hub/web-kit/alone/private: an app's data is its owner's alone, on a machine other people use too. Closing the folder
// is enough: nobody else goes through it. What runs as its owner still reads it: the app, the hub, the backups. Under
// Windows these modes mean nothing: the folder has the rights of the one it is in.
import { chmodSync, existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { readConfig } from "./config.ts";

/** Whether `path` is `folder` or in it. */
const within = (folder: string, path: string) => {
  const rel = relative(folder, path);
  return !rel.startsWith("..") && !isAbsolute(rel);
};

/** Closes one folder to the others (0700); answers what stopped it, or null. */
export function closeFolder(folder: string, home: string = homedir()): string | null {
  if (process.platform === "win32" || !existsSync(folder)) return null;
  try {
    const mode = statSync(folder).mode;
    if (!(mode & 0o077)) return null;
    // A variable may name a folder that is not the app's own: the whole home, /tmp. Others need those.
    if (within(folder, home) || mode & 0o1000) return `${folder} is not the app's own folder: left as it is`;
    chmodSync(folder, 0o700);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Closes the app's data: data/, and the folder it keeps outside its own. Answers what could not be, one line each. */
export function closeData({ root, folder }: { root: string; folder: string | null }): string[] {
  return [join(root, "data"), ...(folder ? [folder] : [])].map((f) => closeFolder(f)).filter((e) => e !== null);
}

/** For an app's server, before it opens its store: makes data/ and closes the app's data, whoever started it. */
export function privateData(root: string, say: (line: string) => void = console.warn): void {
  mkdirSync(join(root, "data"), { recursive: true, mode: 0o700 });
  let folder: string | null = null;
  try {
    folder = readConfig(root).folder;
  } catch {
    // An app that does not live alone (no "alone" in its kit.json) has data/ only.
  }
  for (const line of closeData({ root, folder })) say(`the data may be readable by others: ${line}`);
}
