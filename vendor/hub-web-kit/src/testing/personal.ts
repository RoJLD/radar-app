// For an app's test that nothing personal is in its files (@hub/web-kit/testing/personal): the shapes of keys and
// tokens, a file of keys, a personal mail address, the path of a person's home folder. Shapes only: this file travels
// into every app, public ones too, so it can hold no list of names. The names that must not leave a private
// repository are checked at the door of a public one, by whoever holds that list. Read from git: nothing is run. Node
// only.
//
// What it is not: a proof. It reads the files as they are today, not the history; it knows the shapes below and no
// other; a file that is not text by its name is not read. It is there to stop the common mistake early.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** A file that is a key or a set of environment values by its name; a template of one (.env.example) is not. */
const KEY_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]+)?|id_(rsa|ed25519|ecdsa|dsa)|[^/]+\.(pem|key|p12|pfx|jks))$/i;

/** A name that is nobody's: a placeholder in a doc, or an account every machine of a kind has. */
const NOBODY = "user|username|name|you|me|public|Public|default|Default|example|shared|Shared|administrator|Administrator|runneradmin|runner|node|app|site|pwuser|ubuntu|vscode|vagrant|docker|git|circleci|jovyan|ec2-user|www-data";
const PERSON = String.raw`(?!(?:${NOBODY})(?![\p{L}\d._-]))[\p{L}\d][\p{L}\d._-]*`;
/** A home folder as Windows writes it, with either slash, and as Git Bash (`/c/Users/…`) and WSL (`/mnt/c/Users/…`) do. */
const WINDOWS_HOME = new RegExp(String.raw`(?:[A-Za-z]:|(?<![\w.])\/(?:mnt\/)?[a-z])[\\/]+Users[\\/]+${PERSON}`, "u");
/** A home folder on Linux and macOS: `/home/<name>` or `/Users/<name>`, lowercase and capital as those systems write
 * them (so not a page's own route), at the start of a path (so not inside an import's or a source's). */
const POSIX_HOME = new RegExp(String.raw`(?<![\w.@~-])\/(?:home|Users)\/${PERSON}(?![\p{L}\d._-])`, "u");

/** The code that writes a key, not a key: the header closed at once, or followed by a value put in. */
const KEY_WRITTEN_BY_CODE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:["'`]|(?:\\r)?(?:\\n)?\$\{)/;
const SHAPES: [RegExp, string][] = [
  [/(?<![A-Za-z0-9])sk-ant-[\w-]{20,}|(?<![A-Za-z0-9])sk-proj-[\w-]{20,}|(?<![A-Za-z0-9])sk_live_\w{20,}|(?<![A-Za-z0-9])AIza[\w-]{35}/, "the shape of an API key"],
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{30,}|(?<![A-Za-z0-9])github_pat_\w{40,}/, "the shape of a GitHub token"],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/, "the shape of an npm token"],
  [/(?<![A-Z0-9])A[KS]IA[0-9A-Z]{16}(?![A-Z0-9])/, "the shape of an AWS key"],
  [/(?<![A-Za-z0-9])(?:xox[abeprs]|xapp)-[\w-]{20,}/, "the shape of a Slack token"],
  [WINDOWS_HOME, "the path of a person's home folder"],
  [POSIX_HOME, "the path of a person's home folder"],
];
const MAIL_AT = /@(?:gmail|googlemail|live|outlook|hotmail|yahoo|icloud|me|proton|protonmail|pm|gmx|aol|yandex|fastmail|orange|free|sfr|laposte|wanadoo)\.[a-z]{2,}\b/gi;
/** A personal mail address: the provider is looked for first, then one character before the @. Never a pattern that
 * starts on the name: on a long line without spaces that would be read again from every character. */
const hasPersonalMail = (line: string) => {
  if (!line.includes("@")) return false;
  for (const m of line.matchAll(MAIL_AT)) if (m.index > 0 && /[\w.+-]/.test(line[m.index - 1]!)) return true;
  return false;
};
/** What a line says to be left alone, with its reason beside it; the two other marks are those of tools the hub's
 * repositories already use. The whole line is then left alone: a mark is for a line a person has read. */
