// For an app's tests of its migrations (@hub/web-kit/testing/migrations). A store that an installed app already
// migrated keeps the names of the files it ran (store/sqlite-node.ts, migrate), never their text: a migration changed
// after it went out runs on a new store and never on an installed one, and the two then differ without a word. So a
// migration that went out is never changed or removed, and a new one comes after them. Read from git: nothing is
// run. Node only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "migrations";

export type Released = {
  /** What the migrations are compared with: the last release's tag (the newest `v<number>…` tag this commit comes
   * after), where this work left the default branch (`origin/main at 1a2b3c4`), or both, each said. */
  since: string;
  /** The migrations that went out with them, in order. */
  shipped: string[];
  /** What breaks an installed store, one line each; none when all is well. */
  problems: string[];
};

/** git in `repo`: its answer, or null when it fails (a question that has no answer here). */
const ask = (repo: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
};
/** The same, for an answer that must come: a failure is thrown, never read as an empty one. */
const must = (repo: string, args: string[]): string => {
  const out = ask(repo, args);
  if (out === null) throw new Error(`git ${args.slice(0, 2).join(" ")} failed in ${repo}`);
  return out;
};
const unix = (text: string) => text.replaceAll("\r\n", "\n");

/**
 * The commits whose migrations have gone out, each with its name. An app that tags its releases is updated from its
 * default branch all the same (alone/update.ts takes the published main): what the default branch holds has gone out
 * as much as what a tag holds, so both count where both are there.
 *  - the newest `v<number>…` tag HEAD comes after;
 *  - where HEAD left the default branch as last fetched (`origin/HEAD`, else `origin/main`, else `origin/master`).
 *    On that branch's own commit with nothing changed in the folder, there is no work to compare: it does not count.
 */
function references(repo: string): { commit: string; since: string }[] {
  const out: { commit: string; since: string }[] = [];
  const tag = ask(repo, ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "HEAD"])?.trim();
  const tagged = tag ? ask(repo, ["rev-parse", "--verify", "--quiet", `${tag}^{commit}`])?.trim() : null;
  if (tag && tagged) out.push({ commit: tagged, since: tag });
  const head = ask(repo, ["rev-parse", "HEAD"])?.trim();
  if (!head) return out;
  for (const branch of [ask(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.trim(), "origin/main", "origin/master"]) {
    const from = branch ? ask(repo, ["merge-base", "HEAD", branch])?.trim() : null;
    if (!from) continue;
    const changed = from !== head || must(repo, ["status", "--porcelain", "--untracked-files=all", "--", "."]).trim() !== "";
    if (changed && from !== tagged) out.push({ commit: from, since: `${branch} at ${from.slice(0, 7)}` });
    break;
  }
  return out;
}

/**
 * The migrations of the app at `repo` (its `migrations` folder) against those that went out, or null when that cannot
 * be asked: no git, or neither a release's tag nor the default branch (a shallow clone, as a CI's default checkout
 * is), or, for an app without a tag, the default branch's own commit with nothing changed. A caller says that skip by
 * name (`it.skipIf(released === null)`). With a tag there is always an answer, `problems` empty when all is well.
 */
export function releasedMigrations(repo: string): Released | null {
  const refs = references(repo);
  if (!refs.length) return null;
  // Each migration that went out, with its text at the reference nearest to this work (the last one that holds it).
  const went = new Map<string, { text: string; since: string }>();
  for (const ref of refs) {
    // -z: each name ended by a NUL and never quoted, whatever its letters.
    for (const path of must(repo, ["ls-tree", "-r", "-z", "--name-only", ref.commit, "--", DIR]).split("\0")) {
      // The folder's own files alone, as the runner reads them: `migrations/<name>.sql`, nothing below.
      if (!path.startsWith(`${DIR}/`) || !path.endsWith(".sql")) continue;
      const name = path.slice(DIR.length + 1);
      if (name.includes("/")) continue;
      // `./`: from the folder asked, as ls-tree lists, and not from the repository's root.
      went.set(name, { text: must(repo, ["show", `${ref.commit}:./${DIR}/${name}`]), since: ref.since });
    }
  }
  const shipped = [...went.keys()].sort();
  const now = existsSync(join(repo, DIR)) ? readdirSync(join(repo, DIR)).filter((f) => f.endsWith(".sql")).sort() : [];
  const problems: string[] = [];
  for (const name of shipped) {
    const was = went.get(name)!;
    if (!now.includes(name)) problems.push(`${DIR}/${name}: removed since ${was.since}; a store installed before then ran it`);
    else if (unix(readFileSync(join(repo, DIR, name), "utf8")) !== unix(was.text))
      problems.push(`${DIR}/${name}: changed since ${was.since}; an installed store will never run the change, write a new migration`);
  }
  const last = shipped.at(-1);
  if (last !== undefined) for (const name of now) {
    if (!went.has(name) && name < last) problems.push(`${DIR}/${name}: new, but ordered before ${last}, which went out with ${went.get(last)!.since}; a new store and an installed one would run them in different orders`);
  }
  return { since: refs.map((r) => r.since).join(" and "), shipped, problems };
}
