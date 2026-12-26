import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LAUNCH = join(import.meta.dirname, "..", "tools", "launch.ps1");
const PORT = 8797;
const DB = join(mkdtempSync(join(tmpdir(), "radar-launch-")), "radar.db");
// No pipes: the hidden server would inherit them and hold this call open. The exit code and the health check speak.
const command = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", LAUNCH, "-Port", String(PORT)];
const options = { stdio: "ignore" as const, env: { ...process.env, RADAR_DB: DB }, timeout: 60_000 };
const ps = (...args: string[]) => spawnSync("powershell.exe", [...command, ...args], options).status;
const health = async () => {
  try {
    return (await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(2000) })).status;
  } catch {
    return 0;
  }
};

describe.skipIf(process.platform !== "win32")("the desktop launcher (tools/launch.ps1)", () => {
  it("starts the server hidden when it is not answering, reuses it, then stops it", async () => {
    try {
      expect(ps("-NoOpen")).toBe(0);
      expect(await health()).toBe(200);
      expect(ps("-NoOpen")).toBe(0); // already answering: reused
      expect(await health()).toBe(200);
    } finally {
      expect(ps("-Stop")).toBe(0);
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(await health()).toBe(0);
    expect(ps("-Stop")).toBe(0); // nothing left to stop is not an error
  }, 120_000);

  it("waits for the server another opening is starting", async () => {
    try {
      const first = once(spawn("powershell.exe", [...command, "-NoOpen"], options), "exit");
      await new Promise((r) => setTimeout(r, 1500));
      expect(ps("-NoOpen")).toBe(0);
      expect((await first)[0]).toBe(0);
      expect(await health()).toBe(200);
    } finally {
      expect(ps("-Stop")).toBe(0);
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(await health()).toBe(0); // one server, not two
  }, 120_000);

  it("leaves alone another program that got the number of a server gone since", async () => {
    const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" });
    try {
      const data = join(import.meta.dirname, "..", "data");
      const pidFile = join(data, `server-${PORT}.json`);
      mkdirSync(data, { recursive: true });
      writeFileSync(pidFile, JSON.stringify({ pid: other.pid, port: PORT }));
      utimesSync(pidFile, new Date(0), new Date(0));
      expect(ps("-Stop")).toBe(0);
      expect(other.exitCode ?? other.signalCode).toBe(null);
    } finally {
      other.kill();
    }
  }, 60_000);
});

describe.skipIf(process.platform !== "win32")("the installer's plan (install.ps1)", () => {
  it("installs again when the kit changed and the lockfile did not", () => {
    const repo = join(import.meta.dirname, "..");
    const root = mkdtempSync(join(tmpdir(), "radar-install-"));
    for (const file of ["install.ps1", "kit.json", "pnpm-lock.yaml"]) cpSync(join(repo, file), join(root, file));
    const [kit, installed] = [join(root, "vendor", "hub-web-kit"), join(root, "node_modules", "@hub", "web-kit")];
    for (const to of [kit, installed]) cpSync(join(repo, "vendor", "hub-web-kit"), to, { recursive: true });
    writeFileSync(join(root, "node_modules", ".hub-lock.sha256"), createHash("sha256").update(readFileSync(join(root, "pnpm-lock.yaml"))).digest("hex").toUpperCase());
    // Windows PowerShell finds its own modules, not those of the PowerShell 7 that may run the tests.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "psmodulepath"));
    // The plan alone: it changes nothing on the computer.
    const deps = () => {
      const { stdout, stderr } = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "install.ps1")], { encoding: "utf8", timeout: 60_000, env });
      return /\[(done|todo)\] deps/.exec(stdout)?.[1] ?? stdout + stderr;
    };
    expect(deps()).toBe("done");
    appendFileSync(join(kit, "src", "update", "node.ts"), "\n");
    expect(deps()).toBe("todo");
    cpSync(kit, installed, { recursive: true });
    expect(deps()).toBe("done");
    writeFileSync(join(kit, "src", "new.ts"), "");
    expect(deps()).toBe("todo");
  }, 120_000);
});
