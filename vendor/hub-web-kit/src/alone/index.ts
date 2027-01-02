// The commands of an app that lives alone (ADR-2026-12-25-kit-alone), which its tools/app.mjs runs:
//
//   node tools/app.mjs status
//   node tools/app.mjs open | stop | copy [--daily]
//   node tools/app.mjs restore [<copy>] [--apply]
//   node tools/app.mjs place [here | network | cloudflare | server | key] [--at <https address>] [--name <your name>] [--from <copy>] [--apply | --rehearse]
//   node tools/app.mjs update [--apply [--expect <commit>]]
//   node tools/app.mjs uninstall [--erase-data <app> | --erase-everywhere <app>] [--apply]
//   node tools/app.mjs link --hub <hub folder> [--apply] | unlink [--apply]
//   node tools/app.mjs rescue [<name or id>] [--at <https address>] [--apply]
//   node tools/app.mjs access [me | phone | private | internet | key] [--at <https address>] [--name <your name>] [--apply]
//
// Exit 0 done, 1 failed, 2 refused with nothing changed (the lifecycle contract's codes).
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { execFile, type Exec } from "../ai/node.ts";
import { OpeningRefused } from "../opening/state.ts";
import { access, accessLine, ownerKeyOf, withdraw } from "./access.ts";
import { apartOf, isPackage, putApart } from "./apart.ts";
import { hereOf, readConfig, readLink, Refused, writeLink, type AloneConfig } from "./config.ts";
import { closeCopies, copiesOf, copyFolder, copyStore, dailyCopy, folderCopiesOf, proveCopy, readMarks } from "./copies.ts";
import { placesOf } from "./everywhere.ts";
import { filesBeside, keptData, register, uninstall } from "./uninstall.ts";
import { closeData } from "./private.ts";
import { copyFromPlace, firstStart, place, readPlace, restore, type PlaceContext } from "./place.ts";
import { rescue } from "./rescue.ts";
import { beginAsked, endAsked, faultOf, VersionMoved } from "./progress.ts";
import { Hub, sameFolder } from "./hub.ts";
import { Tailscale, type Resolve } from "./tailscale.ts";
import { answering, openServer, ownProcess, startedFrom, stopServer } from "./server.ts";
import { sayChoice } from "./signed.ts";
import { applyUpdate, planUpdate, readJournal, recover } from "./update.ts";

export interface AloneOptions {
  exec?: Exec;
  platform?: string;
  /** Where the lines go: the console by default. */
  say?: (line: string) => void;
  /** Opens a page; the app window of Edge under Windows, else the default browser. */
  show?: (url: string) => void;
  /** Shows a failure to someone who clicked an icon (--icon): a message box under Windows. */
  alert?: (text: string) => void;
  waitMs?: number;
  /** The addresses a name leads to: the system's own answer by default. */
  resolve?: Resolve;
  /** How long a new address on the internet is waited for: a minute by default. */
  addressWaitMs?: number;
}

const USAGE = "status | open [--no-window] | stop | copy [--daily] | restore [<copy>] [--apply] | place [here|network|cloudflare|server|key] [--at <https address>] [--name <your name>] [--from <copy>] [--apply|--rehearse] | update [--apply [--expect <commit>]] | uninstall [--erase-data <app> | --erase-everywhere <app>] [--apply] | link --hub <folder> [--apply] | unlink [--apply] | access [me|phone|private|internet|key] [--at <https address>] [--name <your name>] [--apply] | rescue [<name or id>] [--at <https address>] [--apply]";

/* v8 ignore start: real windows, opened by hand only */
function showPage(url: string): void {
  const quiet = { detached: true, stdio: "ignore", windowsHide: true } as const;
  if (process.platform === "win32") {
    const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].map((d) => join(d ?? "", "Microsoft", "Edge", "Application", "msedge.exe")).find((p) => existsSync(p));
    spawn(edge ?? "explorer.exe", [edge ? `--app=${url}` : url], quiet).on("error", () => {}).unref();
  } else spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], quiet).on("error", () => {}).unref();
}
function alertBox(text: string): void {
  if (process.platform !== "win32") return;
  const box = "Add-Type -AssemblyName PresentationFramework; [void][Windows.MessageBox]::Show($env:APP_ALERT)";
  spawn("powershell.exe", ["-NoProfile", "-Command", box], { stdio: "ignore", windowsHide: true, env: { ...process.env, APP_ALERT: text } }).on("error", () => {});
}
/* v8 ignore stop */

