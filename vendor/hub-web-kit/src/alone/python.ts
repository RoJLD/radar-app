// The Python an app's own engine runs on (kit.json "alone.python"): .venv in its folder, with what its pyproject.toml
// asks for. The app starts it itself; nothing here knows what it computes.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";
import type { AloneConfig } from "./config.ts";

export const pythonOf = (cfg: AloneConfig, platform: string = process.platform) => (platform === "win32" ? join(cfg.root, ".venv", "Scripts", "python.exe") : join(cfg.root, ".venv", "bin", "python"));

/** Makes .venv, or brings it to the pyproject.toml of today; nothing when it is already there. */
export async function ensurePython(cfg: AloneConfig, exec: Exec = execFile, platform: string = process.platform): Promise<void> {
  if (!cfg.python) return;
  const what = cfg.python.length ? `.[${cfg.python.join(",")}]` : ".";
  const python = pythonOf(cfg, platform);
  const mark = join(cfg.root, ".venv", ".hub-pyproject.sha256");
  const wants = createHash("sha256").update(readFileSync(join(cfg.root, "pyproject.toml"))).update(what).digest("hex");
  if (existsSync(python) && existsSync(mark) && readFileSync(mark, "utf8").trim() === wants) return;
  const must = async (command: string, args: readonly string[]) => {
    const r = await exec(command, args, { cwd: cfg.root, timeoutMs: 900_000 });
    if (r.code !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${(r.err || r.out).trim().split(/\r?\n/).slice(-5).join(" ")}`);
  };
  if (!existsSync(python)) await must(platform === "win32" ? "python" : "python3", ["-m", "venv", ".venv"]);
  await must(python, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-e", what]);
  writeFileSync(mark, wants + "\n", "ascii");
}