const ALLOWED = /personal:allow|gitleaks:allow|public-check:allow/;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|woff2?|ttf|otf|eot|zip|gz|tgz|tar|bz2|xz|7z|pdf|mp[34]|wav|ogg|webm|glb|onnx|db|sqlite)$/i;
/** A file whose name says text and that could not be read as text: said, never passed over in silence. */
const TEXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|md|txt|ya?ml|toml|ini|env|html?|css|sql|ps1|psm1|py|sh|bash|cmd|bat|csv|tsv|xml|svg)$|(^|\/)\.(env|npmrc)[^/]*$/i;
/** What `trackedText` gives for such a file, which `personal` then names. No text holds a NUL, so no file is taken for it. */
export const UNREAD = "\0unread";
/** Past this size a file is not read (and is named, when its name says text). */
const MOST = 20_000_000;

export type PersonalOptions = {
  /** Files a person has read and that stay as they are, by their path: none of their findings is given. For a public
   * certificate named `.pem`, a fixture that cannot carry a comment (JSON), a large text file. Say why beside each. */
  allow?: string[];
};

/** The lines of `sources` (path to text) that hold something personal, as `path:line: what`. Never the value. */
export function personal(sources: Record<string, string>, options: PersonalOptions = {}): string[] {
  const out: string[] = [];
  const allowed = new Set(options.allow ?? []);
  for (const [path, text] of Object.entries(sources)) {
    if (allowed.has(path)) continue;
    if (KEY_FILE.test(path)) out.push(`${path}: a file of keys or of environment values, tracked by git`);
    if (text === UNREAD) {
      out.push(`${path}: a text file that was not read (over ${MOST / 1_000_000} MB, not text inside, or not readable): nothing can be said of it`);
      continue;
    }
    text.split("\n").forEach((line, i) => {
      if (ALLOWED.test(line)) return;
      const say = (what: string) => out.push(`${path}:${i + 1}: ${what}`);
      if (line.includes("PRIVATE KEY") && /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(line) && !KEY_WRITTEN_BY_CODE.test(line)) say("a private key");
      for (const [shape, what] of SHAPES) if (shape.test(line)) say(what);
      if (hasPersonalMail(line)) say("a personal mail address");
    });
  }
  return [...new Set(out)];
}

/** A file's bytes as text: UTF-8, or UTF-16 when its first bytes say so (Windows tools write it); null when it holds
 * a NUL otherwise, which no text does. */
function textOf(bytes: Buffer): string | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  return bytes.includes(0) ? null : bytes.toString("utf8");
}

/** git, for this folder alone: a hook that runs the tests hands on GIT_DIR and its kin, which would make git answer
 * for another repository than the one asked. */
const git: (args: string[]) => string = (args) => {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C" };
  for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX|NAMESPACE)$/.test(k)) delete env[k];
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
};

/**
 * The files git tracks in `repo` (path to text), or null when `repo` is in no git repository, is not there, or git is
 * not installed: the one case a caller may skip. Any other failure of git is thrown, so that a check built on this
 * fails and never passes for want of an answer (`run` is git; a test hands in another).
 *  - Left out: what is not the app's (`vendor/`, lock files), and another repository held inside (a submodule).
 *  - A file that is not text by its name (a picture, an archive, a database) and a link keep their path with an empty
 *    text: they are not read, but a key file among them is still named.
 *  - A file whose name says text and that is over 20 MB, not text inside, or cannot be read is given as `UNREAD`.
 */
export function trackedText(repo: string, run: (args: string[]) => string = git): Record<string, string> | null {
  try {
    run(["-C", repo, "rev-parse", "--is-inside-work-tree"]);
  } catch (e) {
    // Skipped for three reasons alone: git is not installed, the folder is not there, or it is in no repository. Any
    // other refusal (an owner git does not trust, a broken configuration) is thrown: the check must not pass on it.
    const said = String((e as { stderr?: unknown }).stderr ?? "");
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || /not a git repository|cannot change to/i.test(said)) return null;
    throw e;
  }
  const out: Record<string, string> = {};
  // -s: each file's kind (a link, another repository); -z: each entry ended by a NUL, its name never quoted.
  for (const entry of run(["-C", repo, "ls-files", "-s", "-z"]).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const mode = entry.slice(0, 6), path = entry.slice(tab + 1);
    if (tab < 0 || mode === "160000" || /^vendor\/|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/.test(path)) continue;
    out[path] = "";
    if (mode === "120000" || BINARY.test(path)) continue;
    const file = join(repo, path);
    let text: string | null;
    try {
      text = statSync(file).size > MOST ? null : textOf(readFileSync(file));
    } catch (e) {
      // Tracked and not on disk (deleted, not committed yet): nothing to read. Any other failure is not « no file ».
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      out[path] = UNREAD;
      continue;
    }
    out[path] = text ?? (TEXT.test(path) ? UNREAD : "");
  }
  return out;
}
