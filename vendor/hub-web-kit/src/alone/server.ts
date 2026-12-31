// The app's server started and stopped from this folder. Its process is recorded in data/server.json; only a process
// whose command line names this folder's dist/server.js is ever stopped. An update opens the app again while its icon may
// be clicked: one start or stop at a time (inTurn), or the record of the server that answers is lost, and with it the
// right to stop it, to open it and to update it.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFile, type Exec } from "../ai/node.ts";
import { Refused, type AloneConfig } from "./config.ts";

const LOG_MAX = 1_000_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const entryOf = (cfg: Pick<AloneConfig, "root">) => join(cfg.root, "dist", "server.js");
const recordOf = (cfg: AloneConfig) => join(cfg.root, "data", "server.json");
export const logOf = (cfg: AloneConfig) => join(cfg.root, "data", "server.log");

/** What answers on the app's port: this app, something else, or nothing. */
export async function answering(cfg: AloneConfig): Promise<"app" | "other" | "none"> {
  try {
    const r = await fetch(`http://127.0.0.1:${cfg.port}/api/health`, { signal: AbortSignal.timeout(3000) });
    const said = (await r.json().catch(() => null)) as { app?: unknown } | null;
    return r.ok && said?.app === cfg.app ? "app" : "other";
  } catch (e) {
    return (e as Error).name === "TimeoutError" ? "other" : "none";
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The folder the recorded server was started from: this one, or another version's that shares its data (./apart.ts). */
export function startedFrom(cfg: AloneConfig): string {
  try {
    const { root } = JSON.parse(readFileSync(recordOf(cfg), "utf8")) as { root?: unknown };
    return cfg.apart && typeof root === "string" ? root : cfg.root;
  } catch {
    return cfg.root;
  }
}

/** The process this folder started, still there; null when there is none. */
export async function ownProcess(cfg: AloneConfig, exec: Exec = execFile, platform: string = process.platform): Promise<number | null> {
  if (!existsSync(recordOf(cfg))) return null;
  let pid: unknown;
  try {
    pid = (JSON.parse(readFileSync(recordOf(cfg), "utf8")) as { pid?: unknown }).pid;
  } catch {
    return null;
  }
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid < 2 || !alive(pid)) return null;
  // The number may be another program's since: the command line tells.
  const ask = () =>
    platform === "win32"
      ? exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], {})
      : exec("ps", ["-ww", "-o", "args=", "-p", String(pid)], {});
  let r = await ask();
  // A busy Windows cancels the question: no answer is not « another program ».
  for (let i = 0; platform === "win32" && r.code !== 0 && i < 5; i++) {
    await sleep(1000 * (i + 1));
    r = await ask();
  }
  if (platform === "win32" && r.code !== 0 && alive(pid)) throw new Error(`Windows does not say what the process ${pid} is, try again in a moment: ${(r.err || r.out).trim().split(/\r?\n/)[0]}`);
  const same = (s: string) => (platform === "win32" ? s.toLowerCase() : s);
  return same(r.out).includes(same(entryOf({ root: startedFrom(cfg) }))) ? pid : null;
}

/** What a person sets for this app, which goes on to its server and to the updates its page starts. */
const SETTINGS = ["HUB_APP_COPIES", "HUB_NEWER_STORE"];
/** Started from the hub's own console, the app must not take itself for a linked one: the hub's own variables stay behind. */
export const serverEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !k.toUpperCase().startsWith("HUB_") || SETTINGS.includes(k.toUpperCase())));

/** Longer than a start and a stop on a busy Windows. */
const TURN_MS = 120_000;

/** Does the work while no other process of this kit starts or stops the server on this data. SQLite holds the turn: the
 *  system gives it back when its process ends, however it ends. */
