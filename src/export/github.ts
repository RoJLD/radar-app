// The private export to a GitHub repo of the user's own (SPEC §8.1): the user's follows and seen history as readable files, pushed as one commit through GitHub's
// REST API, with a token the user adds to the host's environment. No GitHub sign-in, no OAuth app.
//
// Where (the host's configuration, never in git):
//   RADAR_GITHUB_REPO     owner/name of the private repo (created by the user)
//   RADAR_GITHUB_BRANCH   its branch (default main)
//   RADAR_GITHUB_TOKEN    a fine-grained token with Contents: read and write on that repo only (the user's secret)
//   RADAR_GITHUB_ACCOUNT  passkey mode only: the account whose data goes there (the host's owner)
import type { Follow, Item } from "../core/model.ts";
import type { SourceStore } from "../store/sources.ts";
import type { Store } from "../store/store.ts";

/** The export files' format; a change of meaning is 2. */
export const EXPORT_FORMAT = "radar-github-export/1";
/** Where the files go in the repo. */
export const EXPORT_DIR = "radar";
const API = "https://api.github.com";
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?!\/|.*\/\/|.*\.\.|.*\/$|.*\.lock$)[A-Za-z0-9._/-]{1,200}$/;

export interface GithubConfig {
  repo: string | null;
  branch: string;
  token: string | null;
  /** The account the export is for in passkey mode (null: the local user only). */
  account: string | null;
  /** What is missing or wrong, by variable: nothing is exported while it is not empty. */
  missing: string[];
}

/** The export's configuration from the environment: never throws, says what is missing. */
export interface GithubEnv {
  RADAR_GITHUB_REPO?: string;
  RADAR_GITHUB_BRANCH?: string;
  RADAR_GITHUB_TOKEN?: string;
  RADAR_GITHUB_ACCOUNT?: string;
}

export function githubConfigFrom(env: GithubEnv): GithubConfig {
  const missing: string[] = [];
  const repoRaw = env.RADAR_GITHUB_REPO?.trim() || null;
  const branchRaw = env.RADAR_GITHUB_BRANCH?.trim() || "main";
  const token = env.RADAR_GITHUB_TOKEN?.trim() || null;
  let repo: string | null = null;
  if (!repoRaw) missing.push("RADAR_GITHUB_REPO");
  else if (!REPO.test(repoRaw)) missing.push("RADAR_GITHUB_REPO (owner/name)");
  else repo = repoRaw;
  const branch = BRANCH.test(branchRaw) ? branchRaw : "main";
  if (!BRANCH.test(branchRaw)) missing.push("RADAR_GITHUB_BRANCH (a branch name)");
  if (!token) missing.push("RADAR_GITHUB_TOKEN");
  return { repo, branch, token, account: env.RADAR_GITHUB_ACCOUNT?.trim() || null, missing };
}

/** What the page and the CLI may show of the configuration: never the token. */
export function publicConfig(c: GithubConfig): { repo: string | null; branch: string; missing: string[] } {
  return { repo: c.repo, branch: c.branch, missing: c.missing };
}

// --- the files ---

export interface ExportSource {
  source: string;
  ref: string;
  settings: Record<string, unknown>;
}

export interface ExportInput {
  follows: (Follow & { sources: ExportSource[] })[];
  /** The user's items, those of the follows « À voir » included: the seen ones are the history. */
  items: Item[];
}

export interface ExportCounts {
  follows: number;
  active: number;
  watchlist: number;
  seen: number;
}

export interface ExportFiles {
  files: Record<string, string>;
  counts: ExportCounts;
}

const json = (v: unknown): string => JSON.stringify(v, null, 2) + "\n";
const when = (i: Item): string => i.publishedAt ?? i.createdAt;
const cell = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");

function progressText(f: Follow): string {
  if (!f.progress) return "";
  return `${f.progress.done} / ${f.progress.total} ${f.progress.unit}`;
}

/**
 * The files of one export: `radar/follows.json`, `radar/history.json` and `radar/README.md`. Their text depends only
 * on the data (no time in them, a stable order), so an export with nothing new changes nothing in the repo.
 */
