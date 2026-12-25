// The artifact faces' masking and leak check (hub-apps ADR-053, moved into the kit by ADR-059): one set of rules for
// every face, the hub page's and each app's. A face is published on claude.ai, so this machine's layout and any secret
// are taken out of its data and its page before it is written, and a check refuses a face where one is left.
// Plain JavaScript, no import: `hub.ps1 artifact` runs it in Node, and an app's tests may use it.
//
// Masked: this machine's paths (the roots given: the hub, the app, their parent; the local app data `~\AppData\Local`;
// the home folder `~`), as written, JSON-escaped and with forward slashes; any other drive path (`<drive>`); the
// user's and the machine's names, as whole words (a JSON escape just before one, as `\u0027`, hides neither a name nor
// a drive); local ports; the values of keys that name a secret; the shapes of tokens; e-mail addresses. Each finding of
// the check names its kind, never the value.

/** What a face may load from outside under the artifact runtime's content security policy. */
export const ALLOWED_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com", "cdn.jsdelivr.net", "unpkg.com"];

/** The shapes a secret takes in text: GitHub, Anthropic/OpenAI-style, Slack, AWS keys and JSON web tokens. */
export const TOKEN = String.raw`\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})`;
/** A key that names a secret. */
export const SECRET_KEY = String.raw`[A-Za-z0-9_.-]*(token|secret|password|passwd|api_?key|cookie|credential)[A-Za-z0-9_.-]*`;
export const EMAIL = String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`;
export const LOCAL_PORT = String.raw`\b(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):\d{1,5}\b`;
/**
 * Where a word starts: after no letter or digit, or right after a JSON or JS escape (`\u0027`, `\n`, `\t`...), whose
 * last character is a letter or a digit that is not the word's (Windows PowerShell writes ' as \u0027).
 */
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\(?:u[0-9A-Fa-f]{4}|[bfnrt])))`;
const DRIVE = String.raw`${START}[A-Za-z]:(\\\\|/(?!/))`;

/** @typedef {{ value: string, as: string }} Mask */
/** @typedef {{ paths: Mask[], names: Mask[] }} Masks */
/** @typedef {{ paths: number, names: number, drives: number, ports: number, secrets: number, emails: number }} MaskCounts */

const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (/** @type {string} */ p, flags = "gi") => new RegExp(p, flags);
const byLength = (/** @type {Mask} */ a, /** @type {Mask} */ b) => b.value.length - a.value.length;

/**
 * This machine's values and what stands for each in a face. `roots`: folders with their stand-in (the hub `<hub>`, an
 * app `<app>`, their parent `<code>`); `localAppData` is `~\AppData\Local`, `home` `~`. Names: the user's, the
 * machine's. The longest first, so a path is masked by its nearest root. A value shorter than 3 is left out.
 * @param {{ roots?: Mask[], home?: string, localAppData?: string, user?: string, machines?: string[] }} o
 * @returns {Masks}
 */
export function faceMasks(o) {
  /** @type {Mask[]} */
  const paths = [];
  const add = (/** @type {string | undefined} */ v, /** @type {string} */ as) => {
    const t = (v || "").replace(/[\\/]+$/, "");
    if (t.length >= 3 && !paths.some((p) => p.value.toLowerCase() === t.toLowerCase())) paths.push({ value: t, as });
  };
  for (const r of o.roots || []) add(r.value, r.as);
  add(o.localAppData, "~\\AppData\\Local");
  add(o.home, "~");
  /** @type {Mask[]} */
  const names = [];
  if (o.user) names.push({ value: o.user, as: "user" });
  for (const m of o.machines || []) if (m && !names.some((n) => n.value.toLowerCase() === m.toLowerCase())) names.push({ value: m, as: "machine" });
  return { paths: paths.sort(byLength), names: names.sort(byLength) };
}

/**
 * A path as text may hold it, each with its stand-in in the same form: escaped twice (a JSON text inside a JSON
 * string, as a fixture keeps an answer), JSON- or JS-escaped (each backslash doubled), as written, with forward
 * slashes. The most escaped first: a shorter form would match inside it and leave backslashes behind.
 * @param {Mask} m
 */
function pathForms(m) {
  const forms = [
    { find: m.value.replace(/\\/g, "\\\\\\\\"), as: m.as.replace(/\\/g, "\\\\\\\\") },
    { find: m.value.replace(/\\/g, "\\\\"), as: m.as.replace(/\\/g, "\\\\") },
    { find: m.value, as: m.as },
    { find: m.value.replace(/\\/g, "/"), as: m.as.replace(/\\/g, "/") },
  ];
  return forms.filter((f, i) => forms.findIndex((g) => g.find === f.find) === i);
}

/**
 * The text with each match replaced, its count added.
 * @param {string} text @param {RegExp} re @param {string} by @param {MaskCounts} counts @param {keyof MaskCounts} what
 */
function replace(text, re, by, counts, what) {
  const n = (text.match(re) || []).length;
  if (!n) return text;
  counts[what] += n;
  return text.replace(re, by);
}

const wordOf = (/** @type {string} */ v) => `${START}${esc(v)}(?![A-Za-z0-9])`;

