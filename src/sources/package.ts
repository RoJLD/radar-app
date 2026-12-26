// The tools an app is built with: their new versions and their known flaws, from the registries' own public services.
// npm: the package's dist-tags and the bulk advisories `npm audit` asks for; PyPI: the project's release feed (its
// robots.txt disallows its JSON) and OSV's public API for its flaws; GitHub: the repository's latest release (its REST API, no key, 60 calls an hour).
// A version is told once per « major.minor »: a patch alone says nothing, a flaw in the version one uses always does.
import { XMLParser } from "fast-xml-parser";
import { InputError } from "../core/model.ts";
import { SourceError, USER_AGENT, readCapped, sha256, type Adapter, type Entry } from "../core/sources.ts";

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 4 * 1024 * 1024;
export const REGISTRIES = ["npm", "pypi", "github"] as const;
type Registry = (typeof REGISTRIES)[number];

const NAME: Record<Registry, RegExp> = {
  npm: /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i,
  pypi: /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i,
  github: /^[a-z0-9-]+\/[\w.-]+$/i,
};
const VERSION = /^\d+(?:\.\d+){0,3}(?:[-.+]?[a-z0-9.+-]+)?$/i;

/** « npm:name », « pypi:name » or « github:owner/name », from that or from the package's page. */
export function packageRef(ref: string): string {
  const s = ref.trim();
  const given = /^(npm|pypi|github):(.+)$/i.exec(s);
  let registry = given?.[1]?.toLowerCase() as Registry | undefined;
  let name = given?.[2]?.trim() ?? "";
  if (!registry) {
    try {
      const u = new URL(s);
      const path = decodeURIComponent(u.pathname).split("/").filter(Boolean);
      const host = u.hostname.replace(/^www\./, "").toLowerCase();
      if (host === "npmjs.com" && path[0] === "package") [registry, name] = ["npm", path.slice(1, path[1]?.startsWith("@") ? 3 : 2).join("/")];
      else if (host === "pypi.org" && path[0] === "project") [registry, name] = ["pypi", path[1] ?? ""];
      else if (host === "github.com") [registry, name] = ["github", path.slice(0, 2).join("/").replace(/\.git$/, "")];
    } catch {
      /* not an address: refused below */
    }
  }
  if (!registry || name.length > 200 || !NAME[registry].test(name)) throw new InputError("ref", "must be npm:<package>, pypi:<project>, github:<owner>/<repository>, or its page on npmjs.com, pypi.org or github.com");
  return `${registry}:${registry === "pypi" ? name.toLowerCase().replace(/[._-]+/g, "-") : name}`;
}

/** The version one uses, without its range sign (« ^4.12.1 » reads « 4.12.1 »); "" when none is given. */
export function usedVersion(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  const s = typeof v === "string" ? v.trim().replace(/^[\^~=v]+\s*/, "") : "";
  if (!VERSION.test(s) || s.length > 60) throw new InputError("settings.version", "must be a version, such as 4.12.1");
  return s;
}

const numbers = (v: string): number[] | null => /^v?(\d+(?:\.\d+)*)$/.exec(v)?.[1]!.split(".").map(Number) ?? null;
const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/** The entry that tells a version: its id holds the major and the minor only. */
function releaseEntry(ref: string, version: string, used: string, url: string, more: Partial<Entry> = {}): Entry {
  const n = numbers(version);
  const mine = numbers(used);
  const size = !n || !mine || compare(n, mine) <= 0 ? "Nouvelle version" : n[0] !== mine[0] ? "Nouvelle version majeure" : "Nouvelle version";
  return {
    externalId: `${ref}@${n ? n.slice(0, 2).join(".") : version}`.slice(0, 500),
    kind: "announcement",
    title: `${ref.slice(ref.indexOf(":") + 1)} ${version.replace(/^v(?=\d)/, "")}`.slice(0, 300),
    detail: [size, used && `tu utilises la ${used}`].filter(Boolean).join(" · "),
    url,
    ...more,
  };
}