export function exportFiles({ follows, items }: ExportInput): ExportFiles {
  const ordered = [...follows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const names = new Map(follows.map((f) => [f.id, f.name]));
  const seen = items
    .filter((i) => i.seen)
    .sort((a, b) => when(b).localeCompare(when(a)) || a.id.localeCompare(b.id));
  const followsOut = ordered.map((f) => ({
    id: f.id,
    name: f.name,
    category: f.category,
    kind: f.kind,
    status: f.status,
    progress: f.progress,
    link: f.link,
    ...(f.relevance && { relevance: f.relevance }), // optional in the format: absent, the follow keeps everything
    ...(f.report && { report: f.report }),
    createdAt: f.createdAt,
    sources: [...f.sources]
      .sort((a, b) => a.source.localeCompare(b.source) || a.ref.localeCompare(b.ref))
      .map((s) => ({ source: s.source, ref: s.ref, settings: s.settings })),
  }));
  const history = seen.map((i) => ({
    id: i.id,
    followId: i.followId,
    follow: names.get(i.followId) ?? null,
    source: i.source,
    externalId: i.externalId,
    title: i.title,
    detail: i.detail,
    url: i.url,
    publishedAt: i.publishedAt,
    createdAt: i.createdAt,
    // optional in the format: what the user said of it, and when they kept it
    ...(i.feedback && { feedback: i.feedback }),
    ...(i.savedAt && { savedAt: i.savedAt }),
    ...(i.audioUrl && { audioUrl: i.audioUrl }),
  }));
  const counts: ExportCounts = {
    follows: follows.length,
    active: follows.filter((f) => f.status !== "watchlist").length,
    watchlist: follows.filter((f) => f.status === "watchlist").length,
    seen: seen.length,
  };
  const rows = ordered.map(
    (f) =>
      `| ${cell(f.name)} | ${f.category} | ${cell(f.kind ?? "")} | ${f.status === "watchlist" ? "À voir" : "Suivi"} | ${cell(progressText(f))} | ${f.link ? `[ouvrir](${f.link})` : ""} |`,
  );
  const recent = seen.slice(0, 20).map((i) => `- ${when(i).slice(0, 10)} · ${cell(names.get(i.followId) ?? "?")} · ${cell(i.title)}`);
  const readme = [
    "# Radar : mes suivis",
    "",
    `Export privé de Radar (format \`${EXPORT_FORMAT}\`) : ${counts.follows} suivi${counts.follows > 1 ? "s" : ""}, dont ${counts.watchlist} « À voir », et ${counts.seen > 1 ? `${counts.seen} nouveautés vues` : `${counts.seen} nouveauté vue`}.`,
    "Les données complètes sont dans `follows.json` (suivis, sources, où tu en es, lien) et `history.json` (ce que tu as vu).",
    "",
    "## Suivis",
    "",
    "| Nom | Catégorie | Type | État | Où tu en es | Lien |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Vu récemment",
    "",
    ...(recent.length ? recent : ["Rien encore."]),
    "",
  ].join("\n");
  return {
    files: {
      [`${EXPORT_DIR}/follows.json`]: json({ format: EXPORT_FORMAT, follows: followsOut }),
      [`${EXPORT_DIR}/history.json`]: json({ format: EXPORT_FORMAT, seen: history }),
      [`${EXPORT_DIR}/README.md`]: readme,
    },
    counts,
  };
}

// --- the push ---

/** GitHub refused or failed: the message says why and what to do, never the token. */
export class GithubError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "GithubError";
  }
}

export interface PushResult {
  repo: string;
  branch: string;
  /** false when the repo already held these files: no commit made. */
  changed: boolean;
  commit: string;
  url: string;
  files: string[];
}

interface Ref {
  object: { sha: string };
}
interface Commit {
  sha: string;
  tree: { sha: string };
}

/** A caller of the repo's REST API, the token in its header only (the restore reads through it too). */
export function client(repo: string, token: string, fetchFn: typeof fetch) {
  return async function gh<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    let r: Response;
    try {
      r = await fetchFn(`${API}/repos/${repo}${path}`, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
          "user-agent": "radar-export",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new GithubError(`GitHub did not answer: ${e instanceof Error ? e.message : String(e)}`, 0);
    }
    const json = (await r.json().catch(() => null)) as T;
    return { status: r.status, json };
  };
}

export function refusal(status: number, json: unknown, repo: string, what: string): GithubError {
  const said = (json as { message?: string } | null)?.message;
  if (status === 401) return new GithubError("GitHub refused the token (expired or revoked): make a new one and set RADAR_GITHUB_TOKEN", 401);
  if (status === 403) return new GithubError(`the token may not write to ${repo}: give it Contents: read and write on that repo${said ? ` (${said})` : ""}`, 403);
  if (status === 404) return new GithubError(`${repo} not found, or the token cannot reach it: check RADAR_GITHUB_REPO and the token's repository access`, 404);
  return new GithubError(`GitHub answered ${status} on ${what}${said ? `: ${said}` : ""}`, status);
}

