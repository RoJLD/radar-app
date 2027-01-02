// An app's own pages, tried in a browser by its own tests (@hub/web-kit/testing/pages): the app is started as its
// server starts, on a throwaway store, given its examples, and the probe (./probe.ts) fills its fields and clicks its
// buttons. No hub is needed. What comes back is a list of lines, empty when nothing was lost:
//
//   it.skipIf(!findBrowser())("a click never empties what is being typed", async () => {
//     expect(await probeApp({ root, env: { GARDEN_DB: "{tmp}/app.db" }, examples: [...], pages: ["/"] })).toEqual([]);
//   }, 300_000);
//
// The clicks are real, so the app must never be on its owner's data: env says where each of its stores goes, with {tmp}
// for a folder made for this run and removed after it.
//   - Refused before anything starts: no {tmp}, or one of those names that the app's sources never read.
//   - Refused before its examples: one of those names that the app did not read as it started. Its start alone may then have
//     opened its owner's store: a name written in a text of the sources, and read nowhere, passes the first check.
//   - Refused before the first click: nothing written where they send it, or a file written in the app's own data/ by its
//     start or its examples (its real app running there meanwhile reads the same: stop it, or try a copy).
//   - The app gets the system's variables and the test's, none of the owner's others (the bus, keys, other stores), and a
//     home folder of its own.
// A store with no variable is not covered: give it one. In data/, what a click writes there is said once it is done;
// elsewhere it is not seen. An app that keeps nothing in a file says
// stateless: true, and answers for it. Node only.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { findBrowser } from "./browser.ts";
import { PHONE, probe, seed, type Example, type PageRow, type PageSpec } from "./probe.ts";

export { findBrowser } from "./browser.ts";
export type { Example, PageSpec, Step } from "./probe.ts";

export interface AppStart {
  /** The app's folder. */
  root: string;
  /** Its server, which takes --port: src/node/server.ts by default, the template's. */
  entry?: string;
  /** Where its store goes, {tmp} being the run's own folder. By default what kit.json says for the app's artifact face
   * (artifact.record.env), which starts it on a throwaway store too. */
  env?: Record<string, string>;
  /** The app keeps nothing in a file of its own. */
  stateless?: boolean;
  /** How long its server may take to answer: 120 s by default, since a busy Windows machine takes 45 s for one that another starts in 2. */
  startMs?: number;
}
export interface AppProbe extends AppStart {
  /** Its examples, at least two of each thing a list shows: a button that empties its neighbour's field needs a
   * neighbour. By default those of kit.json's artifact.record.seed. */
  examples?: Example[];
  /** Its pages, and the states that steps open. "/" by default. */
  pages?: (string | PageSpec)[];
  /** Also name the controls that do nothing on a click, and what acts without being an a or a button. */
  clicks?: boolean;
  /** In place of that: the same gestures in a hurry on a slow server, then calmly, the page loaded again each time, and
   * what only the calm ones leave saved is said (./slow.ts). true: the server takes half a second over a change; or how
   * many milliseconds. It takes ten seconds or more a button: give it a test of its own. */
  slow?: boolean | number;
  /** With slow: also the page closed as soon as its fields are filled. What it had still to send is lost, unless the app
   * keeps it on the device. */
  leaves?: boolean;
  /** Each page is first loaded at a phone's width, and what makes it hard to use there is said (./phone.ts). true: as
   * lines, so the test fails. By default: as a warning in the test's output, or not read with slow. false: not read. */
  phone?: boolean;
  /** How long the examples and the pages may take, once the app has started: 150 s by default. The test's own limit holds both. */
  totalMs?: number;
}
type FaceRecord = { env?: Record<string, string>; seed?: { post?: string; file?: string }[] };

/** kit.json's artifact.record, or an empty one. */
function recordOf(root: string): FaceRecord {
  const file = join(root, "kit.json");
  return existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { artifact?: { record?: FaceRecord } }).artifact?.record ?? {}) : {};
}