async function ask(url: string, fetchFn: typeof fetch, init: RequestInit = {}): Promise<string> {
  const res = await fetchFn(url, { ...init, headers: { "user-agent": USER_AGENT, ...init.headers }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const host = new URL(url).hostname;
  if (res.status === 404) throw new SourceError(`${host} knows no such package, or it has no release`);
  if (!res.ok) throw new SourceError(`${host} answered HTTP ${res.status}`);
  return readCapped(res, MAX_BYTES, `${host}'s answer`);
}

const json = async <T>(url: string, fetchFn: typeof fetch, init?: RequestInit): Promise<T> => {
  const text = await ask(url, fetchFn, init);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SourceError(`${new URL(url).hostname} did not answer in JSON`);
  }
};

const SEVERITY: Record<string, string> = { critical: "critique", high: "élevée", moderate: "modérée", low: "faible" };

interface Advisory {
  url?: string;
  title?: string;
  severity?: string;
  vulnerable_versions?: string;
}

/** More flaws than this in one version are told together. */
const APART = 3;
const RANK = ["critical", "high", "moderate", "low"];

/** The advisories on one version, each an alert; many are one, told again when another is found. */
export async function advisoryEntries(ref: string, version: string, list: Advisory[]): Promise<Entry[]> {
  const name = ref.slice(ref.indexOf(":") + 1);
  const each = list.flatMap((a): Entry[] => {
    const id = /GHSA(?:-[a-z0-9]{4}){3}/i.exec(a.url ?? "")?.[0];
    if (!id || !a.title) return [];
    const severity = SEVERITY[a.severity ?? ""];
    return [{
      externalId: `${ref}:${id}`,
      kind: "alert",
      title: `Faille dans ${name} ${version} : ${a.title}`.slice(0, 300),
      detail: [severity && `Gravité ${severity}`, a.vulnerable_versions && `versions touchées : ${a.vulnerable_versions}`].filter(Boolean).join(" · ").slice(0, 300),
      url: a.url!,
    }];
  });
  if (each.length <= APART) return each;
  const known = list.filter((a) => a.title).sort((a, b) => (RANK.indexOf(a.severity ?? "") + 5) % 5 - (RANK.indexOf(b.severity ?? "") + 5) % 5);
  const counts = RANK.flatMap((s) => {
    const n = known.filter((a) => a.severity === s).length;
    return n ? [`${n} de gravité ${SEVERITY[s]}`] : [];
  });
  return [{
    externalId: `${ref}:${(await sha256(each.map((e) => e.externalId).sort().join("\n"))).slice(0, 32)}`,
    kind: "alert",
    title: `${each.length} failles connues dans ${name} ${version}`,
    detail: counts.join(", ").slice(0, 300),
    summary: known.map((a) => a.title).join(" · ").slice(0, 5000),
    url: `https://osv.dev/list?ecosystem=${ref.startsWith("npm:") ? "npm" : "PyPI"}&q=${encodeURIComponent(name)}`,
  }];
}

interface OsvAnswer {
  vulns?: { id?: string; summary?: string; withdrawn?: string; database_specific?: { severity?: string } }[];
}

/** OSV's flaws of one PyPI version. The reviewed ones (GHSA) only: PyPI's own records repeat them, without a severity. */
async function pypiFlaws(name: string, version: string, fetchFn: typeof fetch): Promise<Advisory[]> {
  const { vulns = [] } = await json<OsvAnswer>("https://api.osv.dev/v1/query", fetchFn, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ package: { name, ecosystem: "PyPI" }, version }),
  });
  return vulns.filter((v) => v.id?.startsWith("GHSA-") && !v.withdrawn).map((v) => ({ url: `https://github.com/advisories/${v.id}`, title: v.summary, severity: v.database_specific?.severity?.toLowerCase() }));
}

async function fromNpm(ref: string, used: string, fetchFn: typeof fetch): Promise<Entry[]> {
  const name = ref.slice(4);
  const { latest } = await json<{ latest?: string }>(`https://registry.npmjs.org/-/package/${name.replace("/", "%2f")}/dist-tags`, fetchFn);
  if (!latest) throw new SourceError("npm names no latest version of this package");
  const version = used || latest;
  const found = await json<Record<string, Advisory[]>>("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", fetchFn, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [name]: [version] }),
  });
  return [...(await advisoryEntries(ref, version, found[name] ?? [])), releaseEntry(ref, latest, used, `https://www.npmjs.com/package/${name}`)];
}

async function fromPypi(ref: string, used: string, fetchFn: typeof fetch): Promise<Entry[]> {
  const name = ref.slice(5);
  const doc = new XMLParser({ parseTagValue: false }).parse(await ask(`https://pypi.org/rss/project/${name}/releases.xml`, fetchFn)) as { rss?: { channel?: { item?: unknown } } };
  if (!doc.rss?.channel) throw new SourceError("PyPI did not answer with a release feed");
  const items = [doc.rss.channel.item ?? []].flat() as { title?: string; pubDate?: string }[];
  // The feed is by date: a fix of an old branch may come after the newest version. Trial versions are left out.
  const stable = items.filter((i) => numbers(i.title ?? "")).sort((a, b) => compare(numbers(b.title!)!, numbers(a.title!)!))[0];
  if (!stable) return [];
  const at = Date.parse(stable.pubDate ?? "");
  const version = used || stable.title!;
  return [...(await advisoryEntries(ref, version, await pypiFlaws(name, version, fetchFn))), releaseEntry(ref, stable.title!, used, `https://pypi.org/project/${name}/${stable.title}/`, { publishedAt: Number.isNaN(at) ? null : new Date(at).toISOString() })];
}