/**
 * A face's data (a JSON text) masked: this machine's paths and names, other drive paths, local ports, the values of
 * keys that name a secret, the shapes of tokens, e-mail addresses. The text stays JSON.
 * @param {string} text @param {Masks} masks
 * @returns {{ text: string, counts: MaskCounts }}
 */
export function maskData(text, masks) {
  /** @type {MaskCounts} */
  const c = { paths: 0, names: 0, drives: 0, ports: 0, secrets: 0, emails: 0 };
  let t = text;
  for (const m of masks.paths) for (const f of pathForms(m)) t = replace(t, rx(esc(f.find) + "(?![A-Za-z0-9_-])"), f.as.replace(/\$/g, "$$$$"), c, "paths");
  t = replace(t, rx(DRIVE), "<drive>$1", c, "drives");
  for (const m of masks.names) t = replace(t, rx(wordOf(m.value)), m.as, c, "names");
  t = replace(t, rx(LOCAL_PORT), "$1:<port>", c, "ports");
  t = replace(t, rx(String.raw`("port"\s*:\s*)\d+`), "$1null", c, "ports");
  t = replace(t, rx(String.raw`("key"\s*:\s*"[^"]*port"\s*,\s*"value"\s*:\s*)\d+`), "$1null", c, "ports");
  t = replace(t, rx(`("${SECRET_KEY}"\\s*:\\s*)"(?!<masked>")(?:[^"\\\\]|\\\\.)*"`), '$1"<masked>"', c, "secrets");
  t = replace(t, rx(`("key"\\s*:\\s*"${SECRET_KEY}"\\s*,\\s*"value"\\s*:\\s*)"(?!<masked>")(?:[^"\\\\]|\\\\.)*"`), '$1"<masked>"', c, "secrets");
  t = replace(t, rx(TOKEN), "<masked>", c, "secrets");
  t = replace(t, rx(EMAIL), "<email>", c, "emails");
  return { text: t, counts: c };
}

/**
 * A face's page (its HTML and scripts, the data apart) masked: this machine's paths, and the names of 4 letters or
 * more (a shorter one could be a word of the code).
 * @param {string} html @param {Masks} masks
 */
export function maskPage(html, masks) {
  let t = html;
  for (const m of masks.paths) for (const f of pathForms(m)) t = t.replace(rx(esc(f.find) + "(?![A-Za-z0-9_-])"), f.as.replace(/\$/g, "$$$$"));
  for (const m of masks.names) if (m.value.length >= 4) t = t.replace(rx(wordOf(m.value)), m.as);
  return t;
}

/**
 * What must not be in a face: this machine's paths and names anywhere in the page (a name shorter than 4 letters only
 * in the data), and in the data any drive path, local port, secret or e-mail address left; a token anywhere.
 * @param {string} html the whole face @param {string} data its data (the fixture, the settings) @param {Masks} masks
 * @returns {string[]}
 */
export function findLeaks(html, data, masks) {
  /** @type {Set<string>} */
  const found = new Set();
  const has = (/** @type {string} */ text, /** @type {string} */ p) => rx(p, "i").test(text);
  for (const m of masks.paths) for (const f of pathForms(m)) if (has(html, esc(f.find)) || has(data, esc(f.find))) found.add(`a path of this machine (${m.as})`);
  for (const m of masks.names) if (has(data, wordOf(m.value)) || (m.value.length >= 4 && has(html, wordOf(m.value)))) found.add(`the ${m.as}'s name`);
  if (has(data, DRIVE)) found.add("a drive path in the data");
  if (has(data, LOCAL_PORT)) found.add("a local port in the data");
  if (has(data, String.raw`"port"\s*:\s*\d`)) found.add("a port number in the data");
  if (has(data, `"${SECRET_KEY}"\\s*:\\s*"(?!<masked>")[^"]`)) found.add("a secret's value in the data");
  if (has(html, TOKEN) || has(data, TOKEN)) found.add("a token");
  if (has(data, EMAIL)) found.add("an e-mail address in the data");
  return [...found];
}

/**
 * The page's loads from outside: script and stylesheet tags (read outside the inline scripts, whose text may name a
 * tag), and the scripts it adds by a src assignment; each with its host and whether the artifact runtime allows it (a
 * data: URL is inline, allowed).
 * @param {string} html
 * @returns {{ url: string, host: string | null, allowed: boolean }[]}
 */
export function externalLoads(html) {
  const tags = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1</script>");
  /** @type {string[]} */
  const urls = [];
  for (const m of tags.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)) urls.push(/** @type {string} */ (m[1]));
  for (const m of tags.matchAll(/<link\b[^>]*\bhref="([^"]+)"/gi)) urls.push(/** @type {string} */ (m[1]));
  for (const m of html.matchAll(/\.src\s*=\s*['"]([^'"]+)['"]/g)) urls.push(/** @type {string} */ (m[1]));
  return [...new Set(urls)].map((url) => {
    const h = /^https:\/\/([^/:]+)/.exec(url);
    const host = h ? /** @type {string} */ (h[1]) : null;
    return { url, host, allowed: url.startsWith("data:") || (!!host && ALLOWED_HOSTS.includes(host)) };
  });
}
