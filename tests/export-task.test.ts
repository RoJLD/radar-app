import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const ps = (file: string, args: string[], env: NodeJS.ProcessEnv = process.env) =>
  spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, file), ...args], {
    encoding: "utf8",
    env,
    timeout: 120_000,
  });

describe.skipIf(process.platform !== "win32")("the evening export (tools/export.ps1, install.ps1 step 'export')", () => {
  it("runs pnpm export once, logs its time, output and exit code, and exits with its code", () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-export-task-"));
    const log = join(dir, "export.log");
    const env: NodeJS.ProcessEnv = { ...process.env, RADAR_DB: join(dir, "none.db") };
    for (const k of ["RADAR_GITHUB_REPO", "RADAR_GITHUB_TOKEN", "RADAR_GITHUB_BRANCH", "RADAR_GITHUB_ACCOUNT"]) delete env[k];
    const r = ps("tools/export.ps1", ["-Log", log], env);
    expect(r.status).toBe(2); // no store: a usage error, nothing sent
    const text = readFileSync(log, "utf8").replace(/^\uFEFF/, ""); // Windows PowerShell writes UTF-8 with a BOM
    expect(text).toMatch(/^== \d{4}-\d\d-\d\d \d\d:\d\d:\d\d exit 2/m);
    expect(text).toMatch(/radar export: no store at/);
  }, 120_000);

  it("takes the evening time as HH:mm or off, and refuses anything else", () => {
    expect(ps("install.ps1", ["-ExportAt", "25:00"]).status).not.toBe(0);
    const off = ps("install.ps1", ["-ExportAt", "off"]);
    expect(off.status).toBe(0);
    expect(off.stdout).toMatch(/export\s+no scheduled task 'Radar\\Export GitHub' \(-ExportAt off\)/);
  }, 120_000);
});