async function inTurn<T>(cfg: AloneConfig, work: () => Promise<T>): Promise<T> {
  mkdirSync(join(cfg.root, "data"), { recursive: true });
  const turn = new DatabaseSync(join(cfg.root, "data", "server.lock"));
  try {
    for (const end = Date.now() + TURN_MS; ; await sleep(100)) {
      try {
        turn.exec("BEGIN EXCLUSIVE");
        break;
      } catch (e) {
        if (((e as { errcode?: number }).errcode ?? 0) % 256 !== 5) throw e; // not SQLITE_BUSY
        if (Date.now() >= end) throw new Error("the app is being started or stopped by another command, which does not end: try again in a moment", { cause: e });
      }
    }
    return await work();
  } finally {
    turn.close();
  }
}

/** Starts the server, on its own (no hub, no bus), and waits until it answers. */
export const startServer = (cfg: AloneConfig, waitMs?: number): Promise<void> => inTurn(cfg, () => start(cfg, waitMs));

/** Starts the server when nothing answers. Says what answered when its turn came: "none", it started it; else it did
 *  nothing, and the caller must look at whose it is before it shows a page. */
export const openServer = (cfg: AloneConfig, exec: Exec, platform: string, waitMs?: number): Promise<"app" | "other" | "none"> =>
  inTurn(cfg, async () => {
    const who = await answering(cfg);
    if (who === "none") {
      await stop(cfg, exec, platform); // one that no longer answers
      await start(cfg, waitMs);
    }
    return who;
  });

async function start(cfg: AloneConfig, waitMs = 45_000): Promise<void> {
  if (!existsSync(entryOf(cfg))) throw new Refused("dist/server.js is missing: run install.ps1 -Alone -Apply");
  if ((await answering(cfg)) !== "none") throw new Error(`the server did not start: something already answers on port ${cfg.port}`);
  const log = logOf(cfg);
  if (existsSync(log) && statSync(log).size > LOG_MAX) renameSync(log, `${log}.1`);
  const env = serverEnv(process.env);
  const fd = openSync(log, "a");
  const child = spawn(process.execPath, [entryOf(cfg), "--port", String(cfg.port)], { cwd: cfg.root, detached: true, windowsHide: true, stdio: ["ignore", fd, fd], env });
  closeSync(fd);
  let gone = "";
  child.on("error", (e) => (gone = e.message));
  child.on("exit", (code, signal) => (gone = `it stopped (${signal ?? `code ${code}`})`));
  child.unref();
  if (child.pid) writeFileSync(recordOf(cfg), JSON.stringify({ pid: child.pid, port: cfg.port, root: cfg.root }) + "\n", "utf8");
  for (const end = Date.now() + waitMs; !gone && Date.now() < end; await sleep(200)) if ((await answering(cfg)) === "app" && !gone) return;
  if (!gone && child.pid) child.kill();
  rmSync(recordOf(cfg), { force: true });
  throw new Error(`the server did not start: ${gone || `no answer in ${Math.round(waitMs / 1000)} s`}; see ${log}`);
}

/** Windows lets go of a killed program's files a moment after its end; until then SQLite reads them as a disk error. */
async function released(store: string): Promise<void> {
  for (let i = 0; i < 50 && existsSync(store); i++) {
    try {
      const db = new DatabaseSync(store);
      try {
        db.prepare("SELECT count(*) FROM sqlite_schema").get();
        return;
      } finally {
        db.close();
      }
    } catch (e) {
      if (((e as { errcode?: number }).errcode ?? 0) % 256 !== 10) return; // not SQLITE_IOERR: its reader will say
      await sleep(200);
    }
  }
}

/** Stops the server this folder started; false when there was none. */
export const stopServer = async (cfg: AloneConfig, exec: Exec = execFile, platform: string = process.platform): Promise<boolean> =>
  existsSync(join(cfg.root, "data")) && (await inTurn(cfg, () => stop(cfg, exec, platform)));

async function stop(cfg: AloneConfig, exec: Exec, platform: string): Promise<boolean> {
  const pid = await ownProcess(cfg, exec, platform);
  if (pid) {
    process.kill(pid);
    for (let i = 0; alive(pid) && i < 50; i++) await sleep(100);
    if (alive(pid)) throw new Error(`the server (process ${pid}) does not stop`);
    if (platform === "win32") await released(cfg.store);
  }
  rmSync(recordOf(cfg), { force: true });
  return pid !== null;
}
