// The switches of what Radar does by itself, in data/services.json: read at each turn, so a change needs no restart.
// And its start with Windows, kept by Windows itself (tools/startup.ps1).
import { execFile, type Exec } from "@hub/web-kit/ai/node";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";
import { copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SERVICES, type Service, type Services, type Startup, type StartupState } from "../api/services.ts";

/** What still works when the choices cannot be read: what sends or costs waits for its user to say so again. */
const UNSURE: Record<Service, boolean> = { sources: true, reports: false, ai: false };

/** Whether a service works; one that nobody turned off does. `offers` may change while Radar runs: an AI chosen, or not. */
export function servicesIn(dir: string, offers: readonly Service[] | (() => readonly Service[]), readNow: () => void): Services & { on(service: Service): boolean } {
  const path = join(dir, "services.json");
  const offered = () => (typeof offers === "function" ? offers() : offers);
  /** Null when the file is there and does not say one on or off for each service it names. */
  const kept = (): Record<string, unknown> | null => {
    try {
      const v: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (!v || typeof v !== "object" || Array.isArray(v)) return null;
      return SERVICES.every((s) => !(s in v) || typeof (v as Record<string, unknown>)[s] === "boolean") ? (v as Record<string, unknown>) : null;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
    }
  };
  const works = (choices: Record<string, unknown> | null, service: Service): boolean => (choices ? choices[service] !== false : UNSURE[service]);
  return {
    on: (service) => offered().includes(service) && works(kept(), service),
    readNow,
    read() {
      const choices = kept();
      return { ...Object.fromEntries(offered().map((s) => [s, works(choices, s)])), ...(!choices && { unsure: true }) };
    },
    set(service, value) {
      const choices = kept();
      if (!choices) copyFileSync(path, `${path}.damaged`);
      // From a file that says nothing, what the page showed is written whole: no other switch moves with this one.
      const text = JSON.stringify({ ...(choices ?? UNSURE), [service]: value }, null, 2);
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
