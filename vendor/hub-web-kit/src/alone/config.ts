// @hub/web-kit/alone: an app that lives without the hub, and can be linked to it (
// ADR-2026-12-25-kit-alone). This file: what the app declares (kit.json "alone") and what this copy remembers
// (data/alone.json). No dependency and only Node's own modules in the whole folder: it runs before the app's
// dependencies are installed, and while an update replaces them.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { atMostOf, type Level } from "../opening/state.ts";
import { apartOf, brainHome, dataIs, isPackage } from "./apart.ts";

/** Something this command will not do, said to its reader: exit 2, nothing was changed. */
export class Refused extends Error {}

export interface AloneConfig {
  /** The app's folder. */
  root: string;
  app: string;
  port: number;
  /** kit.json's port, which the kit's files name, whatever --port says. */
  declaredPort: number;
  /** The app's SQLite file. */
  store: string;
  /** The user id its data carries while nobody signs in (kit.json "alone.user"), the owner's account (../opening). */
  localUser: string;
  /** A package's data, out of its folder (./apart.ts); null: data/ is the folder's own. */
  apart: string | null;
  /** Its copies, outside the app's folder: deleted by hand, the folder does not take them along. */
  copies: string;
  /** Where they were before 0.38.0, in the folder; still read, and emptied by time alone. */
  olderCopies: string;
  /** The folders of data/ the app keeps beside its store (kit.json "alone.beside": its photos), copied before an update. */
  beside: string[];
  /** Its page is opened at a name of its own, <app>.localhost (kit.json "alone.own_name"), where no other app's cookies go. */
  ownName: boolean;
  /** The furthest the app may be opened (kit.json "open_at_most"): "internet" when it says nothing. */
  atMost: Level;
  /** The app's data outside its folder (kit.json "alone.folder"), copied with the store; null: there is none. */
  folder: string | null;
  /** The app's name, for the kit's files laid in it. */
  name: string;
  /** Its kit is laid here and never committed (kit.json "files": "installed"): the commit of the kit it takes. */
  kit: { commit: string | null; template: string; declined: string[] } | null;
  /** The Python engine of its own (its pyproject.toml), in .venv, with these extras; null: none. */
  python: string[] | null;
}

/** A folder's short mark: the same app installed twice keeps two sets of copies. */
export const rootMark = (root: string): string => createHash("sha256").update(process.platform === "win32" ? resolve(root).toLowerCase() : resolve(root)).digest("hex").slice(0, 8);

const APP = /^[a-z0-9][a-z0-9-]{0,63}$/;

interface KitJson {
  app?: unknown;
  files?: unknown;
  template?: unknown;
  declined?: unknown;
  open_at_most?: unknown;
  kit_commit?: unknown;
  alone?: { port?: unknown; store?: unknown; name?: unknown; python?: unknown; user?: unknown; own_name?: unknown; beside?: unknown; folder?: { env?: unknown; app_data?: unknown } };
}

/** The kit an installed app takes, from its kit.json; null for an app that commits its kit's files. */
export function kitOf(kit: KitJson): AloneConfig["kit"] {
  if (kit.files !== "installed") return null;
  const commit = kit.kit_commit ?? null;
  if (commit !== null && (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit))) throw new Refused("kit.json kit_commit must be a whole commit id (40 digits)");
  const template = typeof kit.template === "string" ? kit.template : "default";
  if (!APP.test(template)) throw new Refused("kit.json template is not a template's name");
  return { commit, template, declined: Array.isArray(kit.declined) ? kit.declined.filter((d) => typeof d === "string") : [] };
}

/** The data folder an app keeps outside its own: the one its variable names, else the brain's app-data. */
function folderOf(said: { env?: unknown; app_data?: unknown } | undefined): string | null {
  if (!said) return null;
  if (typeof said.env !== "string" || typeof said.app_data !== "string" || !APP.test(said.app_data)) throw new Refused('kit.json alone.folder needs "env" and "app_data"');
  return process.env[said.env] || join(brainHome(), "app-data", said.app_data);
}