/** Runs one command for the app in root; answers its exit code. */
export async function runAlone(root: string, argv: readonly string[], options: AloneOptions = {}): Promise<number> {
  const { exec = execFile, platform = process.platform, say = console.log, show = showPage, alert = alertBox, waitMs, addressWaitMs, resolve: resolveName } = options;
  let icon = false;
  // An update the app's page asked for: the page reads how it ended (./progress.ts).
  let asked: AloneConfig | null = null;
  try {
    let parsed;
    try {
      parsed = parseArgs({
        args: [...argv],
        allowPositionals: true,
        options: { apply: { type: "boolean" }, "no-window": { type: "boolean" }, icon: { type: "boolean" }, port: { type: "string" }, hub: { type: "string" }, machine: { type: "string" }, at: { type: "string" }, name: { type: "string" }, from: { type: "string" }, daily: { type: "boolean" }, "erase-data": { type: "string" }, "erase-everywhere": { type: "string" }, rehearse: { type: "boolean" }, expect: { type: "string" }, gone: { type: "boolean" } },
      });
    } catch (e) {
      throw new Refused(`${(e as Error).message} (${USAGE})`);
    }
    const { values: v, positionals } = parsed;
    icon = v.icon === true;
    const command = positionals[0] ?? "status";
    const run = commands[command];
    if (!run || positionals.length > (["access", "place", "restore", "rescue"].includes(command) ? 2 : 1)) throw new Refused(`unknown command: ${positionals.join(" ")} (${USAGE})`);
    const port = v.port === undefined ? undefined : Number(v.port);
    let cfg = readConfig(root, port);
    if (!["status", "stop", "uninstall"].includes(command) && (await setApart(cfg, command === "open", exec, platform, (l) => say(`${cfg.app}: ${l}`)))) cfg = readConfig(root, port);
    if (command === "update" && v.apply && v.expect !== undefined) {
      asked = cfg;
      beginAsked(root);
    }
    const link = readLink(root);
    const ctx: Context = {
      cfg, exec, platform, show, say: (l) => say(`${cfg.app}: ${l}`), waitMs, addressWaitMs, resolveName,
      hub: link ? new Hub(link, exec, platform) : null,
      apply: v.apply === true, window: v["no-window"] !== true, hubFolder: v.hub, machine: v.machine, what: positionals[1], at: v.at, name: v.name,
      from: v.from, daily: v.daily === true, erase: v["erase-everywhere"] ?? v["erase-data"], everywhere: v["erase-everywhere"] !== undefined, rehearse: v.rehearse === true, expect: v.expect, gone: v.gone === true,
    };
    if (command !== "status" && (await recover(cfg, ctx))) {
      ctx.say("the version from before the update is back");
      if (!asked) endAsked(root, "back", "cut");
    }
    for (const line of closeData(cfg)) ctx.say(`the data may be readable by others: ${line}`);
    const open = closeCopies(cfg);
    if (open) ctx.say(`the copies of the data in ${cfg.copies} may be readable by others: ${open}`);
    await run(ctx);
    return 0;
  } catch (e) {
    const text = (e as Error).message;
    const refused = e instanceof Refused || e instanceof OpeningRefused;
    say(`${refused ? "refused" : "error"}: ${text}`);
    // What ended after a change was already written (update, below): this is a stop before any.
    if (asked) endAsked(root, "refused", faultOf(e), text);
    // The page that asked hears nothing when no server is left to answer it.
    if (icon || (asked && (await answering(asked)) !== "app")) alert(text);
    return refused ? 2 : 1;
  }
}

/** Whether someone left a file in the data bucket. */
const inBucket = (root: string) => existsSync(join(root, "data", "bucket")) && readdirSync(join(root, "data", "bucket"), { recursive: true, withFileTypes: true }).some((e) => e.isFile());

/** A package's data out of its folder (./apart.ts); what the folder holds moves at an opening alone. True when it is done. */
async function setApart(cfg: AloneConfig, move: boolean, exec: Exec, platform: string, say: (line: string) => void): Promise<boolean> {
  if (!isPackage(cfg.root, cfg.app)) return false;
  const holds = !cfg.apart && (existsSync(cfg.store) || filesBeside(cfg).length > 0 || inBucket(cfg.root));
  if (holds && !move) return false;
  if (!cfg.apart && !existsSync(apartOf(cfg.app)) && (await answering(cfg)) === "app" && !(await stopServer(cfg, exec, platform))) {
    say(`its data stays in ${join(cfg.root, "data")} while it runs from elsewhere: stop it, then open it again`);
    return false;
  }
  const { done, why, left } = putApart(cfg.root, apartOf(cfg.app), holds);
  if (done === "moved") say(`its data is now in ${apartOf(cfg.app)}: deleting this folder leaves it`);
  if (left) say(`a former copy of it could not be erased, and is in ${left}`);
  if (done === "kept") say(`ITS DATA IS IN THIS FOLDER, and goes with it: ${why}`);
  return done !== "kept";
}

