// @hub/web-kit/hub/reads: what a hub shows is another program's answer, and that program may take minutes, fail or be
// missing (ADR-2026-12-26-hub-reads; the Console wrote it first). So a page never waits for one: it is given
// the last answer at once, with its date, whether it is being read again, and why the last read failed. An unknown is
// said to be unknown, never shown as empty.
//
//   GET  /api/reads/<name>         the last answer; an old one is asked again behind it
//   POST /api/reads/<name>/again   asks again now; needs the page's own Origin
//
// One read at a time, in the order asked; one that took long rests at least four times as long. Each document is cut
// down by its `shape` before it is kept or sent. The reads are the hub's own closed list, with fixed arguments: nothing
// of a request reaches a command line but the name of a read. What a program prints on its error output goes to the
// server's log alone, for it may hold paths. This PC only, by the switch's guards. Node only, never through a shell.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join } from "node:path";
import { Hono } from "hono";
import { execFile, type Exec } from "../ai/node.ts";
import type { HubState } from "./card.ts";
import { hubRequestAllowed } from "./node.ts";

export const READS_PATH = "/api/reads";
const REST = 4;
const KEPT_V = 1;
const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const MACHINE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;

/**
 * missing: the program does not start here; hub: no hub started this app; timeout (detail: the seconds waited); exit
 * (detail: its code); unreadable: not JSON; format: JSON of another shape; setting: a setting the hub needs is absent.
 */
export type FailureCode = "missing" | "hub" | "timeout" | "exit" | "unreadable" | "format" | "setting";

export class ReadFailure extends Error {
  readonly code: FailureCode;
  readonly detail: number | null;
  constructor(code: FailureCode, detail: number | null = null, message: string = code) {
    super(message);
    this.name = "ReadFailure";
    this.code = code;
    this.detail = detail;
  }
}

export interface HubRead<T = unknown> {
  /** What is read, as the page names it when it fails: « la commande brain ». */
  program: string;
  run: () => Promise<unknown>;
  /** The document cut down to what the page shows. Throws a ReadFailure("format") on one it cannot read. */
  shape: (doc: unknown) => T;
  /** How long an answer is fresh, two minutes by default. */
  freshMs?: number;
}

/** What the server says of a read. */
export interface ReadAnswer<T = unknown> {
  v: 1;
  program: string;
  at: string | null;
  took_ms: number | null;
  reading: "no" | "queued" | "running";
  error: { at: string; code: FailureCode; detail: number | null } | null;
  data: T | null;
}

export interface HubReadsOptions {
  reads: Record<string, HubRead>;
  /** The folder of the kept answers, out of git; null: in memory alone, and the page keeps none in the browser either. */
  dir?: string | null;
  now?: () => number;
  log?: (line: string) => void;
}

