// The first installation, without the hub, of an app that does not commit its kit. The app's own setup.mjs brings the
// kit's commit into data/kit, then hands over to this file, there.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";
import { readConfig, Refused } from "./config.ts";
import { layKit } from "./kit.ts";
import { ensurePython } from "./python.ts";
import { answering } from "./server.ts";
import { build } from "./update.ts";

export interface SetupOptions {
  exec?: Exec;
  platform?: string;
  say?: (line: string) => void;
  port?: number;
}

/** Lays the kit, then installs; answers the exit code (0 done, 1 failed, 2 refused). */
export async function runSetup(root: string, source: string, options: SetupOptions = {}): Promise<number> {
  const { exec = execFile, platform = process.platform, say = console.log } = options;
  try {
    const cfg = readConfig(root, options.port);
    if (!cfg.kit?.commit) throw new Refused("kit.json names no kit_commit");
    if ((await answering(cfg)) !== "none") throw new Refused(`something answers on port ${cfg.port}: stop it first, nothing was changed`);
    say(`${cfg.app}: the kit at ${cfg.kit.commit.slice(0, 7)}, ${await layKit(cfg, cfg.kit.commit, exec, source)} file(s) laid or changed`);
    if (cfg.python) say(`${cfg.app}: its Python in .venv`);
    await ensurePython(cfg, exec, platform);
    const shell = platform === "win32" ? "powershell.exe" : "pwsh";
    if (platform === "win32" || (await exec(shell, ["-NoProfile", "-Command", "exit 0"], {})).code === 0) {
      const r = await exec(shell, ["-NoProfile", ...(platform === "win32" ? ["-ExecutionPolicy", "Bypass"] : []), "-File", join(root, "install.ps1"), "-Alone", "-Apply"], { cwd: root, timeoutMs: 1_800_000 });
      say(r.out.trim());
      if (r.code !== 0) throw new Error(`install.ps1 failed: ${(r.err || r.out).trim().split(/\r?\n/).slice(-5).join(" ")}`);
    } else {
      // No PowerShell: the same installation, less its icons.
      for (const d of ["inbox", "outbox", "done"]) mkdirSync(join(root, "data", "bucket", d), { recursive: true });
      await build(cfg, exec, platform);
      if (!existsSync(join(root, "web", "icons", "icon-512.png"))) {
        const r = await exec(process.execPath, [join(root, "tools", "make-icons.mjs")], { cwd: root });
        if (r.code !== 0) throw new Error(`make-icons failed: ${r.err.trim()}`);
      }
      say(`${cfg.app}: installed; node tools/app.mjs open`);
    }
    return 0;
  } catch (e) {
    say(`${e instanceof Refused ? "refused" : "error"}: ${(e as Error).message}`);
    return e instanceof Refused ? 2 : 1;
  }
}
