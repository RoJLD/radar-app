// The browser an app's tests drive (@hub/web-kit/testing/pages; the hub's own page checks use the same one): the
// machine's own Chrome or Edge, headless with a fresh profile, spoken to by the DevTools protocol over a pipe
// (--remote-debugging-pipe: no port, nothing listening), and a loopback server for a page that needs none. No browser is
// downloaded, no npm package is needed, and nothing leaves the machine: only 127.0.0.1 answers. Node only.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import type { Readable, Writable } from "node:stream";

/** A folder served under a prefix. */
export interface Mount { prefix: string; dir: string }
/** An event of the browser, or an answer. Its params are the protocol's own, read where they are used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface CdpEvent { method: string; sessionId?: string; params: any }
export interface Cdp {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  once(method: string, sessionId: string, ms: number): Promise<any>;
  close(): Promise<void>;
  version: string;
  listen(l: (msg: CdpEvent) => void): void;
  unlisten(l: (msg: CdpEvent) => void): void;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".map": "application/json",
};

/** The file a URL path names under the mounts (the longest prefix wins), or null: never outside a mount's folder. */
export function fileFor(mounts: readonly Mount[], urlPath: string): string | null {
  let path: string;
  try { path = decodeURIComponent(urlPath.split(/[?#]/)[0]!); } catch { return null; }
  const sorted = [...mounts].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const m of sorted) {
    const prefix = m.prefix.endsWith("/") ? m.prefix : m.prefix + "/";
    if (!(path + "/").startsWith(prefix) && path !== m.prefix) continue;
    const rest = path.slice(Math.min(prefix.length, path.length));
    const dir = resolve(m.dir);
    let file = resolve(dir, rest.replace(/\//g, sep));
    if (file !== dir && !file.startsWith(dir + sep)) return null;
    try { if (statSync(file).isDirectory()) file = join(file, "index.html"); } catch { /* not there */ }
    return existsSync(file) ? file : null;
  }
  return null;
}

/** A loopback server for one target's mounts. Resolves to { server, origin }. headers: added to each file's answer. */
export function serve(mounts: readonly Mount[], headers: Record<string, string> = {}): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const file = req.method === "GET" || req.method === "HEAD" ? fileFor(mounts, req.url || "/") : null;
    if (!file) { res.writeHead(404, { "content-type": "text/plain" }); res.end("not served by the a11y pass"); return; }
    res.writeHead(200, { ...headers, "content-type": TYPES[extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : readFileSync(file));
  });
  return new Promise((ok, ko) => {
    server.once("error", ko);
    server.listen(0, "127.0.0.1", () => ok({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
  });
}

/** The throwaway profiles an earlier run could not remove (its browser still exiting), an hour old at least. */
export function removeStale(dir = tmpdir(), now = Date.now()): number {
  let n = 0;
  for (const name of readdirSync(dir)) {
    if (!/^hub-a11y-[A-Za-z0-9]{6}$/.test(name)) continue;
    try {
      const p = join(dir, name);
      if (now - statSync(p).mtimeMs < 3600e3) continue;
      rmSync(p, { recursive: true, force: true }); n++;
    } catch { /* still held: a later run */ }
  }
  return n;
}

/** Windows' own Chrome, else its Edge, or undefined (lib/app.ps1 Get-BrowserPath's places). Chrome first: each page a
 * headless Edge opened stays in Windows' Alt+Tab, however Edge ends (ADR-2026-12-26-headless-chrome-first). */
export function windowsBrowser(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | undefined {
  const bases = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter((x): x is string => !!x);
  return [["Google", "Chrome", "Application", "chrome.exe"], ["Microsoft", "Edge", "Application", "msedge.exe"]]
    .flatMap((rel) => bases.map((b) => join(b, ...rel))).find((p) => exists(p));
}

/** The browser's environment. Off Windows it keeps a socket in a folder of its own under TMPDIR
 *  (.org.chromium.Chromium.XXXXXX/SingletonSocket, 46 characters), and stops when the whole path passes the 107 that a
 *  socket's address holds on Linux (103 on a Mac): a long TMPDIR, a CI run's own for one, gives it /tmp for that. */
export function browserEnv(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): NodeJS.ProcessEnv {
  return platform !== "win32" && Buffer.byteLength(env.TMPDIR || "") > 57 ? { ...env, TMPDIR: "/tmp" } : env;
}

/** The browser, started headless with a fresh profile, and a DevTools session over its pipe. */
export async function launch(browser: string, { width = 1280, height = 900 }: { width?: number; height?: number } = {}): Promise<Cdp> {
  removeStale();
  const profile = mkdtempSync(join(tmpdir(), "hub-a11y-"));
  const args = ["--headless=new", ...(process.platform === "linux" && process.getuid?.() === 0 ? ["--no-sandbox"] : []), // Chrome refuses its sandbox to root, a container's user
     "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking",
    "--disable-component-update", "--disable-features=Translate,EdgeCollections,msEdgeShopping", "--mute-audio",
    // Only the loopback server answers: any other host fails to resolve, so nothing leaves the machine.
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--no-proxy-server", // a proxy would resolve it
    `--window-size=${width},${height}`, "about:blank"];
  const child = spawn(browser, args, { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true, env: browserEnv() });
  let stderr = "";
  child.stderr!.on("data", (d: Buffer) => { if (stderr.length < 4000) stderr += d; });
  const write = child.stdio[3] as Writable, read = child.stdio[4] as Readable;
  let id = 0, buf: Buffer = Buffer.alloc(0);
  const waiting = new Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void; method: string }>(), listeners = new Set<(msg: CdpEvent) => void>();
  let closed: string | null = null;
  const fail = (why: string) => { closed = closed || why; for (const [, w] of waiting) w.ko(new Error(why)); waiting.clear(); };
  child.once("exit", (code) => fail(`the browser exited (${code})${stderr ? ": " + stderr.trim().split("\n").slice(-2).join(" ") : ""}`));
  child.once("error", (e) => fail(`the browser did not start: ${e.message}`));
  for (const p of [write, read]) p.on("error", (e) => { setTimeout(() => fail(`the browser's pipe broke: ${e.message}`), 500).unref(); }); // its exit says more, when it comes
  read.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    let at;
    while ((at = buf.indexOf(0)) >= 0) {
      const msg = JSON.parse(buf.subarray(0, at).toString("utf8"));
      buf = buf.subarray(at + 1);
      if (msg.id && waiting.has(msg.id)) {
        const w = waiting.get(msg.id)!; waiting.delete(msg.id);
        if (msg.error) w.ko(new Error(`${w.method}: ${msg.error.message}`)); else w.ok(msg.result);
      } else if (msg.method) for (const l of listeners) l(msg);
    }
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<any>((ok, ko) => {
    if (closed) { ko(new Error(closed)); return; }
    const n = ++id;
    waiting.set(n, { ok, ko, method });
    write.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const once = (method: string, sessionId: string, ms: number) => new Promise<any>((ok, ko) => {
    const t = setTimeout(() => { listeners.delete(l); ko(new Error(`${method}: no answer in ${ms} ms`)); }, ms);
    const l = (msg: CdpEvent) => { if (msg.method === method && msg.sessionId === sessionId) { clearTimeout(t); listeners.delete(l); ok(msg.params); } };
    listeners.add(l);
  });
  let version: { product: string };
  try { version = await send("Browser.getVersion"); } catch (e) {
    try { child.kill(); } catch { /* gone */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* removeStale, later */ }
    throw e;
  }
  const close = async () => {
    const exited = (ms: number) => new Promise<void>((r) => { if (child.exitCode !== null || child.signalCode !== null) { r(); return; } const t = setTimeout(r, ms); child.once("exit", () => { clearTimeout(t); r(); }); });
    // The profile is a throwaway, so the browser is ended, not waited for (Edge's main process takes 10 to 30 s to exit
    // after Browser.close). Under Windows it first names the processes it started, ended right after
    // it: left alone they outlive it, up to a minute on a loaded machine, and hold the output of
    // the test run that opened it, which then waits for them. (taskkill /T does the same, slower.)
    const soon = (method: string) => Promise.race([send(method), new Promise<undefined>((r) => setTimeout(r, 2000))]).catch(() => undefined);
    const helpers = process.platform === "win32" ? ((await soon("SystemInfo.getProcessInfo"))?.processInfo ?? []).map((p: { id: number }) => p.id) : [];
    if (process.platform !== "win32") await soon("Browser.close");
    // A machine under load may be slow to let it go: 5 s at most, and a profile still held is removed by a later run
    // (removeStale).
    if (child.exitCode === null && child.signalCode === null) { try { child.kill(); } catch { /* gone */ } }
    for (const pid of helpers) { if (pid > 0 && pid !== child.pid) { try { process.kill(pid); } catch { /* gone */ } } }
    await exited(5000);
    for (const p of [write, read, child.stderr]) { try { p?.destroy(); } catch { /* gone */ } }
    child.unref();
    for (let i = 0; i < 5; i++) { try { rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  };
  // listen(l) / unlisten(l): every event, for a caller that watches a tab (lib/clicks.mjs: navigations, dialogs, tabs).
  return { send, once, close, version: version.product, listen: (l) => void listeners.add(l), unlisten: (l) => void listeners.delete(l) };
}

/** The machine's own browser: the one HUB_A11Y_BROWSER names, else Chrome, Chromium or Edge where each system puts it. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync, platform: string = process.platform): string | undefined {
  if (env.HUB_A11Y_BROWSER) return env.HUB_A11Y_BROWSER;
  if (platform === "win32") return windowsBrowser(env, exists);
  const places = platform === "darwin"
    ? ["Google Chrome", "Chromium", "Microsoft Edge"].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)
    : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"].map((n) => `/usr/bin/${n}`);
  return places.find((p) => exists(p));
}
