// The app taken off this computer (ADR-2026-12-26-kit-uninstall): its folder, its icons, its line in Windows'
// list of apps, its entry in the hub. Its data is kept, checked, before anything goes, unless its erasure is asked by name.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { Exec } from "../ai/node.ts";
import { withdraw } from "./access.ts";
import { brainHome } from "./apart.ts";
import { Refused, rootMark, type AloneConfig } from "./config.ts";
import { copyStoreTo } from "./copies.ts";
import { contentOfFile, differences } from "./dump.ts";
import { eraseHere, leaveList, type Everywhere } from "./everywhere.ts";
import { answering } from "./server.ts";
import type { Tailscale } from "./tailscale.ts";

/** What is under data/ and is no data: this copy's own marks, and what the kit makes again. */
const MARKS = new Set(["alone.json", "bucket", "kit", "kit-replaced", "kit.json", "place", "pnpm-lock.before", "server.json", "server.lock", "server.log", "server.log.1", "update-asked.json", "update.json", "update.log"]);

/** Where the data of the apps taken off is kept. */
export const keptOf = (app: string): string => join(brainHome(), "app-data-kept", app);

/** The data kept by former uninstallations, newest first. */
export const keptData = (app: string): string[] => (existsSync(keptOf(app)) ? readdirSync(keptOf(app)).filter((n) => existsSync(join(keptOf(app), n, "kept.json"))).sort().reverse().map((n) => join(keptOf(app), n)) : []);

const sums = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The files of data/ beside the store, their paths with /. A link is not followed: what it names is elsewhere, and stays. */
export function filesBeside(cfg: AloneConfig): string[] {
  const data = join(cfg.root, "data"), store = cfg.store.slice(data.length + 1).replaceAll("\\", "/");
  const out: string[] = [];
  const walk = (under: string) => {
    for (const name of readdirSync(join(data, under)).sort()) {
      const rel = under ? `${under}/${name}` : name;
      if ((!under && MARKS.has(name)) || [store, `${store}-wal`, `${store}-shm`].includes(rel)) continue;
      const is = lstatSync(join(data, rel));
      if (is.isDirectory()) walk(rel);
      else if (is.isFile()) out.push(rel);
    }
  };
  if (existsSync(data)) walk("");
  return out;
}

/**
 * Where links lead out of what is erased: the app's folder, its data/, and `erased`, the other places that go. A link is erased,
 * never what it names, and a place that is itself a link erases nothing of what is behind it.
 */
export function linkedData(cfg: AloneConfig, erased: string[]): string[] {
  const data = join(cfg.root, "data"), found = new Set<string>();
  const isLink = (at: string) => lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  const real = (at: string) => {
    try {
      return realpathSync(at);
    } catch {
      return null; // it leads nowhere
    }
  };
  const note = (at: string) => { const to = real(at); if (to) found.add(to); };
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (dir === data && MARKS.has(e.name)) continue;
      if (e.isSymbolicLink()) note(join(dir, e.name));
      else if (e.isDirectory()) walk(join(dir, e.name));
    }
  };
  if (isLink(cfg.root)) note(cfg.root);
  for (const place of new Set([data, ...erased])) {
    if (isLink(place)) note(place);
    else if (existsSync(place)) walk(place);
  }
  const gone = [cfg.root, ...erased].filter((p) => !isLink(p)).map(real);
  return [...found].filter((l) => !gone.some((g) => g !== null && (l + sep).startsWith(g + sep)));
}

