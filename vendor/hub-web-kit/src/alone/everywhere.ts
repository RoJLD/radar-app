// An app's data erased wherever it can be from here (ADR-2026-12-27-erase-everywhere): on this computer, what
// `uninstall --erase-data` leaves behind; elsewhere nothing, but a list of the places and what to do at each. No machine
// orders another to erase.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { usualHubFolder } from "../hub/cache.ts";
import { dataDir } from "../hub/data.ts";
import { apartOf, brainHome } from "./apart.ts";
import type { AloneConfig } from "./config.ts";
import type { Hub } from "./hub.ts";

export interface Everywhere {
  /** On this computer, erased with the app's own data: the path and what it is. */
  here: { path: string; what: string }[];
  /** On this computer and not erased, as the folder may serve something else: each one named, with what to do. */
  stays: string[];
  /** Elsewhere: each place and what is to do there. */
  left: string[];
}

interface HubBackup {
  dir?: unknown;
  apps?: { id?: unknown; keep_days?: unknown }[];
  copies?: { name?: unknown; repo?: unknown; offsite?: unknown; occasional?: unknown; not_on?: unknown }[];
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/**
 * A copy's address without who may open it: a name, a password or a token may be written in it. A folder, an address with a
 * host and a path, and sftp's short form are shown without them; of any other form, its kind alone.
 */
export function addressOf(repo: unknown): string {
  const said = String(repo);
  if (/^(?:[A-Za-z]:[\\/]|[\\/])/.test(said)) return said;
  // No « @ » may be left after the host: a password with a / in it would pass for a host and a path.
  const url = /^((?:[a-z0-9]+:)?[a-z0-9]+:\/\/)(?:[^/]*@)?((?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?)((?:\/[^?#@]*)?)(?:[?#][^@]*)?$/i.exec(said);
  if (url) return `${url[1]}${url[2]}${url[3]}`;
  const sftp = /^sftp:(?:[^/]*@)?([a-z0-9.-]+:[^?#@]*)$/i.exec(said);
  if (sftp) return `sftp:${sftp[1]}`;
  const kind = /^[a-z0-9]+(?=:)/i.exec(said);
  return kind ? `${kind[0]}:…` : "an address not shown";
}

/** What the hub's backup says of this app: its folder here and its encrypted copies. Null when it does not answer. */
async function backupOf(hub: Hub | null, app: string): Promise<HubBackup | null> {
  if (!hub?.there) return null;
  const r = await hub.run(["backup", app, "-Json"]);
  const at = r.out.search(/^\{/m); // PowerShell prints its warnings on the same output
  if (r.code !== 0 || at < 0) return null;
  try {
    return JSON.parse(r.out.slice(at)) as HubBackup;
  } catch {
    return null;
  }
}

/** The other machines whose file in the hub names this app, and its folder there. */
function machinesWith(hub: Hub, app: string): { machine: string; root: string }[] {
  const dir = join(dataDir(hub.link.hub), "machines"), me = (hub.link.machine ?? hostname()).toLowerCase();
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith(".json") && n.slice(0, -5).toLowerCase() !== me).sort().flatMap((n) => {
    const said = readJson(join(dir, n)) as { apps?: Record<string, { root?: unknown } | undefined> } | null;
    const root = said?.apps?.[app]?.root;
    return typeof root === "string" ? [{ machine: n.slice(0, -5), root }] : [];
  });
}

/** Where the app's data is, beyond its folder: what this computer erases, and what it cannot. Read before anything goes. */
export async function placesOf(cfg: AloneConfig, hub: Hub | null): Promise<Everywhere> {
  const { app } = cfg, here: Everywhere["here"] = [], stays: string[] = [], left: string[] = [];
  const add = (path: string, what: string) => { if (existsSync(path) && !here.some((h) => h.path === path)) here.push({ path, what }); };
  add(join(brainHome(), "app-copies", app), "every copy of its data, those of its other folders here too");
  if (!cfg.apart) add(apartOf(app), "the data of the app taken here as a package");
  add(join(brainHome(), "app-data-kept", app), "the data kept when it was taken off before");

  // Outside the app's folder: ours under the app's own name in the brain's folder, else maybe shared, and only named.
  if (cfg.folder && existsSync(cfg.folder)) {
    if (resolve(cfg.folder) === resolve(brainHome(), "app-data", app)) add(cfg.folder, "its data outside its folder");
    else stays.push(`On this computer, ${cfg.folder}: its data, in a folder that may serve something else. Delete it by hand if nothing does.`);
  }
  const common = (readJson(join(usualHubFolder(), "files.json")) as { common?: unknown } | null)?.common;
  if (typeof common === "string" && isAbsolute(common) && existsSync(join(common, app))) stays.push(`${join(common, app)}: its photos and files, in the folder common to the apps. Another computer may use the same one: delete it once no other does.`);
  const secret = join(brainHome(), "secrets", `hub-${app}-vapid`);
  if (existsSync(secret)) left.push(`On this computer, ${secret}: its notification key. It holds no data; delete it if the app does not come back.`);

  const backup = await backupOf(hub, app);
  for (const dir of [backup?.dir, join(usualHubFolder(), "backups")]) if (typeof dir === "string" && isAbsolute(dir)) add(join(dir, app), "the hub's daily copies of it on this computer");
  if (hub && !backup) left.push("The hub's backup did not answer. Look at « .\\hub.ps1 backup -Status » in the hub's folder: a copy it sends elsewhere may hold the app.");
  const limited = !!backup?.apps?.some((a) => a.id === app && a.keep_days);
  for (const c of backup?.copies ?? []) {
    if (Array.isArray(c.not_on) && c.not_on.includes(app)) continue;
    const plug = c.occasional ? "Plug it in, then run" : "Run";
    left.push(`The encrypted copy « ${String(c.name)} », ${addressOf(c.repo)}${c.offsite ? " (off site)" : ""}: ${limited
      ? `${plug} « .\\hub.ps1 backup -Apply » in the hub's folder. The app is no longer in what it sends, and its former days go with that sending.`
      : `its former days stay there, up to twelve months, and no command takes one app out. ${c.occasional ? "They go sooner only if that copy is made anew." : "Made anew elsewhere, that copy no longer has them: then delete this one."}`}`);
  }

  let others: { machine: string; root: string }[] = [];
  try {
    if (hub?.there) others = machinesWith(hub, app);
  } catch {
    left.push("The hub's list of machines could not be read: its data-dir.local names no usable folder. Another computer may hold the app.");
  }
  for (const o of others) left.push(`On ${o.machine}, in ${o.root}: node tools/app.mjs uninstall --erase-everywhere ${app}, then the same with --apply. It holds its own data, which this computer cannot erase.`);
  left.push(
    `${others.length ? "Any other computer" : "Each other computer"} where the app was installed, and any other folder of it on this one: ${others.length ? "the same command" : `node tools/app.mjs uninstall --erase-everywhere ${app} --apply`}, in the app's folder there.`,
    "Phones and browsers that opened it: remove its icon, then this site's data in the browser's settings. A page keeps what it last read, and what it had still to send.",
    "Cloudflare or a server, if it ever lived there: delete the app and its database there.",
    "A copy someone made by hand, a disk, a mail, an export: only its owner knows.",
  );
  return { here, stays, left };
}

/** Erases each place; answers those that are still there, and why. One that cannot go stops none of the others. */
export function eraseHere(here: Everywhere["here"]): string[] {
  return here.flatMap(({ path }) => {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      return [];
    } catch (e) {
      return [`On this computer, STILL THERE, ${path}: ${(e as Error).message}. Delete it by hand.`];
    }
  });
}

/** Leaves the list where it outlives the app: places and gestures, nothing of the data. `whole`: nothing of it stays here. Answers its file. */
export function leaveList(app: string, left: string[], now: Date, whole: boolean): string {
  const dir = join(brainHome(), "app-erased"), file = join(dir, `${app}-${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}.txt`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const day = now.toISOString().slice(0, 10);
  const lines = [whole ? `${app}: erased from this computer on ${day}. What is left elsewhere, to do by hand:` : `${app}: taken off this computer on ${day}, NOT all its data erased here. What is left, to do by hand:`, "", ...left.map((l) => `[ ] ${l}`), "",
    "A former backup put back brings the data back with it: erase it again then.", "Once all is done, delete this file."];
  // Told by a path from the home folder, so that the list can be shown to someone.
  writeFileSync(file, lines.join("\n").replaceAll(homedir(), "~") + "\n", { encoding: "utf8", mode: 0o600 });
  return file;
}
