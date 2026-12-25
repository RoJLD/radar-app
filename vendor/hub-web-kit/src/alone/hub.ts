// Linking this folder to a hub, and taking it off. The hub's machine file is written by hub.ps1 config alone, never
// from here; the app's data does not move.
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { execFile, type Exec, type ExecResult } from "../ai/node.ts";
import { Refused, type AloneConfig, type Link } from "./config.ts";

/** What the hub shows for an app it must not update itself. */
export const ownUpdate = (cfg: AloneConfig) => `node tools/app.mjs update --apply (in ${cfg.root}): it copies the data first`;

export class Hub {
  readonly link: Link;
  readonly #exec: Exec;
  readonly #platform: string;
  constructor(link: Link, exec: Exec = execFile, platform: string = process.platform) {
    this.link = link;
    this.#exec = exec;
    this.#platform = platform;
  }

  get there(): boolean {
    return existsSync(join(this.link.hub, "hub.ps1"));
  }

  run(args: readonly string[], timeoutMs = 180_000): Promise<ExecResult> {
    const win = this.#platform === "win32";
    const machine = this.link.machine ? ["-Machine", this.link.machine] : [];
    return this.#exec(win ? "powershell.exe" : "pwsh", ["-NoProfile", "-NonInteractive", ...(win ? ["-ExecutionPolicy", "Bypass"] : []), "-File", join(this.link.hub, "hub.ps1"), ...args, ...machine], { cwd: this.link.hub, timeoutMs });
  }

  async #must(args: readonly string[]): Promise<void> {
    const r = await this.run(args);
    if (r.code !== 0) throw new Error(`the hub refused « ${args.join(" ")} »: ${(r.out || r.err).trim()}`);
  }

  /** The machine file the hub lacks for this computer (« machines/BOX.json »), once folderOf was asked; null: it has it. */
  lacks: string | null = null;

  /** The folder the hub has for this app on this machine, or null. */
  async folderOf(app: string): Promise<string | null> {
    const r = await this.run(["config", `apps.${app}.root`, "-Json"]);
    if (r.code !== 0) throw new Refused(`the hub does not know ${app}: ${(r.out || r.err).trim()}`);
    // The hub may warn before it answers: PowerShell prints its warnings on the same output.
    const at = r.out.search(/^\{/m);
    this.lacks = /no (machines[\\/][^\s:]+\.json)/.exec(r.out.slice(0, Math.max(at, 0)))?.[1]?.replace("\\", "/") ?? null;
    let said: { value?: unknown };
    try {
      said = JSON.parse(r.out.slice(Math.max(at, 0))) as { value?: unknown };
    } catch {
      throw new Error(`the hub's answer is not readable: ${r.out.trim()}`);
    }
    return typeof said.value === "string" ? said.value.replace(/^~(?=$|[\\/])/, homedir()) : null;
  }

  async add(cfg: AloneConfig): Promise<void> {
    await this.#must(["config", `apps.${cfg.app}.root`, cfg.root, "-Apply"]);
    try {
      await this.#must(["config", `apps.${cfg.app}.own_update`, ownUpdate(cfg), "-Apply"]);
    } catch (e) {
      await this.remove(cfg.app);
      throw e;
    }
  }

  remove(app: string): Promise<void> {
    return this.#must(["config", `apps.${app}`, "-Unset", "-Apply"]);
  }

  stop(app: string): Promise<ExecResult> {
    return this.run(["stop", app, "-Apply"]);
  }

  /** Opened by the hub, with its bus and its settings; without a window for the tests and an update. */
  launch(app: string, window: boolean): Promise<ExecResult> {
    return this.run(["launch", app, ...(window ? [] : ["-Mode", "server"])]);
  }
}

/** Whether two paths are the same folder, links followed. */
export function sameFolder(a: string, b: string): boolean {
  const real = (p: string) => {
    const r = existsSync(p) ? realpathSync.native(p) : resolve(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return real(a) === real(b);
}