/** UTF-8 then base64, on Node and Workers alike. */
function b64(s: string): string {
  let bin = "";
  for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin);
}

/**
 * Pushes the files to the repo's branch as one commit (GitHub's Git data API: the branch's head, a tree on its tree,
 * a commit, the branch moved without force). Nothing changed: no commit. An empty repo is started with the summary
 * through the contents API first (the Git data API needs one commit), so the very first export makes two commits.
 */
export async function pushExport(
  config: GithubConfig,
  files: Record<string, string>,
  message: string,
  fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<PushResult> {
  if (config.missing.length || !config.repo || !config.token) throw new GithubError(`the GitHub export is not configured: missing ${config.missing.join(", ")}`, 0);
  const { repo, branch } = config;
  const gh = client(repo, config.token, fetchFn);
  const refPath = `/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;

  let head = await gh<Ref>("GET", refPath);
  if (head.status === 409) {
    // an empty repo: its first commit through the contents API, on the default branch it creates
    const first = Object.keys(files).find((p) => p.endsWith("README.md")) ?? Object.keys(files)[0]!;
    const put = await gh<unknown>("PUT", `/contents/${first.split("/").map(encodeURIComponent).join("/")}`, { message, content: b64(files[first]!), branch });
    if (put.status !== 201 && put.status !== 200) throw refusal(put.status, put.json, repo, "the repo's first commit");
    head = await gh<Ref>("GET", refPath);
  }
  if (head.status === 404) {
    const r = await gh<unknown>("GET", "");
    if (r.status === 200) throw new GithubError(`${repo} has no branch ${branch}: create it, or set RADAR_GITHUB_BRANCH`, 404);
    throw refusal(r.status, r.json, repo, "the repo");
  }
  if (head.status !== 200) throw refusal(head.status, head.json, repo, "the branch");
  const parent = head.json.object.sha;

  const commit = await gh<Commit>("GET", `/git/commits/${parent}`);
  if (commit.status !== 200) throw refusal(commit.status, commit.json, repo, "the branch's last commit");
  const tree = await gh<{ sha: string }>("POST", "/git/trees", {
    base_tree: commit.json.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  if (tree.status !== 201) throw refusal(tree.status, tree.json, repo, "the files");
  const paths = Object.keys(files);
  if (tree.json.sha === commit.json.tree.sha) {
    return { repo, branch, changed: false, commit: parent, url: `https://github.com/${repo}/commit/${parent}`, files: paths };
  }
  const made = await gh<{ sha: string }>("POST", "/git/commits", { message, tree: tree.json.sha, parents: [parent] });
  if (made.status !== 201) throw refusal(made.status, made.json, repo, "the commit");
  const moved = await gh<unknown>("PATCH", `/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, { sha: made.json.sha, force: false });
  if (moved.status === 422) throw new GithubError(`${branch} moved during the export: run it again`, 422);
  if (moved.status !== 200) throw refusal(moved.status, moved.json, repo, "the branch");
  return { repo, branch, changed: true, commit: made.json.sha, url: `https://github.com/${repo}/commit/${made.json.sha}`, files: paths };
}

/** The commit's message: when and what. */
export function commitMessage(counts: ExportCounts, at: Date): string {
  return `Radar export ${at.toISOString().slice(0, 16)}Z: ${counts.follows} follow(s), ${counts.seen} seen`;
}

/** The user's follows (with their sources) and items, read from the store. */
export async function collectExport(store: Store, sources: SourceStore, userId: string): Promise<ExportInput> {
  const follows = await store.listFollows(userId);
  return {
    follows: await Promise.all(follows.map(async (f) => ({ ...f, sources: (await sources.list(userId, f.id)).map(({ source, ref, settings }) => ({ source, ref, settings })) }))),
    items: await store.listItems(userId, undefined, { watchlist: true }),
  };
}

/** One export of the user's data to the configured repo: the files built, then pushed as one commit. */
export async function runExport({
  config,
  store,
  sources,
  userId,
  fetch: fetchFn,
  now = () => new Date(),
}: {
  config: GithubConfig;
  store: Store;
  sources: SourceStore;
  userId: string;
  fetch?: typeof fetch;
  now?: () => Date;
}): Promise<PushResult & { counts: ExportCounts }> {
  const { files, counts } = exportFiles(await collectExport(store, sources, userId));
  return { ...(await pushExport(config, files, commitMessage(counts, now()), fetchFn)), counts };
}