export interface HubReads {
  readonly names: readonly string[];
  /** Whether the answers may stay on this PC: they do when a folder keeps them. */
  readonly kept: boolean;
  /** The last answer, at once; an old one is asked again behind it. */
  ask(name: string): ReadAnswer;
  /** The last answer, without asking for another. */
  peek(name: string): ReadAnswer;
  /** Asks again now; a read that waits or runs is not doubled. */
  again(name: string): void;
  /** Resolves once no read waits or runs. */
  idle(): Promise<void>;
  /** The hub's state for its card, from what is kept: it starts nothing. */
  state(): HubState;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function createHubReads(options: HubReadsOptions): HubReads {
  const { reads, dir = null, now = Date.now, log = () => undefined } = options;
  const names = Object.keys(reads);
  for (const name of names) if (!NAME.test(name)) throw new Error(`createHubReads: not a read's name: ${name}`);
  type State = ReadAnswer & { triedAt: number };
  const file = (name: string): string => join(dir ?? "", `${name}.json`);

  const load = (name: string, read: HubRead): State => {
    const none: State = { v: 1, program: read.program, at: null, took_ms: null, reading: "no", error: null, data: null, triedAt: -Infinity };
    if (dir === null) return none;
    try {
      const kept = JSON.parse(readFileSync(file(name), "utf8")) as Record<string, unknown>;
      const at = Date.parse(String(kept.at));
      if (kept.v !== KEPT_V || Number.isNaN(at) || !kept.data) return none;
      // (a date ahead of the clock would keep the answer fresh for as long)
      return { ...none, at: iso(at), took_ms: Number(kept.took_ms) || 0, triedAt: Math.min(at, now()), data: kept.data };
    } catch {
      return none;
    }
  };
  const states = new Map(Object.entries(reads).map(([name, read]) => [name, load(name, read)]));
  const known = (name: string): { read: HubRead; s: State } => {
    const s = states.get(name);
    const read = Object.hasOwn(reads, name) ? reads[name] : undefined;
    if (!s || !read) throw new Error(`no read is named ${name}`);
    return { read, s };
  };

  const keep = (name: string, s: State): void => {
    if (dir === null) return;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${file(name)}.tmp`, JSON.stringify({ v: KEPT_V, at: s.at, took_ms: s.took_ms, data: s.data }), "utf8");
      renameSync(`${file(name)}.tmp`, file(name));
    } catch (err) {
      log(`${name}: the answer could not be kept (${(err as Error).message})`);
    }
  };

  let line: Promise<void> = Promise.resolve();
  const lasted = new Map<string, number>();
  const run = async (name: string): Promise<void> => {
    const { read, s } = known(name);
    const start = now();
    s.reading = "running";
    try {
      s.data = read.shape(await read.run());
      s.at = iso(now());
      s.took_ms = now() - start;
      s.error = null;
      keep(name, s);
    } catch (err) {
      const f = err instanceof ReadFailure ? err : new ReadFailure("format", null, (err as Error).message);
      s.error = { at: iso(now()), code: f.code, detail: f.detail };
      log(`${name}: ${f.code}${f.detail === null ? "" : ` ${f.detail}`}${f.message === f.code ? "" : ` (${f.message})`}`);
    } finally {
      s.triedAt = now();
      lasted.set(name, now() - start);
      s.reading = "no";
    }
  };
  const again = (name: string): void => {
    const { s } = known(name);
    if (s.reading !== "no") return;
    s.reading = "queued";
    line = line.then(() => run(name));
  };
  const peek = (name: string): ReadAnswer => {
    const { v, program, at, took_ms, reading, error, data } = known(name).s;
    return { v, program, at, took_ms, reading, error, data };
  };

  return {
    names,
    kept: dir !== null,
    peek,
    again,
    ask(name) {
      const { read, s } = known(name);
      if (now() - s.triedAt >= Math.max(read.freshMs ?? 120_000, REST * (lasted.get(name) ?? s.took_ms ?? 0))) again(name);
      return peek(name);
    },
    async idle() {
      for (let seen: Promise<void> | null = null; seen !== line; ) await (seen = line);
    },
    state() {
      const all = names.map(peek);
      const failed = all.filter((a) => a.error).length;
      const never = all.filter((a) => !a.at && !a.error).length;
      if (failed) return { tone: "bad", text: failed === 1 ? "Une lecture a échoué" : `${failed} lectures ont échoué` };
      if (never) return all.some((a) => a.reading !== "no") ? { tone: "busy", text: "Première lecture en cours" } : { tone: "bad", text: "Pas encore lu" };
      const hours = Math.floor((now() - Math.min(...all.map((a) => Date.parse(a.at ?? "")))) / 3_600_000);
      if (hours < 1) return { tone: "ok", text: "À jour" };
      return { tone: hours < 24 ? "ok" : "bad", text: hours < 24 ? `Lu il y a ${hours} h` : `Lu il y a ${Math.floor(hours / 24)} j` };
    },
  };
}

/** The routes of the reads: a Hono app to mount beside the hub's own. */
export function hubReadRoutes(reads: HubReads): Hono {
  const routes = new Hono();
  routes.use(`${READS_PATH}/*`, async (c, next) => {
    // (no-store is also the kit's word for « not on this device »: the page then keeps no copy, client/reads.js)
    c.header("Cache-Control", reads.kept && c.req.method === "GET" ? "no-cache" : "no-store");
    if (!hubRequestAllowed(c.req.raw, c.req.method !== "GET")) return c.json({ error: "this PC's own page only" }, 403);
    await next();
  });
  routes.get(`${READS_PATH}/:name`, (c) => {
    const name = c.req.param("name");
    return reads.names.includes(name) ? c.json(reads.ask(name)) : c.json({ error: "no such read" }, 404);
  });
  routes.post(`${READS_PATH}/:name/again`, (c) => {
    const name = c.req.param("name");
    if (!reads.names.includes(name)) return c.json({ error: "no such read" }, 404);
    reads.again(name);
    return c.json(reads.peek(name), 202);
  });
  return routes;
}

export interface CommandOptions {
  timeoutMs?: number;
  /** How long past the deadline an output still held open is waited for, 10 s by default. */
  graceMs?: number;
  cwd?: string;
  exec?: Exec;
}

/** The JSON a program printed, warnings of its own before it left out. */
export function jsonOf(out: string): unknown {
  const text = out.replace(/^\uFEFF/, "");
  const from = /^[[{]/m.exec(text)?.index ?? 0;
  try {
    return JSON.parse(text.slice(from)) as unknown;
  } catch {
    throw new ReadFailure("unreadable");
  }
}

/** Runs a program with fixed arguments and gives the JSON it prints. */
export function jsonCommand(command: string, args: readonly string[], options: CommandOptions = {}): () => Promise<unknown> {
  const { timeoutMs = 600_000, graceMs = 10_000, cwd } = options;
  const exec = options.exec ?? execFile;
  const seconds = Math.round(timeoutMs / 1000);
  return async () => {
    // The kit ends the program at its deadline, then waits for its output to close: a program it started may hold it
    // open. Past the grace this read is over all the same, or the others would wait for ever.
    let timer: NodeJS.Timeout | undefined;
    const gone = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new ReadFailure("timeout", seconds)), timeoutMs + graceMs);
    });
    const r = await Promise.race([exec(command, args, { timeoutMs, ...(cwd ? { cwd } : {}) }), gone]).finally(() => clearTimeout(timer));
    if (r.timedOut) throw new ReadFailure("timeout", seconds);
    if (r.code === -1) throw new ReadFailure("missing", null, r.err);
    if (r.code !== 0) throw new ReadFailure("exit", r.code, r.err.trim().split("\n").pop() ?? "");
    return jsonOf(r.out);
  };
}

