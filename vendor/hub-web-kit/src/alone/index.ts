// The commands of an app that lives alone (hub-apps ADR-2026-12-25-kit-alone), which its tools/app.mjs runs:
//
//   node tools/app.mjs status
//   node tools/app.mjs open | stop | copy
//   node tools/app.mjs update [--apply]
//   node tools/app.mjs link --hub <hub-apps folder> [--apply] | unlink [--apply]
//   node tools/app.mjs access [me | private | internet | key] [--at <https address>] [--name <your name>] [--apply]
//
// Exit 0 done, 1 failed, 2 refused with nothing changed (the lifecycle contract's codes).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { execFile, type Exec } from "../ai/node.ts";
import { OpeningRefused } from "../opening/state.ts";
import { access, accessLine, ownerKeyOf } from "./access.ts";
import { readConfig, readLink, Refused, writeLink, type AloneConfig } from "./config.ts";
import { closeCopies, copiesOf, copyFolder, copyStore, dailyCopy, folderCopiesOf } from "./copies.ts";
import { closeData } from "./private.ts";
import { Hub, sameFolder } from "./hub.ts";
import { answering, ownProcess, startServer, stopServer } from "./server.ts";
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
}

const USAGE = "status | open [--no-window] | stop | copy | update [--apply] | link --hub <folder> [--apply] | unlink [--apply] | access [me|private|internet|key] [--at <https address>] [--name <your name>] [--apply]";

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
  const { exec = execFile, platform = process.platform, say = console.log, show = showPage, alert = alertBox, waitMs } = options;
  let icon = false;
  try {
    let parsed;
    try {
      parsed = parseArgs({
        args: [...argv],
        allowPositionals: true,
        options: { apply: { type: "boolean" }, "no-window": { type: "boolean" }, icon: { type: "boolean" }, port: { type: "string" }, hub: { type: "string" }, machine: { type: "string" }, at: { type: "string" }, name: { type: "string" } },
      });
    } catch (e) {
      throw new Refused(`${(e as Error).message} (${USAGE})`);
    }
    const { values: v, positionals } = parsed;
    icon = v.icon === true;
    const command = positionals[0] ?? "status";
    const run = commands[command];
    if (!run || positionals.length > (command === "access" ? 2 : 1)) throw new Refused(`unknown command: ${positionals.join(" ")} (${USAGE})`);
    const cfg = readConfig(root, v.port === undefined ? undefined : Number(v.port));
    const link = readLink(root);
    const ctx: Context = {
      cfg, exec, platform, show, say: (l) => say(`${cfg.app}: ${l}`), waitMs,
      hub: link ? new Hub(link, exec, platform) : null,
      apply: v.apply === true, window: v["no-window"] !== true, hubFolder: v.hub, machine: v.machine, what: positionals[1], at: v.at, name: v.name,
    };
    if (command !== "status" && (await recover(cfg, ctx))) ctx.say("the version from before the update is back");
    for (const line of closeData(cfg)) ctx.say(`the data may be readable by others: ${line}`);
    const open = closeCopies(cfg);
    if (open) ctx.say(`the copies of the data in ${cfg.copies} may be readable by others: ${open}`);
    await run(ctx);
    return 0;
  } catch (e) {
    const text = (e as Error).message;
    const refused = e instanceof Refused || e instanceof OpeningRefused;
    say(`${refused ? "refused" : "error"}: ${text}`);
    if (icon) alert(text);
    return refused ? 2 : 1;
  }
}

interface Context {
  cfg: AloneConfig;
  hub: Hub | null;
  exec: Exec;
  platform: string;
  show: (url: string) => void;
  say: (line: string) => void;
  waitMs: number | undefined;
  apply: boolean;
  window: boolean;
  hubFolder: string | undefined;
  machine: string | undefined;
  /** access: what is asked, the address, the owner's name. */
  what: string | undefined;
  at: string | undefined;
  name: string | undefined;
}

const dataOf = (cfg: AloneConfig) => cfg.folder ?? cfg.store;

/** Stops the app however it was started here: by this folder, or by the hub it is linked to. */
async function stopAll({ cfg, hub, exec, platform }: Context): Promise<boolean> {
  let stopped = await stopServer(cfg, exec, platform);
  if (hub?.there && (await answering(cfg)) === "app") stopped = (await hub.stop(cfg.app)).code === 0 || stopped;
  return stopped;
}

async function open(c: Context): Promise<void> {
  const { cfg, hub, say } = c;
  try {
    const copy = dailyCopy(cfg);
    if (copy) say(`the day's copy of the data: ${copy}`);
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
  const who = await answering(cfg);
  if (who === "other") throw new Refused(`another program uses port ${cfg.port}`);
  if (who === "none") {
    await stopServer(cfg, c.exec, c.platform); // one that no longer answers
    await startServer(cfg, c.waitMs);
  } else if (!hub && !(await ownProcess(cfg, c.exec, c.platform))) {
    throw new Refused(`${cfg.app} already runs on port ${cfg.port}, started from another folder or by hand: its data may not be this folder's. Stop it first.`);
  }
  say(`http://127.0.0.1:${cfg.port}/`);
  if (c.window) await showApp(c);
}

/** The app's window; the holder of this computer enters without a passkey when the app asks for one. */
async function showApp({ cfg, show }: Context): Promise<void> {
  const key = await ownerKeyOf(cfg);
  show(`http://127.0.0.1:${cfg.port}/${key ? `#key=${key}` : ""}`);
}

const commands: Record<string, (c: Context) => Promise<void>> = {
  open,

  async status({ cfg, hub, exec, say }) {
    const at = await exec("git", ["log", "-1", "--format=%h %cs"], { cwd: cfg.root });
    say(`version ${at.code === 0 ? at.out.trim() : "unknown (not a git clone)"}, in ${cfg.root}`);
    say(hub ? `linked to the hub in ${hub.link.hub}${hub.there ? "" : " (which is not there)"}` : "alone");
    const who = await answering(cfg);
    say(who === "app" ? `running on http://127.0.0.1:${cfg.port}/` : who === "other" ? `stopped, and another program uses port ${cfg.port}` : "stopped");
    const opened = await accessLine(cfg);
    if (opened) say(opened);
    const copies = cfg.folder ? folderCopiesOf(cfg) : copiesOf(cfg);
    if (cfg.folder) say(`its data in ${cfg.folder}`);
    say(copies[0] ? `${copies.length} copies of the data, the last ${join(cfg.copies, copies[0])}` : "no copy of the data yet");
  },

  access: ({ cfg, say, what, at, name, apply }) => access(cfg, { what, origin: at, name, apply }, say),

  async stop(c) {
    c.say((await stopAll(c)) ? "stopped" : "nothing to stop");
  },

  async copy({ cfg, say }) {
    say([copyStore(cfg), copyFolder(cfg)].filter(Boolean).join(" and ") || "no data yet, nothing to copy");
  },

  async update(c) {
    const { cfg, say } = c;
    const plan = await planUpdate(cfg, c.exec);
    if (plan.from === plan.to && !plan.kit) return say(`already up to date (${plan.from.slice(0, 7)})`);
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
    } catch (e) {
      failed = e;
    }
    if (ran && !readJournal(cfg)) {
      try {
        await open({ ...c, window: false });
      } catch (e) {
        if (!failed) throw e; // what stopped the update is what its reader needs
      }
    }
    if (failed) throw failed;
  },

  async link(c) {
    const { cfg, say } = c;
    const folder = c.hubFolder ?? c.hub?.link.hub ?? process.env.HUB_ROOT;
    if (!folder) throw new Refused("say where the hub is: link --hub <hub-apps folder>");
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