async function fromGithub(ref: string, used: string, fetchFn: typeof fetch): Promise<Entry[]> {
  const repo = ref.slice(7);
  const r = await json<{ tag_name?: string; html_url?: string; published_at?: string; body?: string | null }>(`https://api.github.com/repos/${repo}/releases/latest`, fetchFn, { headers: { accept: "application/vnd.github+json" } });
  if (!r.tag_name) throw new SourceError("GitHub names no release of this repository");
  const summary = (r.body ?? "").replace(/\s+/g, " ").trim().slice(0, 5000);
  return [releaseEntry(ref, r.tag_name, used, r.html_url ?? `https://github.com/${repo}/releases`, { publishedAt: r.published_at ?? null, ...(summary && { summary }) })];
}

export const packages: Adapter = {
  id: "package",
  label: "Outil ou bibliothèque (versions et failles)",
  hint: "npm:nom, pypi:nom, github:propriétaire/dépôt, ou l'adresse de sa page",
  families: ["theme"],
  fields: [{ key: "version", label: "La version que tu utilises (facultatif) : Radar te prévient des failles connues qui la touchent (npm et PyPI)", placeholder: "4.12.1" }],
  normalise(ref, settings) {
    const version = usedVersion(settings.version);
    return { ref: packageRef(ref), settings: version ? { version } : {} };
  },
  async fetch({ ref, settings, fetch }) {
    const used = usedVersion(settings.version);
    const read = { npm: fromNpm, pypi: fromPypi, github: fromGithub }[ref.slice(0, ref.indexOf(":")) as Registry];
    return { entries: await read(ref, used, fetch), name: ref.slice(ref.indexOf(":") + 1) };
  },
};

export const MAX_PACKAGES = 40;

/**
 * The packages of a list: a package.json (what the app runs on, not its development tools), or one a line, as a
 * requirements.txt (« django==5.1 ») or as `npm:name@version`, `pypi:name`, `github:owner/name`, a page's address.
 */
export function packagesIn(text: string): { ref: string; settings: Record<string, unknown> }[] {
  const out = new Map<string, { ref: string; settings: Record<string, unknown> }>();
  const add = (ref: string, version = "") => {
    let settings = {};
    try {
      settings = packages.normalise(ref, { version }).settings;
    } catch (e) {
      // « workspace:* », « >=2 <4 », « latest »: the package is followed without a version.
      if (!(e instanceof InputError) || e.field !== "settings.version") throw e;
    }
    out.set(packageRef(ref), { ref: packageRef(ref), settings });
  };
  if (text.trim().startsWith("{")) {
    let deps: unknown;
    try {
      deps = (JSON.parse(text) as { dependencies?: unknown }).dependencies;
    } catch {
      throw new InputError("list", "this package.json is not complete: paste the whole file");
    }
    if (!deps || typeof deps !== "object") throw new InputError("list", "this package.json has no dependencies");
    // What comes from a folder, a link or a repository is not npm's.
    for (const [name, v] of Object.entries(deps)) if (typeof v === "string" && !/^(file|link|workspace|git|github|https?)\b/.test(v)) add(`npm:${name}`, v);
  } else {
    for (const raw of text.split("\n")) {
      const line = raw.replace(/(^|\s)#.*$/, "").trim();
      if (!line || line.startsWith("-")) continue;
      const pinned = /^([a-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(===?|>=|~=|<=|<|>|!=)\s*([^\s,;]+)/i.exec(line);
      const own = /^((?:npm|pypi|github):@?[^@\s]+)(?:@(\S+))?$/i.exec(line);
      if (own) add(own[1]!, own[2]);
      else if (pinned) add(`pypi:${pinned[1]}`, pinned[2]!.startsWith("==") ? pinned[3] : "");
      else add(line);
    }
  }
  if (!out.size || out.size > MAX_PACKAGES) throw new InputError("list", `list must name 1 to ${MAX_PACKAGES} packages`);
  return [...out.values()];
}