function examplesOf(root: string): Example[] {
  return (recordOf(root).seed ?? []).map((s) => {
    if (!s.post || !s.file) throw new Error(`kit.json artifact.record.seed: ${JSON.stringify(s)} is not { post, file }`);
    return { path: s.post, body: JSON.parse(readFileSync(join(root, s.file), "utf8").replace(/^\uFEFF/, "")) as unknown };
  });
}

/** A source without its comments, or null when it cannot be told for sure: what follows a « / » is a division, a comment
 * or a regular expression by what comes before it, and a quote inside one of those would turn code and comment about. */
export function withoutComments(code: string): string | null {
  const BEFORE_REGEX = /(?:^|[(,=:[!&|?{;+\-*%^~<>]|(?<![\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield))$/;
  const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
  const depths: number[] = []; // the templates open, each with the braces open in its ${}
  let out = "", at = 0;
  const template = (): boolean => { // from after « ` » or « } » to the template's end, or its next ${
    for (; at < code.length; at++) {
      if (code[at] === "\\") { out += code.slice(at, at + 2); at++; continue; }
      if (code[at] === "`") { out += "`"; at++; return true; }
      if (code.startsWith("${", at)) { out += "${"; at += 2; depths.push(0); return true; }
      out += code[at];
    }
    return false;
  };
  while (at < code.length) {
    const c = code[at]!;
    if (code.startsWith("//", at)) { while (at < code.length && code[at] !== "\n") at++; continue; }
    if (code.startsWith("/*", at)) { const end = code.indexOf("*/", at + 2); if (end < 0) return null; out += " "; at = end + 2; continue; }
    if (c === "/") {
      REGEX.lastIndex = at;
      const regex = REGEX.exec(code)?.[0], before = out.trimEnd().slice(-12);
      const after = /[\w$)\]]\s*(?:!|\+\+|--)$/.test(before); // x! / y, i++ / 2: a division
      if (!after && BEFORE_REGEX.test(before)) { if (!regex) return null; out += regex; at += regex.length; continue; }
      if (regex && (after || /[)}]$/.test(before)) && /["'`]|\/[/*]/.test(regex.slice(1))) return null; // if (x) /re/, or a division
    }
    if (c === '"' || c === "'") {
      let end = at + 1;
      while (end < code.length && code[end] !== c && code[end] !== "\n") end += code[end] === "\\" ? 2 : 1;
      if (code[end] !== c) return null;
      out += code.slice(at, end + 1); at = end + 1; continue;
    }
    if (c === "`") { out += c; at++; if (!template()) return null; continue; }
    if (c === "{" && depths.length) depths[depths.length - 1]!++;
    if (c === "}" && depths.length && !depths[depths.length - 1]!--) { depths.pop(); out += c; at++; if (!template()) return null; continue; }
    out += c; at++;
  }
  return depths.length ? null : out;
}

/** Those of `words` that no source under `dirs` names outside a comment. A source that cannot be told for sure names none. */
function unread(dirs: string[], words: string[]): string[] {
  const left = new Set(words);
  for (const dir of dirs.filter((d) => existsSync(d))) {
    for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!left.size) return [];
      if (!f.isFile() || !/\.[cm]?[jt]s$/.test(f.name)) continue;
      const text = readFileSync(join(f.parentPath, f.name), "utf8");
      const here = [...left].filter((w) => text.includes(w)), code = here.length ? withoutComments(text) : null;
      for (const w of here) if (code !== null && new RegExp(`(?<![\\w$])${w.replace(/\$/g, "\\$")}(?![\\w$])`).test(code)) left.delete(w);
    }
  }
  return [...left];
}

/** The throwaway folders a killed run left (on Windows the system ends the app before it can clean), an hour old at least. */
export function removeStaleStores(dir = tmpdir(), now = Date.now()): void {
  for (const name of readdirSync(dir)) {
    if (!/^app-pages-[A-Za-z0-9]{6}$/.test(name)) continue;
    const p = join(dir, name);
    try { if (now - statSync(p).mtimeMs >= 3600e3) rmSync(p, { recursive: true, force: true }); } catch { /* still held: a later run */ }
  }
}

