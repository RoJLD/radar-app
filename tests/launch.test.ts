import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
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
