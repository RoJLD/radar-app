// @hub/web-kit/files/node: a folder as a place for the app's files (ADR-2026-12-25-kit-files): the app's own
// (data/files) or one common to the apps, which the person names. Each file is named by its content (SHA-256) and never
// changes: the backup copies each one once, and a copy that differs from its name is a damaged one. Node only.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { access, constants, mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { usualHubFolder } from "../hub/cache.ts";
import type { FilePlace } from "./index.ts";

const REF = /^[0-9a-f]{64}$/;

export interface FolderOptions {
  label?: string;
  /** Whether the folder may be made here. False for a common one: a disk that is not plugged in is not an empty place. */
  make?: boolean;
}

/** Where a file is in its folder: `ab/ab12...`, so that no folder holds thousands of them. */
export const fileIn = (folder: string, ref: string) => join(folder, ref.slice(0, 2), ref);

export function folderPlace(folder: string, { label = "Dans l'app", make = true }: FolderOptions = {}): FilePlace {
  const at = (ref: string) => {
    if (!REF.test(ref)) throw new Error("not a file of this folder");
    return fileIn(folder, ref);
  };
  return {
    label,
    async notReady() {
      if (make) return null;
      try {
        await access(folder, constants.W_OK);
        return null;
      } catch {
        return "son dossier n'est pas accessible"; // (said to everyone here: never where it is)
      }
    },
    async put(bytes) {
      const ref = createHash("sha256").update(bytes).digest("hex");
      const file = at(ref);
      if ((await stat(file).catch(() => null))?.size === bytes.length) return { ref };
      if (!make) await access(folder, constants.W_OK);
      await mkdir(join(folder, ref.slice(0, 2)), { recursive: true, mode: 0o700 });
      // Written beside, on the disk for good, then put in place: a cut in the middle leaves no half file under a good name.
      const fresh = `${file}.${process.pid}-${Math.random().toString(36).slice(2)}.new`;
      try {
        const out = await open(fresh, "wx", 0o600);
        try {
          await out.writeFile(bytes);
          await out.sync();
        } finally {
          await out.close();
        }
        await rename(fresh, file);
      } catch (e) {
        await rm(fresh, { force: true });
        throw e;
      }
      return { ref };
    },
    async get(ref) {
      try {
        return new Uint8Array(await readFile(at(ref)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    remove: (ref) => rm(at(ref), { force: true }),
  };
}

/** The hub's general setting on this PC: the common folder, and what an app without its own choice follows. */
export interface CommonSetting {
  common: string | null;
  defaults: { files: string; images: string | null } | null;
}

/**
 * Where it is kept: beside the hub's other files of this PC, where the daily backup reads the folder too. The usual folder always:
 * an app the hub started and one started by its icon must share one setting.
 */
export const commonFile = (env: Record<string, string | undefined> = process.env, home?: string) => join(usualHubFolder(env, home), "files.json");

/**
 * The common place of the apps of this PC, and the general choice. Each app has its own folder in it, by its id.
 *   const common = commonFiles({ app: "garden" });
 *   filesRoutes({ db, places: { app: folderPlace(...), common: common.place }, defaults: common.defaults, general: common, mayChoose: hubRequestAllowed })
 */
export function commonFiles({ app, file = commonFile() }: { app: string; file?: string }) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(app)) throw new Error(`not an app's id: ${app}`);
  const read = (): CommonSetting => {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as Partial<CommonSetting> | null;
      return {
        common: typeof v?.common === "string" && isAbsolute(v.common) ? v.common : null,
        defaults: v?.defaults && typeof v.defaults.files === "string" ? { files: v.defaults.files, images: typeof v.defaults.images === "string" ? v.defaults.images : null } : null,
      };
    } catch {
      return { common: null, defaults: null };
    }
  };
  const write = (next: CommonSetting) => {
    mkdirSync(dirname(file), { recursive: true });
    const fresh = `${file}.${process.pid}.new`;
    writeFileSync(fresh, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(fresh, file);
  };
  const inner = () => {
    const { common } = read();
    if (!common) throw new Error("aucun dossier commun n'est choisi sur cet ordinateur");
    return { common, place: folderPlace(join(common, app)) };
  };
  const place: FilePlace = {
    label: "Espace commun",
    async notReady() {
      const { common } = read();
      return common ? folderPlace(common, { make: false }).notReady!() : "aucun dossier n'est encore choisi sur cet ordinateur";
    },
    async put(bytes, about) {
      const { common, place: to } = inner();
      // (the app's own folder in it may be made, never the common one: its disk may be away)
      await access(common, constants.W_OK);
      return to.put(bytes, about);
    },
    async get(ref) {
      return inner().place.get(ref);
    },
    async remove(ref) {
      return inner().place.remove(ref);
    },
  };
  return {
    place,
    defaults: () => read().defaults,
    folder: () => read().common,
    /** Names the common folder: it exists already. Files kept in the last one stay there, so it changes only when that one is empty of them. */
    async setFolder(folder: string): Promise<string | null> {
      if (!isAbsolute(folder)) return "Donnez le chemin entier du dossier, par exemple D:\\Fichiers.";
      const now = read();
      if (now.common && now.common !== folder && (await readdir(now.common).catch(() => [])).length) return `Des fichiers sont déjà rangés dans ${now.common} : déplacez ce dossier à la main avant d'en changer.`;
      const off = await folderPlace(folder, { make: false }).notReady!();
      if (off || !(await stat(folder).catch(() => null))?.isDirectory()) return `Le dossier ${folder} n'existe pas ou n'est pas accessible.`;
      write({ ...now, common: folder });
      return null;
    },
    setDefaults: (choice: CommonSetting["defaults"]) => write({ ...read(), defaults: choice }),
  };
}