export interface HubCommandOptions extends CommandOptions {
  /** The environment the hub gave the server (HUB_ROOT, HUB_MACHINE): process.env by default. */
  env?: Record<string, string | undefined>;
  /** The platform, for the tests. */
  platform?: string;
}

/** The same, of the hub that started this app: `hub.ps1 <args> -Json` for this machine. */
export function hubCommand(args: readonly string[], options: HubCommandOptions = {}): () => Promise<unknown> {
  const { env = process.env, platform = process.platform, ...rest } = options;
  return async () => {
    const root = env.HUB_ROOT ?? "";
    const machine = env.HUB_MACHINE || env.COMPUTERNAME || hostname();
    const script = join(root, "hub.ps1");
    if (!root || !isAbsolute(root) || !existsSync(script) || !MACHINE.test(machine)) throw new ReadFailure("hub");
    const windows = platform === "win32";
    const shell = ["-NoProfile", "-NonInteractive", ...(windows ? ["-ExecutionPolicy", "Bypass"] : []), "-File", script];
    return jsonCommand(windows ? "powershell.exe" : "pwsh", [...shell, ...args, "-Json", "-Machine", machine], { cwd: root, ...rest })();
  };
}

export interface BrainCommandOptions extends CommandOptions {
  /** The app's id: its variable `<ID>_BRAIN_CMD` names another command than `brain`. */
  app: string;
  env?: Record<string, string | undefined>;
}

/** The same, of the brain: `brain <args>`, whose arguments ask for JSON themselves (`["projects", "--json"]`). */
export function brainCommand(args: readonly string[], options: BrainCommandOptions): () => Promise<unknown> {
  const { app, env = process.env, ...rest } = options;
  return jsonCommand(env[`${app.toUpperCase().replaceAll("-", "_")}_BRAIN_CMD`]?.trim() || "brain", args, rest);
}

// Reading a document without trusting it: a value of another type is absent, never an error.
export type Row = Record<string, unknown>;
export const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
export const numberOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** The objects of a list; a document that is not one is of another format. */
export function rowsOf(v: unknown, what: string): Row[] {
  if (!Array.isArray(v)) throw new ReadFailure("format", null, what);
  return v.filter(isRow);
}
