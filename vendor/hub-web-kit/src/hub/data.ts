// Where the hub's data is (its apps, its machines): the hub's own folder, or the one its data-dir.local names, one full path
// (ADR-2026-12-28-hub-data-folder). Node only.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/** The folder that holds the hub's `machines/`. A file that names no usable one throws: the hub's own folder may still hold
 *  an older list, and reading that one would say something false. */
export function dataDir(root: string): string {
  const file = join(root, "data-dir.local");
  if (!existsSync(file)) return root;
  const said = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();
  if (!isAbsolute(said) || /[\r\n]/.test(said) || !existsSync(join(said, "apps"))) throw new Error("data-dir.local names no usable folder");
  return said;
}