/** Keeps the data outside the app's folder, and checks it there; null when there is none. */
function keepData(cfg: AloneConfig, now: Date): string | null {
  const beside = filesBeside(cfg);
  if (!existsSync(cfg.store) && !beside.length) return null;
  const to = join(keptOf(cfg.app), now.toISOString().replace(/[:.]/g, "")), part = `${to}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(join(part, "data"), { recursive: true, mode: 0o700 });
  try {
    if (existsSync(cfg.store)) {
      const store = join(part, "store.db");
      copyStoreTo(cfg.store, store);
      const lost = differences(contentOfFile(cfg.store), contentOfFile(store));
      if (lost.length) throw new Error(`the copy is not the store: ${lost.join(", ")}`);
    }
    const files: Record<string, string> = {};
    for (const rel of beside) {
      const from = join(cfg.root, "data", rel), at = join(part, "data", rel);
      mkdirSync(dirname(at), { recursive: true });
      copyFileSync(from, at);
      files[rel] = sums(from);
      if (sums(at) !== files[rel]) throw new Error(`${rel} was not copied whole`);
    }
    writeFileSync(join(part, "kept.json"), JSON.stringify({ app: cfg.app, from: cfg.root, at: now.toISOString(), files }, null, 2) + "\n", "utf8");
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw new Error(`the data could not be kept, nothing was taken off: ${(e as Error).message}`, { cause: e });
  }
  renameSync(part, to);
  return to;
}

/** Work that exists nowhere else: a person's changes, commits or branches in this folder. */
async function ownWork(cfg: AloneConfig, exec: Exec): Promise<string | null> {
  if (!existsSync(join(cfg.root, ".git"))) return null;
  const ask = async (...a: string[]) => {
    const r = await exec("git", a, { cwd: cfg.root });
    if (r.code !== 0) throw new Refused(`git cannot say whether this folder holds work of yours (${(r.err || r.out).trim().split(/\r?\n/)[0]}): not taken off`);
    return r.out.trim();
  };
  const changed = await ask("status", "--porcelain");
  if (changed) return `files changed or added here: ${changed.split(/\r?\n/).slice(0, 5).map((l) => l.trim()).join(", ")}`;
  if (await ask("log", "--oneline", "-1", "HEAD", "--branches", "--not", "--remotes")) return "commits that were never sent";
  if (await ask("stash", "list")) return "changes put aside (git stash)";
  if (!lstatSync(join(cfg.root, ".git")).isDirectory()) return "a worktree of another folder: git worktree remove takes it off";
  if ((await ask("worktree", "list", "--porcelain")).split(/\r?\n/).filter((l) => l.startsWith("worktree ")).length > 1) return "other worktrees that need this one";
  return null;
}

/** The registry key of the app's line in Windows' list of apps: this folder's alone, so two folders are two lines. */
export const entryKey = (cfg: Pick<AloneConfig, "app" | "root">): string => `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\HubApp-${cfg.app}-${rootMark(cfg.root)}`;

/**
 * Writes the app's line in Windows' list of apps (Settings, « Applications installées »), for this account alone: its
 * « Désinstaller » runs the command below, which keeps the data. Answers false when the line is already right.
 */
export async function register(cfg: AloneConfig, exec: Exec, apply: boolean): Promise<boolean> {
  const tool = join(cfg.root, "tools", "app.mjs"), icon = join(cfg.root, "web", "icons", "app.ico");
  const { version } = JSON.parse(readFileSync(join(cfg.root, "package.json"), "utf8")) as { version?: string };
  const run = `"${process.execPath}" "${tool}" uninstall --apply`;
  const values: [string, "REG_SZ" | "REG_DWORD", string][] = [
    ["DisplayName", "REG_SZ", cfg.name], ["DisplayVersion", "REG_SZ", version ?? "0"], ["Publisher", "REG_SZ", "Hub d'apps"],
    ["InstallLocation", "REG_SZ", cfg.root], ["DisplayIcon", "REG_SZ", existsSync(icon) ? icon : process.execPath],
    // Its window stays, to be read.
    ["UninstallString", "REG_SZ", `cmd.exe /d /s /c "${run} & pause"`], ["QuietUninstallString", "REG_SZ", run],
    ["NoModify", "REG_DWORD", "0x1"], ["NoRepair", "REG_DWORD", "0x1"],
  ];
  const now = await exec("reg.exe", ["query", entryKey(cfg)], {});
  // reg.exe answers in the console's code page: an accent may be lost there, never the command.
  const plain = (s: string) => s.replace(/[^\x20-\x7e]/g, "?");
  const there = now.code === 0 ? now.out.split(/\r?\n/).map((l) => plain(l.trim())) : [];
  if (values.every(([n, type, v]) => there.some((l) => l.startsWith(`${n} `) && l.endsWith(`${type}    ${plain(v)}`)))) return false;
  if (apply) for (const [n, type, v] of values) {
    const r = await exec("reg.exe", ["add", entryKey(cfg), "/v", n, "/t", type, "/d", v, "/f"], {});
    if (r.code !== 0) throw new Error(`Windows did not take the app's line: ${(r.err || r.out).trim()}`);
  }
  return true;
}