/** The files of a folder, each with its size and its date. */
function filesIn(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const p = join(f.parentPath, f.name);
    try { const s = statSync(p); out.set(p, `${s.size} ${s.mtimeMs}`); } catch { /* gone meanwhile */ }
  }
  return out;
}

// What the app keeps of this process's environment: the system's own. Everything else is its owner's (a store's place,
// the bus, a key), and the test says what the app needs.
const SYSTEM = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|OS|TEMP|TMP|TMPDIR|PROGRAMFILES.*|PROGRAMDATA|PROCESSOR_.*|NUMBER_OF_PROCESSORS|USER|USERNAME|LOGNAME|SHELL|TERM|LANG|LANGUAGE|LC_.*|TZ|CI|NODE_ENV|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|LD_LIBRARY_PATH)$/i;
const systemEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => SYSTEM.test(k)));

/** Whether something was written at `path`: a file, or a folder with something in it. */
function written(path: string, apart: readonly string[]): boolean {
  if (!existsSync(path)) return false;
  return !statSync(path).isDirectory() || readdirSync(path).some((n) => !apart.includes(n));
}

// Read by the app's process before its own code: the test's end of its input closes when the test is gone, however it
// went (a runner that kills its worker says nothing), and the app then ends with what it started and its folder.
// It also notes which of the stores' names the app reads in process.env itself (a copy of the whole of it says nothing).
const tether = (tmp: string, stores: readonly string[]) => `data:text/javascript,${encodeURIComponent(`import { appendFileSync, rmSync } from "node:fs"; import { IncomingMessage, Server } from "node:http"; import { syncBuiltinESMExports } from "node:module"; import { isMainThread } from "node:worker_threads";
const over = () => { try { rmSync(${JSON.stringify(tmp)}, { recursive: true, force: true }); } catch {} if (process.platform !== "win32") { try { process.kill(-process.pid, "SIGKILL"); } catch {} } process.exit(1); };
// this process alone: what it starts (a worker, a fork) has another input, and inherits these arguments
const i = process.execArgv.findIndex((a) => a.startsWith("data:text/javascript,") && a.includes("isMainThread")); if (i > 0) process.execArgv.splice(i - 1, 2);
if (isMainThread) {
  const left = new Set(${JSON.stringify(stores)}); let keys = [], next = 0;
  // the whole of it listed or copied reads every name in its order: such a read counts for nothing
  process.env = new Proxy(process.env, {
    ownKeys: (t) => { keys = Reflect.ownKeys(t); next = 0; return keys; },
    set: (t, k, v) => { t[k] = v; return true; },
    get: (t, k) => { if (k === keys[next]) { next++; return Reflect.get(t, k); } keys = []; if (left.delete(k)) appendFileSync(${JSON.stringify(join(tmp, "home", "read"))}, k + "\\n"); return Reflect.get(t, k); },
  });
  syncBuiltinESMExports();
  // its changes held back as long as the probe says (slow), a third of it for every other one
  const emit = Server.prototype.emit; let ms = 0, n = 0;
  Server.prototype.emit = function (event, q, s, ...more) {
    if (event !== "request") return emit.call(this, event, q, s, ...more);
    if (q.url.startsWith("/__hub-slow?")) { ms = Number(q.url.split("?")[1]); n = 0; s.end("held back"); return true; }
    if (!ms || q.method === "GET" || q.method === "HEAD") return emit.call(this, event, q, s, ...more);
    // read whole first: what was sent has been sent, though its page is closed before the app sees it
    const wait = n++ % 2 ? ms / 3 : ms, body = [];
    q.on("data", (d) => body.push(d)).on("error", () => {}).on("end", () => setTimeout(() => {
      const kept = new IncomingMessage(q.socket);
      for (const k of ["method", "url", "headers", "rawHeaders", "httpVersion", "httpVersionMajor", "httpVersionMinor"]) kept[k] = q[k];
      kept.complete = true; for (const d of body) kept.push(d); kept.push(null);
      emit.call(this, event, kept, s, ...more);
    }, wait));
    return true;
  };
  process.stdin.once("end", over).once("error", over).resume(); process.stdin.unref?.(); }`)}`;

/** The app and what it started, ended for good. */
function endTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch { /* gone */ }
}