/** "beside": ["photos"], folders of data/ by their own name; what the kit keeps there is none of them. */
function besideOf(said: unknown): string[] {
  if (said === undefined) return [];
  if (!Array.isArray(said) || !said.every((n) => typeof n === "string" && APP.test(n) && !["backups", "bucket", "kit", "kit-replaced", "place"].includes(n))) throw new Refused("kit.json alone.beside must be names of folders under data/, such as [\"photos\"]");
  return said as string[];
}

/** "python": true, or the extras of pyproject.toml it needs: ["live"]. */
function extrasOf(said: unknown): string[] | null {
  if (said === undefined || said === false) return null;
  if (said === true) return [];
  if (!Array.isArray(said) || !said.every((e) => typeof e === "string" && APP.test(e))) throw new Refused("kit.json alone.python must be true or the names of its extras");
  return said as string[];
}

/** kit.json's app and its "alone" section: { "port": 8830, "store": "data/app.db" }, and for some "folder", "python", "name". */
export function readConfig(root: string, port?: number): AloneConfig {
  const kit = JSON.parse(readFileSync(join(root, "kit.json"), "utf8")) as KitJson;
  if (typeof kit.app !== "string" || !APP.test(kit.app)) throw new Refused("kit.json names no app");
  if (!kit.alone) throw new Refused('kit.json has no "alone" section: { "port": <port>, "store": "data/app.db" }');
  // The kit's template writes the port as text.
  const at = port ?? Number(kit.alone.port);
  if (!Number.isInteger(at) || at < 1 || at > 65535) throw new Refused("the port must be a whole number from 1 to 65535");
  const store = join(root, typeof kit.alone.store === "string" ? kit.alone.store : "data/app.db");
  const inside = relative(join(root, "data"), store);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Refused("kit.json alone.store must be a file under data/");
  let atMost: Level;
  try {
    atMost = atMostOf(kit.open_at_most);
  } catch (e) {
    throw new Refused((e as Error).message);
  }
  // Two folders of one packaged app share its data, so its copies too.
  const home = apartOf(kit.app), apart = isPackage(root, kit.app) && ["none", "apart"].includes(dataIs(root, home)) ? home : null;
  return { root, app: kit.app, port: at, declaredPort: Number(kit.alone.port ?? at), store, atMost, ownName: kit.alone.own_name === true, localUser: typeof kit.alone.user === "string" ? kit.alone.user : "local", copies: process.env.HUB_APP_COPIES || join(brainHome(), "app-copies", kit.app, rootMark(apart ?? root)), apart, olderCopies: join(root, "data", "backups"), folder: folderOf(kit.alone.folder), beside: besideOf(kit.alone.beside), name: typeof kit.alone.name === "string" ? kit.alone.name : kit.app, kit: kitOf(kit), python: extrasOf(kit.alone.python) };
}

/**
 * Where the page is, on this computer. Chrome, Edge and Firefox find <app>.localhost by themselves; Safari asks the system,
 * which may not know it, so a Mac keeps the address every browser reaches.
 */
export const hereOf = (cfg: AloneConfig, platform: string = process.platform): string => `http://${cfg.ownName && platform !== "darwin" ? `${cfg.app}.localhost` : "127.0.0.1"}:${cfg.port}`;

/** The hub this copy is linked to. */
export interface Link {
  hub: string;
  /** The machine's name in the hub, when it is not the computer's. */
  machine?: string;
}

const linkFile = (root: string) => join(root, "data", "alone.json");

export function readLink(root: string): Link | null {
  if (!existsSync(linkFile(root))) return null;
  const raw = JSON.parse(readFileSync(linkFile(root), "utf8")) as Partial<Link>;
  return typeof raw.hub === "string" ? { hub: raw.hub, ...(typeof raw.machine === "string" ? { machine: raw.machine } : {}) } : null;
}

export function writeLink(root: string, link: Link | null): void {
  if (!link) return rmSync(linkFile(root), { force: true });
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(linkFile(root), JSON.stringify(link, null, 2) + "\n", "utf8");
}