/** The icons that open this folder's app, on the desktop and in the Start menu. */
async function iconsOf(cfg: AloneConfig, exec: Exec): Promise<{ icons: string[]; folders: string[] }> {
  const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')"], {});
  const [desktop, programs] = r.out.split(/\r?\n/).map((l) => l.trim());
  if (r.code !== 0 || !desktop || !programs) return { icons: [], folders: [] };
  // A shortcut holds its command line as UTF-16: only one that names this folder's tools/app.mjs is ours.
  const ours = Buffer.from(join(cfg.root, "tools", "app.mjs").toLowerCase(), "utf16le");
  const names = (file: string) => Buffer.from(readFileSync(file).toString("utf16le").toLowerCase(), "utf16le").includes(ours) || Buffer.from(readFileSync(file).subarray(1).toString("utf16le").toLowerCase(), "utf16le").includes(ours);
  const icons: string[] = [], folders = new Set<string>();
  const look = (dir: string, deeper: boolean) => {
    for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const path = join(dir, e.name);
      try {
        if (e.isDirectory() && deeper) look(path, false);
        else if (e.isFile() && e.name.toLowerCase().endsWith(".lnk") && names(path)) {
          icons.push(path);
          if (!deeper && dir !== desktop) folders.add(dir); // the app's own folder of the Start menu
        }
      } catch {
        // one this account cannot read is not ours
      }
    }
  };
  look(desktop, false);
  look(programs, true);
  return { icons, folders: [...folders] };
}

export interface UninstallContext {
  cfg: AloneConfig;
  exec: Exec;
  platform: string;
  say: (line: string) => void;
  apply: boolean;
  /** The app's name, typed: its data is erased too. */
  erase: string | undefined;
  /** Erased everywhere it can be from here (./everywhere.ts): the places, read before anything goes; null: this folder's data alone. */
  everywhere: Everywhere | null;
  stop: () => Promise<unknown>;
  /** Takes the folder off the hub it is linked to; null when there is none. */
  unlink: (() => Promise<void>) | null;
  tailscale: Tailscale;
}

