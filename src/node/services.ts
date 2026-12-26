// The switches of what Radar does by itself, in data/services.json: read at each turn, so a change needs no restart.
// And its start with Windows, kept by Windows itself (tools/startup.ps1).
import { execFile, type Exec } from "@hub/web-kit/ai/node";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Service, Services, Startup, StartupState } from "../api/services.ts";

/** Whether a service works; one that nobody turned off does. */
export function servicesIn(dir: string, offered: readonly Service[], readNow: () => void): Services & { on(service: Service): boolean } {
  const path = join(dir, "services.json");
  const kept = (): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(readFileSync(path, "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      return {}; // none yet, or not readable: everything works
    }
  };
  const on = (service: Service): boolean => offered.includes(service) && kept()[service] !== false;
  return {
    on,
    readNow,
    read: () => Object.fromEntries(offered.map((s) => [s, on(s)])),
    set(service, value) {
      const text = JSON.stringify({ ...kept(), [service]: value }, null, 2);
      writeFileSync(`${path}.tmp`, `${text}\n`);
      renameSync(`${path}.tmp`, path);
    },
  };
}

const STATES: readonly string[] = ["on", "off", "absent", "other"];

/** Null elsewhere than on Windows. `task`: another name than Radar's own, for the tests. */
export function startupOf({ root, port, task = [], exec = execFile, platform = process.platform }: { root: string; port: number; task?: string[]; exec?: Exec; platform?: string }): Startup | null {
  if (platform !== "win32") return null;
  const run = async (...args: string[]): Promise<StartupState> => {
    const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(root, "tools", "startup.ps1"), "-Port", String(port), ...task, ...args], { cwd: root, timeoutMs: 60_000 });
    const said = r.out.trim().split(/\r?\n/).pop() ?? "";
    if (r.code !== 0 || !STATES.includes(said)) throw new Error(`tools/startup.ps1: ${r.timedOut ? "too long" : (r.err || r.out).trim().slice(0, 300) || `exit ${r.code}`}`);
    return said as StartupState;
  };
  return { allowed: hubRequestAllowed, read: () => run(), set: (on) => run(on ? "-On" : "-Off") };
}
