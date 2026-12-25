// The kit's files in an app that does not commit them (kit.json "files": "installed", hub-apps ADR-099), laid without
// the hub: kit.json names the kit's commit, data/kit is a clone of it, data/kit.json remembers where it came from and
// what was laid. The same files as hub.ps1 adopt and kit-update, so the hub reads them as its own.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";
import { Refused, type AloneConfig } from "./config.ts";

const VENDOR = "vendor/hub-web-kit";
const STAMP = `${VENDOR}/hub-web-kit.stamp.json`;

export interface KitRecord {
  /** The kit's folder or git address. */
  source: string;
  commit: string;
  /** Each file laid, and the hash of what was written. */
  files: Record<string, string>;
}

const cloneOf = (root: string) => join(root, "data", "kit");
const recordOf = (root: string) => join(root, "data", "kit.json");
export const readKit = (root: string): KitRecord | null => (existsSync(recordOf(root)) ? (JSON.parse(readFileSync(recordOf(root), "utf8")) as KitRecord) : null);

/** The text's hash, CRLF read as LF: hub.ps1's Get-TextHash. */
const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes.toString("utf8").replaceAll("\r\n", "\n")).digest("hex");

async function git(cwd: string, exec: Exec, args: readonly string[], stdin?: string): Promise<string> {
  const r = await exec("git", args, { cwd, timeoutMs: 600_000, ...(stdin === undefined ? {} : { stdin }) });
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${(r.err || r.out).trim().split(/\r?\n/).slice(-3).join(" ")}`);
  return r.out;
}

/** Brings a commit of the kit into data/kit; asks nothing of the source when it is there already. */
export async function fetchKit(root: string, source: string, commit: string, exec: Exec = execFile): Promise<void> {
  const clone = cloneOf(root);
  if (!existsSync(join(clone, ".git"))) {
    mkdirSync(clone, { recursive: true });
    await git(clone, exec, ["init", "--quiet"]);
    await git(clone, exec, ["config", "core.autocrlf", "false"]);
  }
  if ((await exec("git", ["cat-file", "-e", `${commit}^{tree}`], { cwd: clone })).code === 0) return;
  await git(clone, exec, ["fetch", "--quiet", "--depth", "1", "--", source, commit]);
}

function under(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const path = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? under(dir, path) : [path];
  });
}

/** What the kit lays in this app, from data/kit as it is checked out: the template's files, then the web kit's copy. */
function filesOf(cfg: AloneConfig, kit: NonNullable<AloneConfig["kit"]>): Map<string, Buffer> {
  const from = join(cloneOf(cfg.root), "kit");
  const version = readFileSync(join(from, "VERSION"), "utf8").trim();
  const words = { "{id}": cfg.app, "{name}": cfg.name, "{kit_version}": version, "{env_id}": cfg.app.toUpperCase().replaceAll("-", "_"), "{port}": String(cfg.declaredPort) };
  const files = new Map<string, Buffer>();
  for (const template of ["template", ...(kit.template === "default" ? [] : [`template-${kit.template}`])]) {
    const dir = join(from, template);
    if (!existsSync(dir)) throw new Refused(`the kit has no ${template}`);
    for (const rel of under(dir)) {
      let bytes = readFileSync(join(dir, rel));
      if (!rel.startsWith("ui/vendor/")) {
        let text = bytes.toString("utf8");
        for (const [k, v] of Object.entries(words)) text = text.replaceAll(k, () => v);
        bytes = Buffer.from(text);
      }
      files.set(rel, bytes);
    }
  }
  files.delete("kit.json"); // the app's own declaration
  for (const rel of files.keys()) if (kit.declined.some((d) => rel === d.replace(/\/$/, "") || (d.endsWith("/") && rel.startsWith(d)))) files.delete(rel);
  if (kit.template !== "web") return files;

  const web = join(from, "web");
  const pkg = JSON.parse(readFileSync(join(web, "package.json"), "utf8")) as { version: string; files: string[] };
  const names = ["package.json", ...pkg.files.flatMap((f) => (statSync(join(web, f)).isDirectory() ? under(web, f) : [f]))].sort();
  const hashes: Record<string, string> = {};
  for (const n of names) {
    const bytes = readFileSync(join(web, n));
    files.set(`${VENDOR}/${n}`, bytes);
    hashes[n] = hashOf(bytes);
  }
  const stamp = {
    stamp_version: 1, package: "@hub/web-kit", version: pkg.version, kit_version: version,
    hash: `sha256-${hashOf(Buffer.from(names.map((n) => `${n}\t${hashes[n]}\n`).join("")))}`, files: hashes,
    note: "Written by setup.mjs or tools/app.mjs update from the kit's kit/web. Do not edit this folder.",
  };
  files.set(STAMP, Buffer.from(JSON.stringify(stamp, null, 2) + "\n"));
  return files;
}

const trackedIn = async (cfg: AloneConfig, exec: Exec, at?: string) => new Set((await git(cfg.root, exec, at ? ["ls-tree", "-r", "-z", "--name-only", at] : ["ls-files", "-z"])).split("\0").filter(Boolean));

/** A file's place made free: one changed here since it was laid goes to data/kit-replaced first, never lost. */
function free(cfg: AloneConfig, rel: string, laid: string | undefined, day: string): void {
  const file = join(cfg.root, rel);
  if (!existsSync(file)) return;
  chmodSync(file, 0o644);
  if (hashOf(readFileSync(file)) === laid) return rmSync(file);
  const aside = join(cfg.root, "data", "kit-replaced", day, rel);
  mkdirSync(dirname(aside), { recursive: true });
  renameSync(file, aside);
}
const stampOf = (now: Date) => now.toISOString().replace(/[:.]/g, "");

/** Before the app's version `to`: the laid files it tracks from now on give their place, or git would refuse. */
export async function freeKit(cfg: AloneConfig, to: string, exec: Exec = execFile): Promise<void> {
  const laid = readKit(cfg.root)?.files ?? {};
  const own = await trackedIn(cfg, exec, to);
  const day = stampOf(new Date());
  for (const [rel, hash] of Object.entries(laid)) if (own.has(rel)) free(cfg, rel, hash, day);
}

/** Lays the kit at a commit data/kit has; answers how many files changed. Nothing is written if git would see one. */
export async function layKit(cfg: AloneConfig, commit: string, exec: Exec = execFile, source?: string): Promise<number> {
  if (!cfg.kit) return 0;
  const { root } = cfg;
  const before = readKit(root);
  const from = source ?? before?.source;
  if (!from) throw new Refused("no kit was laid here yet: run node setup.mjs --kit <the kit's folder or address> --apply");
  await git(cloneOf(root), exec, ["checkout", "--quiet", "--force", "--detach", commit]);
  const own = await trackedIn(cfg, exec);
  const files = filesOf(cfg, cfg.kit);
  for (const rel of files.keys()) if (own.has(rel)) files.delete(rel); // the app's own, in place of the kit's
  // The kit is not the app's to publish: a file git would offer to commit is a mistake in .gitignore's kit block.
  const names = [...files.keys(), ...(cfg.kit.template === "web" ? ["pnpm-lock.yaml"] : [])].filter((n) => !own.has(n));
  const ignored = new Set((await exec("git", ["check-ignore", "-z", "--stdin"], { cwd: root, stdin: names.join("\0") + "\0" })).out.split("\0"));
  const seen = names.filter((n) => !ignored.has(n));
  if (seen.length) throw new Refused(`.gitignore does not keep these files of the kit out of git, nothing was laid: ${seen.join(", ")}`);

  const old = before?.files ?? {};
  const next: Record<string, string> = {};
  for (const [rel, bytes] of files) next[rel] = hashOf(bytes);
  const save = (r: KitRecord) => writeFileSync(recordOf(root), JSON.stringify(r, null, 2) + "\n", "utf8");
  // Both lists while it runs: cut short, the way back knows every file it may find.
  save({ source: from, commit: before?.commit ?? commit, files: { ...next, ...old } });
  const day = stampOf(new Date());
  const stale = [...Object.keys(old), ...(existsSync(join(root, VENDOR)) ? under(root, VENDOR) : [])];
  let changed = 0;
  for (const rel of new Set(stale)) if (!files.has(rel) && !own.has(rel) && existsSync(join(root, rel))) { free(cfg, rel, old[rel], day); changed++; }
  for (const [rel, bytes] of files) {
    const file = join(root, rel);
    if (existsSync(file)) {
      const now = readFileSync(file);
      if (hashOf(now) === next[rel]) continue;
      if (rel === "push.json" && (JSON.parse(now.toString("utf8")) as { publicKey?: string }).publicKey) continue; // this copy's own key
      free(cfg, rel, old[rel], day);
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    if (rel.startsWith(`${VENDOR}/`)) chmodSync(file, 0o444);
    if (rel === "package.json") rmSync(join(root, "node_modules", ".hub-lock.sha256"), { force: true }); // to install again
    changed++;
  }
  save({ source: from, commit, files: next });
  return changed;
}