interface Context {
  cfg: AloneConfig;
  hub: Hub | null;
  exec: Exec;
  platform: string;
  show: (url: string) => void;
  say: (line: string) => void;
  waitMs: number | undefined;
  resolveName: Resolve | undefined;
  addressWaitMs: number | undefined;
  apply: boolean;
  window: boolean;
  hubFolder: string | undefined;
  machine: string | undefined;
  /** access, place, restore: what is asked, the address, the owner's name. */
  what: string | undefined;
  at: string | undefined;
  name: string | undefined;
  from: string | undefined;
  daily: boolean;
  erase: string | undefined;
  everywhere: boolean;
  rehearse: boolean;
  gone: boolean;
  /** update: the only version to take, the one the person saw in the app's page. */
  expect: string | undefined;
}

const placeOf = (c: Context): PlaceContext => ({ cfg: c.cfg, exec: c.exec, platform: c.platform, say: c.say, waitMs: c.waitMs, addressWaitMs: c.addressWaitMs, apply: c.apply, linked: c.hub !== null, stop: () => stopAll(c) });

const dataOf = (cfg: AloneConfig) => cfg.folder ?? cfg.store;

/** Stops the app however it was started here: by this folder, or by the hub it is linked to. */
async function stopAll({ cfg, hub, exec, platform }: Context): Promise<boolean> {
  let stopped = await stopServer(cfg, exec, platform);
  if (hub?.there && (await answering(cfg)) === "app") stopped = (await hub.stop(cfg.app)).code === 0 || stopped;
  return stopped;
}

async function open(c: Context): Promise<void> {
  const { cfg, hub, say } = c;
  const { place: at, origin } = readPlace(cfg);
  // One set of data: the one here is what the app left with.
  if (at !== "here") {
    say(`lives at ${origin}`);
    return c.window ? c.show(`${origin}/`) : undefined;
  }
  try {
    const copy = dailyCopy(cfg);
    if (copy) say(`the day's copy of the data: ${copy}`);
    if (proveCopy(cfg)) say("the copy was restored apart, and is whole");
  } catch (e) {
    say(`NO COPY today: ${(e as Error).message}`);
  }
  if (hub) {
    // Opened to others, the page asks who one is: its window is ours, with a key.
    const signedIn = c.window && (await ownerKeyOf(cfg)) !== null;
    const r = hub.there ? await hub.launch(cfg.app, c.window && !signedIn) : null;
    if (r?.code === 0) {
      say("opened by the hub");
      return signedIn ? showApp(c) : undefined;
    }
    say(`the hub did not open it (${r ? (r.out || r.err).trim().split(/\r?\n/).pop() : `no hub.ps1 in ${hub.link.hub}`}): opened alone`);
  }
  let who = await answering(cfg);
  // Another version's folder, on the same data: this one takes over.
  if (who === "app" && !hub && startedFrom(cfg) !== cfg.root && (await stopServer(cfg, c.exec, c.platform))) who = await answering(cfg);
  // Another command may have started one meanwhile: whose it is, is asked of that one too.
  if (who === "none") who = await openServer(cfg, c.exec, c.platform, c.waitMs);
  if (who === "other") throw new Refused(`another program uses port ${cfg.port}`);
  if (who === "app" && !hub && !(await ownProcess(cfg, c.exec, c.platform))) {
    throw new Refused(`${cfg.app} already runs on port ${cfg.port}, started from another folder or by hand: its data may not be this folder's. Stop it first.`);
  }
  say(`${hereOf(cfg, c.platform)}/`);
  if (c.window) await showApp(c);
}

