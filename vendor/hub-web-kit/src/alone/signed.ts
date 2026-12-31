// Which published version an update may take (ADR-2026-12-26-signed-updates). The owner signs a version by a
// git tag, signed/<time>, with a key that is on no server; allowed_signers, at the app's root, holds its public half in
// OpenSSH's own format. Whoever takes the GitHub account can push code and tags, never that signature.
//
// - The keys are read in the version installed here, never in the one offered: a new key comes with a version that a
//   known key signed.
// - Until this copy holds a signed version, it updates as before. From the first one on, it takes signed versions only:
//   refs/hub/signed, a ref of this clone that no fetch writes, says so.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, type Exec } from "../ai/node.ts";

export const SIGNERS = "allowed_signers";
export const SEEN = "refs/hub/signed";
const OFFERED = "refs/hub/offered/";

export interface Choice {
  /** This copy takes signed versions only. */
  signedOnly: boolean;
  /** The commit to take; the installed one when nothing may be taken. */
  to: string;
  /** Its signature; null: taken unsigned, as before the first signed version, or nothing to take. */
  signed: { tag: string; by: string } | null;
  /** Published commits left out, because no known key signed them. */
  waiting: number;
  /** Signed tags refused, each with its reason. */
  refused: string[];
}

/** One tag object against the keys: who signed it, or why it counts for nothing. */
async function check(root: string, exec: Exec, oid: string, name: string, keys: string): Promise<{ by: string } | { why: string }> {
  const text = (await exec("git", ["cat-file", "tag", oid], { cwd: root })).out;
  // Another tag of the owner, served under this name.
  if (!(text.split("\n\n")[0] ?? "").split("\n").includes(`tag ${name}`)) return { why: "it was made under another name" };
  // An OpenPGP or X.509 signature would be checked against this person's own keyring, not against the keys.
  if ((text.match(/^-----BEGIN [^\n]*$/gm) ?? []).join() !== "-----BEGIN SSH SIGNATURE-----") return { why: "it has no SSH signature" };
  const dir = mkdtempSync(join(tmpdir(), "signers-"));
  try {
    const file = join(dir, SIGNERS);
    writeFileSync(file, keys);
    const r = await exec("git", ["-c", `gpg.ssh.allowedSignersFile=${file.replaceAll("\\", "/")}`, "verify-tag", oid], { cwd: root });
    const said = `${r.out}\n${r.err}`.trim();
    const by = /^Good "git" signature for (\S+) with /m.exec(said)?.[1];
    return r.code === 0 && by ? { by } : { why: said.split(/\r?\n/).at(-1) || "its signature was not verified" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Fetches the signed tags of `remote` and chooses what may follow `from`, the installed commit, up to `tip`, the published one. */
export async function chooseVersion(root: string, remote: string, from: string, tip: string, exec: Exec = execFile): Promise<Choice> {
  const git = (...a: string[]) => exec("git", a, { cwd: root });
  const must = async (...a: string[]) => {
    const r = await git(...a);
    if (r.code !== 0) throw new Error(`git ${a[0]} failed: ${(r.err || r.out).trim().split(/\r?\n/).at(-1)}`);
    return r.out.trim();
  };
  const within = async (a: string, b: string) => (await git("merge-base", "--is-ancestor", a, b)).code === 0;
  const count = async (a: string, b: string) => Number(await must("rev-list", "--count", `${a}..${b}`));

  const already = (await git("rev-parse", "--quiet", "--verify", SEEN)).code === 0;
  await must("fetch", "--quiet", "--no-tags", "--prune", remote, `+refs/tags/signed/*:${OFFERED}signed/*`);
  const offered: { oid: string; commit: string; name: string; ahead: number; behind: number }[] = [];
  const refs = await must("for-each-ref", "--format=%(objecttype) %(objectname) %(*objecttype) %(*objectname) %(refname)", OFFERED);
  for (const line of refs.split("\n")) {
    const [type, oid, target, commit, ref] = line.trim().split(" ");
    if (type !== "tag" || target !== "commit" || !oid || !commit || !ref || !(await within(commit, tip))) continue;
    const ahead = commit !== from && (await within(from, commit));
    // A copy that takes signed versions only has no use for the one it holds, nor for those before it.
    if (!ahead && (already || !(await within(commit, from)))) continue;
    offered.push({ oid, commit, name: ref.slice(OFFERED.length), ahead: await count(from, commit), behind: await count(commit, from) });
  }
  offered.sort((a, b) => b.ahead - a.ahead || a.behind - b.behind);

  const mine = await git("show", `${from}:${SIGNERS}`);
  if (already && mine.code !== 0) throw new Error(`this copy takes signed versions only, and its ${SIGNERS} is gone`);
  const refused: string[] = [];
  for (const o of offered) {
    // Before the first signed version its own list is believed, as everything the app published was until then.
    const keys = mine.code === 0 ? mine : await git("show", `${o.commit}:${SIGNERS}`);
    const verdict = keys.code === 0 ? await check(root, exec, o.oid, o.name, keys.out) : { why: `its version has no ${SIGNERS}` };
    if ("why" in verdict) {
      refused.push(`${o.name}: ${verdict.why}`);
      continue;
    }
    const to = o.ahead ? o.commit : from;
    return { signedOnly: true, to, signed: { tag: o.name, by: verdict.by }, waiting: await count(to, tip), refused };
  }
  return { signedOnly: already, to: already ? from : tip, signed: null, waiting: already ? await count(from, tip) : 0, refused };
}

/** Remembers that this copy holds a signed version: called once that version is in place. */
export async function keepSigned(root: string, choice: Pick<Choice, "to" | "signed">, exec: Exec = execFile): Promise<void> {
  if (!choice.signed) return;
  const r = await exec("git", ["update-ref", SEEN, choice.to], { cwd: root });
  if (r.code !== 0) throw new Error(`git update-ref failed: ${r.err.trim()}`);
}

/** What an update says of the signature. */
export function sayChoice(c: Choice, from: string): string[] {
  const lines = c.refused.map((r) => `signature refused, ${r}`);
  if (c.signed && c.to !== from) lines.push(`signed by ${c.signed.by} (${c.signed.tag})`);
  if (c.waiting) lines.push(`${c.waiting} published commit(s) not taken: no known key signed them yet`);
  if (!c.signedOnly && c.to !== from) lines.push("not signed: this app has no signed version yet, taken as before");
  return lines;
}
