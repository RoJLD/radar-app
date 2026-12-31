// The update of an app from its own repo: the data copied and checked, the published main taken (a fast-forward,
// never a merge), built, started and asked for its health; anything that fails brings back the former code AND the
// former data. data/update.json is there while it runs: if the computer stops in the middle, the next command
// finds it and goes back first.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";
import { copyBeside, copyFolder, copyStore, putBack, putBesideBack, putFolderBack } from "./copies.ts";
import { kitOf, readConfig, Refused, type AloneConfig } from "./config.ts";
import { fetchKit, freeKit, layKit, readKit } from "./kit.ts";
import { ensurePython } from "./python.ts";
import { answering, startServer, stopServer } from "./server.ts";
import { chooseVersion, keepSigned, sayChoice, type Choice } from "./signed.ts";

export interface UpdateOptions {
  exec?: Exec;
  platform?: string;
  waitMs?: number;
  say?: (line: string) => void;
}

interface Journal {
  pid: number;
  from: string;
  copy: string | null;
  /** The copy of the data folder outside the app's. */
  folder?: string | null;
  /** The copy of the folders beside the store. */
  beside?: string | null;
  /** The commit of the kit laid before the update, for an app that does not commit its kit. */
  kit?: string | null;
}

export interface UpdatePlan {
  from: string;
  to: string;
  news: string[];
  /** The kit's commit the published version takes, when it is not the one laid here. */
  kit: string | null;
  /** The version chosen, by its signature once the app has signed ones. */
  choice: Choice;
}
const journalOf = (cfg: AloneConfig) => join(cfg.root, "data", "update.json");
export const readJournal = (cfg: AloneConfig): Journal | null => (existsSync(journalOf(cfg)) ? (JSON.parse(readFileSync(journalOf(cfg), "utf8")) as Journal) : null);

const lockCopy = (cfg: AloneConfig) => join(cfg.root, "data", "pnpm-lock.before");

