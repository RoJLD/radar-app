// A fake of the part of GitHub's REST API the export and the restore use (refs, commits, trees, contents, blobs), in
// memory: their tests never reach the network. Its error bodies are GitHub's (fixtures/github).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "github");
const body = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
const sha = (v: unknown): string => createHash("sha1").update(JSON.stringify(v)).digest("hex");

interface Commit {
  tree: string;
  parents: string[];
  message: string;
}

export interface FakeGithubOptions {
  repo: string;
  token: string;
  /** The repo starts with no commit (« Git Repository is empty »). */
  empty?: boolean;
  branch?: string;
  /** The token may read but not write (403 on the writes). */
  readOnly?: boolean;
  /** Another push moves the branch between the export's read and its move (422). */
  raceOnce?: boolean;
  /** Files of this many bytes or more are left out of the contents API's answer, as GitHub does over 1 MB. */
  largeFrom?: number;
}

export function fakeGithub(o: FakeGithubOptions) {
  const trees = new Map<string, Record<string, string>>();
  const commits = new Map<string, Commit>();
  const refs = new Map<string, string>();
  const requests: { method: string; path: string; authorization: string | null; body: string | null }[] = [];
  const blobs = new Map<string, string>();
  let race = o.raceOnce ?? false;
  const filesAt = (branch: string): Record<string, string> | null => {
    const head = refs.get(branch);
    return head ? trees.get(commits.get(head)!.tree)! : null;
  };

  const addTree = (files: Record<string, string>): string => {
    const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
    const s = sha(sorted);
    trees.set(s, sorted);
    return s;
  };
  const addCommit = (c: Commit): string => {
    const s = sha(c);
    commits.set(s, c);
    return s;
  };
  if (!o.empty) refs.set(o.branch ?? "main", addCommit({ tree: addTree({ "notes.md": "my own notes\n" }), parents: [], message: "Initial commit" }));

  const reply = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === "string" ? init.body : null;
    requests.push({ method, path: url.pathname, authorization: headers.get("authorization"), body: raw });
    if (url.origin !== "https://api.github.com") return reply(404, body("not-found"));
    if (headers.get("authorization") !== `Bearer ${o.token}`) return reply(401, body("bad-credentials"));
    const prefix = `/repos/${o.repo}`;
    if (!url.pathname.startsWith(prefix)) return reply(404, body("not-found"));
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    const json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const writes = method !== "GET";
    if (writes && o.readOnly) return reply(403, body("forbidden"));

    if (method === "GET" && path === "") return reply(200, { full_name: o.repo, private: true, size: refs.size });
    let m = /^\/git\/ref\/heads\/(.+)$/.exec(path);
    if (method === "GET" && m) {
      if (!refs.size) return reply(409, body("empty-repo"));
      const head = refs.get(m[1]!);
      return head ? reply(200, { ref: `refs/heads/${m[1]}`, object: { sha: head, type: "commit" } }) : reply(404, body("not-found"));
    }
    m = /^\/contents\/(.+)$/.exec(path);
    if (method === "GET" && m) {
      // the restore's read: a file at a branch, base64 inline up to 1 MB, left out over it (the blob has it)
      const files = filesAt(url.searchParams.get("ref") ?? o.branch ?? "main");
      const text = files?.[m[1]!];
      if (text === undefined) return reply(404, body("not-found"));
      const b64 = Buffer.from(text, "utf8").toString("base64");
      const blob = sha(text);
      blobs.set(blob, b64);
      const large = o.largeFrom !== undefined && Buffer.byteLength(text) >= o.largeFrom;
      return reply(200, { type: "file", path: m[1], sha: blob, ...(large ? { encoding: "none", content: "" } : { encoding: "base64", content: b64.replace(/(.{60})/g, "$1\n") }) });
    }
    const blob = /^\/git\/blobs\/([0-9a-f]+)$/.exec(path);
    if (method === "GET" && blob) {
      const b64 = blobs.get(blob[1]!);
      return b64 ? reply(200, { sha: blob[1], encoding: "base64", content: b64 }) : reply(404, body("not-found"));
    }
    if (method === "PUT" && m) {
      if (refs.size) return reply(422, { message: "Invalid request. \"sha\" wasn't supplied." });
      const content = Buffer.from(String(json.content), "base64").toString("utf8");
      const c = addCommit({ tree: addTree({ [m[1]!]: content }), parents: [], message: String(json.message) });
      refs.set(String(json.branch ?? "main"), c);
      return reply(201, { commit: { sha: c } });
    }
    m = /^\/git\/commits\/([0-9a-f]+)$/.exec(path);
    if (method === "GET" && m) {
      const c = commits.get(m[1]!);
      return c ? reply(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((p) => ({ sha: p })), message: c.message }) : reply(404, body("not-found"));
    }
    if (method === "POST" && path === "/git/trees") {
      const base = trees.get(String(json.base_tree));
      if (!base) return reply(422, { message: "base_tree is not a valid tree" });
      const files = { ...base };
      for (const e of json.tree as { path: string; content: string; mode: string; type: string }[]) {
        if (e.mode !== "100644" || e.type !== "blob") return reply(422, { message: "bad tree entry" });
        files[e.path] = e.content;
      }
      return reply(201, { sha: addTree(files) });
    }
    if (method === "POST" && path === "/git/commits") {
      if (!trees.has(String(json.tree))) return reply(422, { message: "tree is not a valid tree" });
      return reply(201, { sha: addCommit({ tree: String(json.tree), parents: json.parents as string[], message: String(json.message) }) });
    }
    m = /^\/git\/refs\/heads\/(.+)$/.exec(path);
    if (method === "PATCH" && m) {
      const branch = m[1]!;
      if (race) {
        race = false;
        refs.set(branch, addCommit({ tree: commits.get(refs.get(branch)!)!.tree, parents: [refs.get(branch)!], message: "someone else" }));
      }
      const next = commits.get(String(json.sha));
      if (!next) return reply(422, { message: "Object does not exist" });
      if (json.force !== false || !next.parents.includes(refs.get(branch) ?? "")) return reply(422, { message: "Update is not a fast forward" });
      refs.set(branch, String(json.sha));
      return reply(200, { ref: `refs/heads/${branch}`, object: { sha: json.sha } });
    }
    return reply(404, body("not-found"));
  };

  return {
    fetch,
    requests,
    /** The branch's files at its head. */
    files(branch = o.branch ?? "main"): Record<string, string> {
      const head = refs.get(branch);
      return head ? trees.get(commits.get(head)!.tree)! : {};
    },
    /** The branch's commit messages, newest first. */
    log(branch = o.branch ?? "main"): string[] {
      const out: string[] = [];
      for (let s = refs.get(branch); s; s = commits.get(s)!.parents[0]) out.push(commits.get(s)!.message);
      return out;
    },
  };
}