/** The app's window; the holder of this computer enters without a passkey when the app asks for one. */
async function showApp({ cfg, show, platform }: Context): Promise<void> {
  const key = await ownerKeyOf(cfg);
  show(`${hereOf(cfg, platform)}/${key ? `#key=${key}` : ""}`);
}

const commands: Record<string, (c: Context) => Promise<void>> = {
  open,

  async status({ cfg, hub, exec, say, platform }) {
    const at = await exec("git", ["log", "-1", "--format=%h %cs"], { cwd: cfg.root });
    say(`version ${at.code === 0 ? at.out.trim() : "unknown (not a git clone)"}, in ${cfg.root}`);
    say(hub ? `linked to the hub in ${hub.link.hub}${hub.there ? "" : " (which is not there)"}` : "alone");
    const who = await answering(cfg);
    say(who === "app" ? `running on ${hereOf(cfg, platform)}/` : who === "other" ? `stopped, and another program uses port ${cfg.port}` : "stopped");
    const { place: where, origin } = readPlace(cfg);
    if (where !== "here") say(`lives on ${where === "server" ? "your server" : "Cloudflare"}, at ${origin}: the data here is what it left with`);
    const opened = where === "here" ? await accessLine(cfg) : null;
    if (opened) say(opened);
    const copies = cfg.folder ? folderCopiesOf(cfg) : copiesOf(cfg);
    if (cfg.folder ?? cfg.apart) say(`its data in ${cfg.folder ?? cfg.apart}`);
    say(copies[0] ? `${copies.length} copies of the data, the last ${join(cfg.copies, copies[0])}` : "no copy of the data yet");
    const { proven } = readMarks(cfg);
    if (copies[0]) say(proven ? `a copy was restored apart and found whole on ${proven.at.slice(0, 10)}` : "no copy was restored apart yet: the next opening does it");
    if (!existsSync(cfg.store)) for (const k of keptData(cfg.app)) say(`data kept when the app was taken off: restore "${k}"`);
  },

  async access({ cfg, exec, platform, resolveName, say, what, at, name, apply }) {
    const { place: where, origin } = readPlace(cfg);
    if (where !== "here") throw new Refused(`the app lives at ${origin}: who comes in is set on its page there`);
    await access(cfg, { what, origin: at, name, apply }, new Tailscale(cfg, exec, platform, resolveName), say);
    if (what === "phone" && apply && (await answering(cfg)) !== "app") say("the app is stopped: start it (node tools/app.mjs open), then use the link");
  },

  async rescue({ cfg, platform, say, what, at, apply }) {
    const { place: where, origin } = readPlace(cfg);
    if (where !== "here") throw new Refused(`the app lives at ${origin}: its accounts are there, not in this folder`);
    await rescue(cfg, { who: what, at, apply, here: hereOf(cfg, platform) }, say);
  },

  async place(c) {
    const { cfg, exec, platform, resolveName, say, what, at, name, apply, from, rehearse, gone } = c;
    const tailscale = new Tailscale(cfg, exec, platform, resolveName);
    if (what !== "network") {
      const { place: before } = readPlace(cfg);
      await place(placeOf(c), { what, at, name, from, gone, rehearse });
      if (before === "here" && readPlace(cfg).place !== "here") await withdraw(tailscale, say);
      return;
    }
    // The app stays here: only who reaches it changes.
    const now = readPlace(cfg);
    if (now.place !== "here") throw new Refused(`the app lives at ${now.origin}: bring it back first (place here)`);
    if (rehearse) throw new Refused("--rehearse is for cloudflare alone");
    await firstStart(placeOf(c));
    await access(cfg, { what: "private", origin: at, name, apply }, tailscale, say);
  },

  async restore(c) {
    const ran = (await answering(c.cfg)) === "app";
    try {
      await restore(placeOf(c), c.what);
    } finally {
      if (ran && c.apply && readPlace(c.cfg).place === "here" && (await answering(c.cfg)) === "none") await open({ ...c, window: false });
    }
  },

  async stop(c) {
    c.say((await stopAll(c)) ? "stopped" : "nothing to stop");
  },

  async copy(c) {
    const { cfg, say } = c;
    const brought = await copyFromPlace(placeOf(c));
    if (brought) return say(`the data at ${readPlace(cfg).origin}, copied here: ${brought}`);
    if (c.daily) {
      say(dailyCopy(cfg) ?? "the day's copy is already made");
      if (proveCopy(cfg)) say("the copy was restored apart, and is whole");
      return;
    }
    say([copyStore(cfg), copyFolder(cfg)].filter(Boolean).join(" and ") || "no data yet, nothing to copy");
  },

  async update(c) {
    const { cfg, say } = c;
    const end: typeof endAsked = (...said) => { if (c.expect !== undefined && c.apply) endAsked(...said); };
    const plan = await planUpdate(cfg, c.exec);
    for (const line of sayChoice(plan.choice, plan.from)) say(line);
    if (c.expect !== undefined && c.expect !== plan.to) throw new VersionMoved(`the published version is now ${plan.to.slice(0, 7)}, not ${c.expect.slice(0, 7)}: nothing was changed`);
    if (plan.from === plan.to && !plan.kit) {
      end(cfg.root, "done");
      return say(`${plan.choice.waiting ? "nothing to take" : "already up to date"} (${plan.from.slice(0, 7)})`);
    }
    say(`${plan.from.slice(0, 7)} -> ${plan.to.slice(0, 7)}`);
    for (const line of plan.news) say(`  ${line}`);
    if (plan.kit) say(`  the kit at ${plan.kit.slice(0, 7)}`);
    if (!c.apply) return say("a plan only: --apply copies the data, updates, checks, and goes back if it fails");
    const ran = (await answering(cfg)) === "app";
    await stopAll(c);
    let failed: unknown;
    try {
      const { copies } = await applyUpdate(cfg, plan, c);
      say(`updated; the data from before: ${copies.join(" and ") || "none"}`);
      end(cfg.root, "done");
    } catch (e) {
      failed = e;
      const why = ((e as Error).cause as Error | undefined)?.message ?? (e as Error).message;
      end(cfg.root, readJournal(cfg) ? "stuck" : e instanceof Refused ? "refused" : "back", faultOf(e), why);
    }
    if (ran && !readJournal(cfg)) {
      try {
        await open({ ...c, window: false });
      } catch (e) {
        if (!failed) throw e; // what stopped the update is what its reader needs
      }
    }
    if (failed) throw failed;
    const { place: where } = readPlace(cfg);
    if (where !== "here") say(`updated here; to send it where the app lives: place ${where} --apply`);
  },

  // For install.ps1: exit 0 when the line is there, 2 when it is to write.
  async register({ cfg, exec, platform, say, apply }) {
    if (platform !== "win32") return say("only Windows keeps a list of apps");
    const changed = await register(cfg, exec, apply);
    if (changed && !apply) throw new Refused("not in Windows' list of apps yet: --apply writes it");
    say("in Windows' list of apps: its « Désinstaller » keeps the data");
  },

  async uninstall(c) {
    const { cfg, exec, platform, say, apply, erase } = c;
    const { place: where, origin } = readPlace(cfg);
    if (where !== "here") throw new Refused(`the app lives at ${origin}: place here --apply first, or its way back goes with this folder`);
    const everywhere = c.everywhere && erase === cfg.app ? await placesOf(cfg, c.hub) : null;
    await uninstall({ cfg, exec, platform, say, apply, erase, everywhere, tailscale: new Tailscale(cfg, exec, platform, c.resolveName), stop: () => stopAll(c), unlink: c.hub ? () => commands.unlink!(c) : null });
  },

  async link(c) {
    const { cfg, say } = c;
    if (readPlace(cfg).place !== "here") throw new Refused("the app does not live on this computer: place here --apply first");
    const folder = c.hubFolder ?? c.hub?.link.hub ?? process.env.HUB_ROOT;
    if (!folder) throw new Refused("say where the hub is: link --hub <hub folder>");
    const machine = c.machine ?? c.hub?.link.machine;
    const hub = new Hub({ hub: resolve(folder), ...(machine ? { machine } : {}) }, c.exec, c.platform);
    if (!hub.there) throw new Refused(`no hub.ps1 in ${hub.link.hub}`);
    const known = await hub.folderOf(cfg.app);
    // Two folders are two sets of data: the choice is a person's.
    if (known && !sameFolder(known, cfg.root)) throw new Refused(`the hub already opens ${cfg.app} from ${known}, which has its own data. Take that one off first, or keep using it.`);
    if (hub.lacks) throw new Refused(`the hub in ${hub.link.hub} does not know this computer yet. Write ${hub.lacks} there, with { "config_version": 1, "apps": {} }, then link again.`);
    if (!c.apply) return say(`${known ? "already in the hub" : `would add this folder to the hub in ${hub.link.hub}`}; the data stays in ${dataOf(cfg)}. --apply does it`);
    if (!known) await hub.add(cfg);
    await stopServer(cfg, c.exec, c.platform); // started alone: the next opening is the hub's
    writeLink(cfg.root, hub.link);
    say(`linked to the hub in ${hub.link.hub}; the data stays in ${dataOf(cfg)}`);
  },

  async unlink(c) {
    const { cfg, hub, say } = c;
    if (!hub) return say("not linked to a hub: nothing to do");
    const known = hub.there ? await hub.folderOf(cfg.app) : null;
    const ours = known !== null && sameFolder(known, cfg.root);
    if (!c.apply) return say(`would take this folder off the hub in ${hub.link.hub}; the data stays in ${dataOf(cfg)}. --apply does it`);
    if (ours) {
      await stopAll(c);
      await hub.remove(cfg.app);
    }
    writeLink(cfg.root, null);
    say(`${ours ? "taken off the hub" : "the hub no longer had this folder"}; the app lives alone, its data stays in ${dataOf(cfg)}`);
  },
};