async function must(cfg: AloneConfig, exec: Exec, command: string, args: readonly string[], timeoutMs = 120_000): Promise<string> {
  const r = await exec(command, args, { cwd: cfg.root, timeoutMs });
  if (r.code !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${(r.err || r.out).trim().split(/\r?\n/).slice(-5).join(" ")}`);
  return r.out.trim();
}

export async function build(cfg: AloneConfig, exec: Exec, platform: string): Promise<void> {
  await ensurePython(cfg, exec, platform);
  // The lockfile of an app that does not commit its kit was made here: the kit's package.json may have moved since.
  for (const args of [["install", cfg.kit ? "--no-frozen-lockfile" : "--frozen-lockfile"], ["build"]]) {
    // pnpm is a .cmd under Windows, which only cmd.exe starts; its arguments are these constants.
    if (platform === "win32") await must(cfg, exec, "cmd.exe", ["/d", "/c", "pnpm", ...args], 900_000);
    else await must(cfg, exec, "pnpm", args, 900_000);
  }
  // install.ps1's own mark: its plan then says « done ».
  const lock = join(cfg.root, "pnpm-lock.yaml");
  if (existsSync(lock) && existsSync(join(cfg.root, "node_modules"))) writeFileSync(join(cfg.root, "node_modules", ".hub-lock.sha256"), createHash("sha256").update(readFileSync(lock)).digest("hex").toUpperCase() + "\n", "ascii");
}

/** What an update would bring; refuses a folder it must not touch. Fetches, changes no file. */
export async function planUpdate(cfg: AloneConfig, exec: Exec = execFile): Promise<UpdatePlan> {
  if (!existsSync(join(cfg.root, ".git"))) throw new Refused("this folder is not a git clone: it cannot update itself");
  const git = (...a: string[]) => must(cfg, exec, "git", a);
  // The branch the repo publishes: what its clone calls origin/HEAD, else main.
  const head = await exec("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { cwd: cfg.root });
  const main = head.code === 0 ? head.out.trim().replace(/^origin\//, "") : "main";
  const branch = await git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== main) throw new Refused(`this folder is on ${branch}, not on ${main}: not updated`);
  if (await git("status", "--porcelain", "--untracked-files=no")) throw new Refused("the code was changed in this folder: not updated (git status shows what)");
  await git("fetch", "--quiet", "origin", main);
  const from = await git("rev-parse", "HEAD"), tip = await git("rev-parse", `origin/${main}`);
  if (from !== tip && (await exec("git", ["merge-base", "--is-ancestor", from, tip], { cwd: cfg.root })).code !== 0) throw new Refused("this folder has commits the published version lacks: not updated");
  const choice = await chooseVersion(cfg.root, "origin", from, tip, exec);
  const { to } = choice;
  if (to === from) await keepSigned(cfg.root, choice, exec);
  const news = (await git("log", "--format=%s", "--no-merges", "-20", `${from}..${to}`)).split("\n").filter(Boolean);
  const next = kitOf(JSON.parse(await git("show", `${to}:kit.json`)) as object);
  if (!next) return { from, to, news, kit: null, choice };
  const laid = readKit(cfg.root);
  if (!laid) throw new Refused("the kit here was not laid by setup.mjs: run node setup.mjs --kit <the kit's folder or address> --apply once");
  if (!next.commit) throw new Refused("the published kit.json names no kit_commit: not updated");
  await fetchKit(cfg.root, laid.source, next.commit, exec);
  return { from, to, news, kit: next.commit === laid.commit ? null : next.commit, choice };
}

/** The former code, data and build put back. The journal goes last: a failure here is tried again next time. */
async function goBack(cfg: AloneConfig, j: Journal, exec: Exec, platform: string): Promise<void> {
  await stopServer(cfg, exec, platform);
  await must(cfg, exec, "git", ["reset", "--quiet", "--hard", j.from]);
  const former = { ...readConfig(cfg.root), port: cfg.port };
  if (j.kit) await layKit(former, j.kit, exec);
  if (existsSync(lockCopy(cfg))) copyFileSync(lockCopy(cfg), join(cfg.root, "pnpm-lock.yaml"));
  putBack(cfg, j.copy);
  putFolderBack(cfg, j.folder ?? null);
  putBesideBack(cfg, j.beside ?? null);
  await build(former, exec, platform);
  rmSync(lockCopy(cfg), { force: true });
  rmSync(journalOf(cfg));
}

/** Goes back from an update that was cut short; false when there was none. */
export async function recover(cfg: AloneConfig, options: UpdateOptions = {}): Promise<boolean> {
  const { exec = execFile, platform = process.platform, say = () => {} } = options;
  const j = readJournal(cfg);
  if (!j) return false;
  if (j.pid !== process.pid) {
    let running = true;
    try {
      process.kill(j.pid, 0);
    } catch {
      running = false;
    }
    if (running) throw new Refused(`an update is running (process ${j.pid}): wait for its end. If none is, delete ${journalOf(cfg)}.`);
  }
  say("the last update was cut short: going back to the version before it");
  await goBack(cfg, j, exec, platform);
  return true;
}

/** Takes the update planned. The app must be stopped; it is stopped again at the end. */
export async function applyUpdate(cfg: AloneConfig, plan: UpdatePlan, options: UpdateOptions = {}): Promise<{ copies: string[] }> {
  const { exec = execFile, platform = process.platform, waitMs } = options;
  if ((await answering(cfg)) !== "none") throw new Refused(`something still answers on port ${cfg.port}: stop it first, nothing was changed`);
  const j: Journal = { pid: process.pid, from: plan.from, copy: copyStore(cfg), folder: copyFolder(cfg), beside: copyBeside(cfg), kit: cfg.kit ? (readKit(cfg.root)?.commit ?? null) : null };
  mkdirSync(join(cfg.root, "data"), { recursive: true });
  const lock = join(cfg.root, "pnpm-lock.yaml");
  if (cfg.kit && existsSync(lock)) copyFileSync(lock, lockCopy(cfg));
  writeFileSync(journalOf(cfg), JSON.stringify(j) + "\n", { encoding: "utf8", flag: "wx" });
  try {
    if (cfg.kit) await freeKit(cfg, plan.to, exec);
    await must(cfg, exec, "git", ["merge", "--quiet", "--ff-only", "--no-overwrite-ignore", plan.to]);
    const next = { ...readConfig(cfg.root), port: cfg.port };
    // Laid again even when the commit is the same: what the app tracks may have changed.
    if (next.kit?.commit) await layKit(next, next.kit.commit, exec);
    await build(next, exec, platform);
    await startServer(cfg, waitMs);
    await stopServer(cfg, exec, platform);
  } catch (e) {
    try {
      await goBack(cfg, j, exec, platform);
    } catch (again) {
      throw new Error(`the update failed (${(e as Error).message}), and so did the way back (${(again as Error).message}). The data from before is in ${[j.copy, j.folder, j.beside].filter(Boolean).join(" and ") || "no copy: there was none"}; the next command tries again.`, { cause: again });
    }
    throw new Error(`the update failed, the former version and its data are back: ${(e as Error).message}`, { cause: e });
  }
  rmSync(lockCopy(cfg), { force: true });
  rmSync(journalOf(cfg));
  await keepSigned(cfg.root, plan.choice, exec);
  return { copies:[j.copy, j.folder, j.beside].filter((c) => typeof c === "string") };
}