const freePort = () => new Promise<number>((ok, ko) => {
  const s = createServer();
  s.once("error", ko);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});

const ended = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

interface Started {
  origin: string;
  strayed: () => string[];
  unread: () => string[];
  /** From now on, its server takes this long over each change (a third of it over every other one); 0: it answers at once. */
  slow: (ms: number) => Promise<void>;
  stop: () => Promise<void>;
}

/** The app, started on a throwaway store: where it answers, what it wrote in its own data/ since, and its end. */
export async function startApp(app: AppStart): Promise<Started> {
  for (let tries = 1; ; tries++) {
    // Its port was free a moment ago; another program may have taken it since.
    try { return await startOnce(app); } catch (e) { if (tries === 3 || !/did not start:[^]*EADDRINUSE/.test(String(e))) throw e; }
  }
}

async function startOnce(app: AppStart): Promise<Started> {
  const env = app.env ?? recordOf(app.root).env ?? {}, startMs = app.startMs ?? 120_000;
  const stores = Object.keys(env).filter((k) => env[k]!.includes("{tmp}"));
  if (!app.stateless) {
    if (!stores.length) throw new Error("not started: nothing says where the app's store goes for a test (env, with {tmp})");
    const missing = unread([join(app.root, "src"), join(app.root, "vendor")], stores);
    if (missing.length) throw new Error(`not started: the app's sources never read ${missing.join(", ")}, so it would open its owner's store`);
  }
  removeStaleStores();
  const tmp = mkdtempSync(join(tmpdir(), "app-pages-"));
  const clean = () => { try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the system's own cleaning takes it */ } };
  const data = join(app.root, "data"), before = filesIn(data);
  const strayed = () => {
    const now = filesIn(data);
    return [...new Set([...before.keys(), ...now.keys()])].filter((p) => before.get(p) !== now.get(p)).map((p) => relative(app.root, p).replaceAll("\\", "/") + (now.has(p) ? "" : " (removed)"));
  };
  let child: ChildProcess | undefined;
  const atExit = () => { if (child) endTree(child); clean(); }; // the test ended without stop(): a timeout, an error
  process.once("exit", atExit);
  const stop = async () => {
    process.removeListener("exit", atExit);
    if (child) {
      const over = child, gone = (ms: number) => ended(over) ? Promise.resolve() : new Promise<void>((r) => { const t = setTimeout(r, ms); over.once("exit", () => { clearTimeout(t); r(); }); });
      if (process.platform !== "win32") { over.kill(); await gone(2000); } // Windows has no polite end
      endTree(over);
      await gone(5000);
    }
    clean();
  };
  try {
    const port = await freePort();
    // The owner's home, the hub's and the brain's folders are not the test's: no secret is read there, no file of the
    // apps' common folder written, no notice sent, no update looked for.
    const at = tmp.replaceAll("\\", "/"), home = "{tmp}/home";
    const own = { HOME: home, USERPROFILE: home, LOCALAPPDATA: `${home}/local`, APPDATA: `${home}/roaming`, XDG_DATA_HOME: `${home}/data`, XDG_CONFIG_HOME: `${home}/config`,
      XDG_CACHE_HOME: `${home}/cache`, XDG_STATE_HOME: `${home}/state`, BRAIN_HOME: "{tmp}/brain", HUB_ROOT: "{tmp}/hub", HUB_NTFY: "0" };
    const fill = (v: string) => v.replaceAll("{tmp}", at).replaceAll("{port}", String(port));
    const given = Object.fromEntries(Object.entries({ ...own, ...env }).map(([k, v]) => [k, fill(v)]));
    mkdirSync(join(tmp, "home", "local"), { recursive: true });
    // tsx when the app has it, its launch in development; without it, Node reads the types away itself.
    let tsx: string[] = [];
    try { tsx = ["--import", pathToFileURL(createRequire(join(app.root, "package.json")).resolve("tsx")).href]; } catch { /* Node alone */ }
    let log = "";
    child = spawn(process.execPath, ["--import", tether(tmp, stores), ...tsx, app.entry ?? "src/node/server.ts", "--port", String(port)], { cwd: app.root, env: { ...systemEnv(), ...given }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
      detached: process.platform !== "win32" }); // a group of its own, ended whole
    let failed: Error | undefined;
    child.once("error", (e) => { failed = e; });
    child.stdin!.on("error", () => { /* the app went first */ });
    for (const out of [child.stdout!, child.stderr!]) out.on("data", (d: Buffer) => { log = (log + d.toString()).slice(-2000); });
    const origin = `http://127.0.0.1:${port}`;
    for (const t0 = Date.now(); ;) {
      if (failed || ended(child)) throw new Error(`the app did not start: ${failed?.message ?? log.trim()}`);
      try { await (await fetch(origin, { signal: AbortSignal.timeout(Math.min(15_000, startMs)) })).arrayBuffer(); break; } catch { /* not yet */ }
      if (Date.now() - t0 > startMs) throw new Error(`the app did not answer in ${startMs / 1000} s: ${log.trim()}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const places = stores.map((k) => given[k]!.slice(given[k]!.indexOf(at)));
    if (!app.stateless && !places.some((p) => written(p, ["home", "brain", "hub"]))) throw new Error(`stopped before any click: the app wrote nothing where ${stores.join(", ")} sent it, so it may be on its owner's store`);
    const wrote = strayed();
    if (wrote.length) throw new Error(`stopped before any click: ${wrote.slice(0, 3).join(", ")} was written while the app started, so a store of its owner may be open`);
    const slow = async (ms: number) => {
      const said = await (await fetch(`${origin}/__hub-slow?${ms}`)).text();
      if (said !== "held back") throw new Error("this app's server cannot be slowed: it does not answer from node:http in the process its entry starts");
    };
    return { origin, strayed, slow, unread: () => { const read = existsSync(join(tmp, "home", "read")) ? readFileSync(join(tmp, "home", "read"), "utf8").split("\n") : []; return stores.filter((k) => !read.includes(k)); }, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

/** The first of a page's many fields, and how many more. */
const some = (names: readonly string[]) => (names.length > 8 ? `${names.slice(0, 6).join(", ")} and ${names.length - 6} more` : names.join(", "));
/** A page's row as lines: what stopped it, what a click emptied, and what does nothing when asked. */
export function linesOf(row: PageRow, clicks = false): string[] {
  const at = row.label, t = row.typing, slow = row.slow;
  if (row.error) return [`${at}: not tried: ${row.error}`];
  return [
    ...(t?.lost ?? []).map((l) => `${at}: a click on "${l.button}" empties what was typed in ${l.fields.join(", ")}${l.unanswered ? ", and the app had not answered what it was sent yet" : ""}`),
    ...(t && !t.clicked && t.untried?.length ? [`${at}: nothing was tried: once its fields are filled, ${t.untried.map((b) => `"${b}"`).join(", ")} cannot be clicked, or no field holds what was typed (narrow its scope, or leave this page out)`] : []),
    ...(t?.by_typing?.length ? [`${at}: changing another field empties ${t.by_typing.join(", ")}`] : []),
    ...(t?.partial ? [`${at}: ${t.partial}`] : []),
    ...(slow?.lost ?? []).map((l) => {
      const when = l.order === "typed" ? "" : l.order === "leaves" ? " when the page is closed at once" : ` just ${l.order} a click on "${l.button}"`;
      const gone = l.shown ? "goes from the page" : "is not saved";
      return `${at}: on a slow server, what is typed in ${some(l.fields)}${when} ${gone}${l.once ? ", or so it seemed once: the same gestures could not be made again" : ""}`;
    }),
    ...(slow && (slow.still || (!slow.clicked && slow.untried?.length)) ? [`${at}: ${slow.clicked ? "its fields alone could not be tried" : "nothing was tried"} on a slow server: once its fields are filled, ${!slow.clicked && slow.untried?.length ? `${slow.untried.map((b) => `"${b}"`).join(", ")} cannot be clicked, or ` : ""}the page goes elsewhere or never stops sending`] : []),
    ...(slow?.partial ? [`${at}: ${slow.partial}`] : []),
    ...(clicks && row.partial ? [`${at}: ${row.partial}`] : []),
    ...(clicks ? row.dead.map((k) => `${at}: a click on ${k.kind} does nothing (${k.path})`) : []),
    ...(clicks ? row.bare.map((k) => `${at}: ${k.kind} acts and is no link or button (${k.path})`) : []),
  ];
}

/** What makes the pages hard to use on a phone, as lines. It has a minute of its own, so that the clicks lose none of theirs. */
async function phoneLines(browser: string, origin: string, pages: (string | PageSpec)[]): Promise<string[]> {
  const answer = await probe({ browser, phone_faults: true, settle_ms: 200, total_ms: 60_000, targets: [{ name: "phone", origin, pages }] });
  const at = (row: PageRow) => `${row.label}, at ${PHONE.width} px`;
  const lines = answer.targets.flatMap((t) => t.pages.flatMap((row) => row.error ? [`${at(row)}: not read: ${row.error}`] : (row.phone ?? []).map((f) => `${at(row)}: ${f}`)));
  return answer.ok ? lines : [...lines, `at ${PHONE.width} px: not finished: ${answer.error}`];
}

/** The app started and given its examples, once nothing says that a store of its owner is open. */
async function startSeeded(app: AppProbe, examples: Example[]): Promise<Started> {
  const started = await startApp(app);
  try {
    const never = started.unread();
    if (!app.stateless && never.length) throw new Error(`stopped before its examples: the app started without reading ${never.join(", ")} in process.env, so that store may be its owner's (read it when the app starts)`);
    await seed(started.origin, examples);
    const wrote = started.strayed();
    if (wrote.length) throw new Error(`stopped before any click: ${wrote.slice(0, 3).join(", ")} was written by the app's examples, so a store of its owner is open`);
    return started;
  } catch (e) {
    await started.stop();
    throw e;
  }
}

/** The app started, given its examples, its pages tried. The lines to read, none when all is well. Throws when the app or the browser did not start. */
export async function probeApp(app: AppProbe): Promise<string[]> {
  const browser = findBrowser();
  if (!browser) throw new Error("no Chrome, Chromium or Edge on this machine (findBrowser() says so beforehand)");
  const examples = app.examples ?? examplesOf(app.root);
  const pages = app.pages ?? ["/"];
  // Before the clicks: what they write would change the pages. A slow pass is another test of the same pages: read there only when asked.
  const onPhone = !(app.phone === false || (app.slow && !app.phone));
  // A step may write (« Back home »), and its button is then gone for the clicks: the phone reads an app of its own.
  const apart = onPhone && !app.stateless && pages.some((p) => typeof p !== "string" && p.steps?.length);
  let phone: string[] = [];
  if (apart) {
    const other = await startSeeded(app, examples);
    try { phone = await phoneLines(browser, other.origin, pages); } finally { await other.stop(); }
  }
  const { origin, strayed, slow, stop } = await startSeeded(app, examples), t0 = Date.now();
  try {
    const totalMs = Math.max(10_000, (app.totalMs ?? 150_000) - (Date.now() - t0));
    if (onPhone && !apart) phone = await phoneLines(browser, origin, pages);
    if (phone.length && !app.phone) console.warn(`On a phone (a warning; phone: true in probeApp makes it a failure):\n${phone.map((l) => `  ${l}`).join("\n")}`);
    const answer = await probe({ browser, typing: app.clicks ? true : "only", settle_ms: 200, click_ms: 250, slow_ms: app.slow === true ? 500 : app.slow || 0, leaves: !!app.leaves, typing_budget_ms: totalMs, total_ms: totalMs,
      targets: [{ name: "app", origin, pages }] }, { slow });
    const lines = [...(app.phone ? phone : []), ...answer.targets.flatMap((t) => t.pages.flatMap((row) => linesOf(row, app.clicks)))];
    const after = strayed();
    if (after.length) lines.push(`a click wrote in the app's own data: ${after.slice(0, 3).join(", ")}`);
    return answer.ok ? lines : [...lines, `not finished: ${answer.error}`];
  } finally {
    await stop();
  }
}
