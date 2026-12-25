// The app's server started and stopped from this folder. Its process is recorded in data/server.json; only a process
// whose command line names this folder's dist/server.js is ever stopped.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";
import { Refused, type AloneConfig } from "./config.ts";

const LOG_MAX = 1_000_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const entryOf = (cfg: AloneConfig) => join(cfg.root, "dist", "server.js");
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
  const r =
    platform === "win32"
      ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], {})
      : await exec("ps", ["-ww", "-o", "args=", "-p", String(pid)], {});
  const same = (s: string) => (platform === "win32" ? s.toLowerCase() : s);
  return same(r.out).includes(same(entryOf(cfg))) ? pid : null;
}

/** Starts the server, on its own (no hub, no bus), and waits until it answers. */
export async function startServer(cfg: AloneConfig, waitMs = 45_000): Promise<void> {
  if (!existsSync(entryOf(cfg))) throw new Refused("dist/server.js is missing: run install.ps1 -Alone -Apply");
  mkdirSync(join(cfg.root, "data"), { recursive: true });
  const log = logOf(cfg);
  if (existsSync(log) && statSync(log).size > LOG_MAX) renameSync(log, `${log}.1`);
  // Started from the hub's own console, the app must not take itself for a linked one.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("HUB_")));
  const fd = openSync(log, "a");
  const child = spawn(process.execPath, [entryOf(cfg), "--port", String(cfg.port)], { cwd: cfg.root, detached: true, windowsHide: true, stdio: ["ignore", fd, fd], env });
  closeSync(fd);
  let gone = "";
  child.on("error", (e) => (gone = e.message));
  child.on("exit", (code, signal) => (gone = `it stopped (${signal ?? `code ${code}`})`));
  child.unref();
  if (child.pid) writeFileSync(recordOf(cfg), JSON.stringify({ pid: child.pid, port: cfg.port }) + "\n", "utf8");
  for (const end = Date.now() + waitMs; !gone && Date.now() < end; await sleep(200)) if ((await answering(cfg)) === "app" && !gone) return;
  if (!gone && child.pid) child.kill();
  rmSync(recordOf(cfg), { force: true });
  throw new Error(`the server did not start: ${gone || `no answer in ${Math.round(waitMs / 1000)} s`}; see ${log}`);
}

/** Stops the server this folder started; false when there was none. */
export async function stopServer(cfg: AloneConfig, exec: Exec = execFile, platform: string = process.platform): Promise<boolean> {
  const pid = await ownProcess(cfg, exec, platform);
  if (pid) {
    process.kill(pid);
    for (let i = 0; alive(pid) && i < 50; i++) await sleep(100);
    if (alive(pid)) throw new Error(`the server (process ${pid}) does not stop`);
  }
  rmSync(recordOf(cfg), { force: true });
  return pid !== null;
}