export async function uninstall(c: UninstallContext, now = new Date()): Promise<void> {
  const { cfg, exec, platform, say, apply } = c;
  if (c.erase !== undefined && c.erase !== cfg.app) throw new Refused(`to erase the data too, name the app: --erase-data ${cfg.app}`);
  const work = await ownWork(cfg, exec);
  if (work) throw new Refused(`this folder holds ${work}. Send or put it away first; nothing was taken off`);
  const windows = platform === "win32";
  const { icons, folders } = windows ? await iconsOf(cfg, exec) : { icons: [], folders: [] };
  const beside = filesBeside(cfg).length;
  const data = existsSync(cfg.store) || beside > 0;
  // Named and never erased: a link may lead to what serves something else.
  const linked = c.erase ? linkedData(cfg, [cfg.copies, ...(cfg.apart ? [cfg.apart] : []), ...(c.everywhere?.here ?? []).map((h) => h.path)]) : [];
  const stays = [...linked.map((l) => `On this computer, ${l}: its data leads there by a link, and nothing there is erased. Delete it by hand if nothing else uses it.`), ...(c.everywhere?.stays ?? [])];
  say(`${apply ? "taking off" : "would take off"} ${cfg.root}`);
  for (const i of icons) say(`  the icon ${i}`);
  if (windows) say("  its line in Windows' list of apps");
  if (c.unlink) say("  its entry in the hub");
  const carried = await c.tailscale.carried().catch(() => "nothing");
  if (carried === "private") say("  its address on your private network, carried by Tailscale");
  if (carried === "internet") say("  its address on your private network, if Tailscale carries it; NOT the Funnel that leads to it from the internet, to close by hand (tailscale serve status shows it)");
  if (!data) say("  no data");
  else if (c.erase) say(`  ITS DATA, for good: ${existsSync(cfg.store) ? "the store" : "no store"}, ${beside} files beside it${existsSync(cfg.copies) ? `, and the copies in ${cfg.copies}` : ""}`);
  else if (cfg.apart) say(`  its data stays in ${cfg.apart}: any version of the app opened here finds it again`);
  else say(`  its data is kept: ${existsSync(cfg.store) ? "the store" : "no store"} and ${beside} files beside it, in ${keptOf(cfg.app)}${existsSync(cfg.copies) ? `; the copies stay in ${cfg.copies}` : ""}`);
  for (const h of c.everywhere?.here ?? []) say(`  ${h.path}: ${h.what}`);
  const folder = !c.everywhere && cfg.folder && existsSync(cfg.folder) ? cfg.folder : null;
  if (folder) say(`  not touched: its data in ${folder}`);
  if (!c.everywhere) for (const l of stays) say(`  not touched. ${l}`);
  if (c.everywhere && !apply) {
    say("NOT erased by this command, to do by hand (the list is left in a file):");
    for (const l of [...stays, ...c.everywhere.left]) say(`  [ ] ${l}`);
  }
  if (!apply) return say(`a plan only: --apply does it${data && !c.erase ? `; --erase-data ${cfg.app} erases the data too, --erase-everywhere ${cfg.app} its copies and backups here as well, and says what is left elsewhere` : ""}`);

  await c.stop();
  if ((await answering(cfg)) === "app") throw new Refused(`${cfg.app} still runs on port ${cfg.port}, started from elsewhere: stop it first`);
  const kept = c.erase || cfg.apart ? null : keepData(cfg, now);
  // Renamed first: Windows refuses it while a program holds a file there, and then nothing has gone.
  const leaving = join(dirname(cfg.root), `.${basename(cfg.root)}.removed-${now.getTime()}`);
  process.chdir(dirname(cfg.root));
  if (c.unlink) await c.unlink();
  try {
    renameSync(cfg.root, leaving);
  } catch (e) {
    throw new Error(`the folder is in use (a terminal, an editor, a window open there?): close it and start again.${kept ? ` The data is also in ${kept}` : ""} (${(e as Error).message})`, { cause: e });
  }
  await withdraw(c.tailscale, say);
  for (const i of icons) rmSync(i, { force: true });
  for (const f of folders) if (!readdirSync(f).length) rmdirSync(f);
  if (windows) await exec("reg.exe", ["delete", entryKey(cfg), "/f"], {});
  // Each one tried, and what could not go is told: « erased » is said of nothing that is still there.
  const own = c.erase ? [leaving, cfg.copies, ...(cfg.apart ? [cfg.apart] : [])] : [leaving];
  const still = eraseHere([...own.map((path) => ({ path, what: "" })), ...(c.everywhere?.here ?? [])]);
  if (c.everywhere) {
    const left = [...still, ...stays, ...c.everywhere.left];
    say(still.length ? "taken off, but NOT ALL its data is erased from this computer:"
      : stays.length ? "taken off. Some of its data may still be on this computer, to look at first, then what is left elsewhere:"
        : "taken off, its data erased from this computer. Left elsewhere, to do by hand:");
    for (const l of left) say(`  [ ] ${l}`);
    say(`this list is in ${leaveList(cfg.app, left, now, !still.length && !stays.length)}`);
    if (still.length) throw new Error(`${still.length} place(s) could not be erased: see the list`);
    return;
  }
  for (const l of still) say(c.erase ? `  [ ] ${l}` : l);
  if (c.erase && still.length) throw new Error("taken off, but NOT ALL its data is erased from this computer: see above");
  if (c.erase && (stays.length || folder)) return say("taken off. NOT all its data is erased: what was not touched is named above");
  say(kept ? `taken off. Its data is in ${kept}: installed again, node tools/app.mjs restore "${kept}" --apply puts it back` : `taken off${c.erase ? ", its data erased" : cfg.apart && data ? `. Its data is in ${cfg.apart}` : ""}`);
}
