// A rate limit for the sign-in routes: so many requests a window per client, then
// 429 with Retry-After. buildServer (./server/node) mounts it on /auth/* by default; an app may mount it elsewhere.
// workerEntry (./worker) does the same. No Node import.
//
// The counts are in this process's memory, or in the app's store with `db`: Cloudflare runs an app in many isolates, each
// with its own memory, so a count kept there is not the client's.
//
// The client is its address, loopback-aware: the app's server listens on 127.0.0.1 only (ADR-017), so a request whose
// peer is the loopback came from this machine or through a local proxy or tunnel (Caddy, cloudflared) in front of it;
// then the client is the last X-Forwarded-For entry that is not the loopback: each proxy adds its own peer at the end
// (Caddy, Tailscale, Cloudflare), so a visitor can write the first entries, never the last. CF-Connecting-IP is not
// read there: a proxy that is not Cloudflare's passes on whatever the visitor wrote in it. No entry: the bucket
// `loopback`. A peer that is not the loopback is taken as it is, its headers ignored.
// On Workers (no peer), CF-Connecting-IP, which Cloudflare sets.
// A second count, slower, is of the refusals (`refusals`): who is refused again and again waits out the hour, though each
// minute stays under the first limit.
// An IPv6 address counts with its /64 (clientBlock): a home or a phone is given at least that many, and changes at will.
import type { Context, MiddlewareHandler } from "hono";
import { sha256 } from "../accounts/random.ts";
import type { SqlDb } from "../store/db.ts";

/** The counts' table, for `db`: the app's migration. A client is there by a hash of its address, until its window ends. */
export const LIMITS_MIGRATION = `-- The sign-in rate limit's counts (@hub/web-kit/server/limit), shared by every copy of the app that runs. A row is a
-- client's window under way; the ended ones go as new ones come. said: whether its stop was told.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset INTEGER NOT NULL,
  said INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rate_limits_reset ON rate_limits (reset);
`;

export interface RateLimitOptions {
  /** The window, in milliseconds (60 000 by default): a client's count starts again after it. */
  windowMs?: number;
  /** The requests a client may make in one window (20 by default: 10 sign-in attempts of two requests). */
  max?: number;
  /** The methods counted: the writes by default (POST, PUT, PATCH, DELETE), so a page reading its session passes. */
  methods?: readonly string[] | "all";
  /** The client's key (`clientBlock(clientAddress(c))` by default). */
  key?: (c: Context) => string;
  /** The clients remembered at most (10 000): past it, the ended windows go, then the oldest. */
  maxKeys?: number;
  /**
   * The refusals (401, 403) a client may get in one longer window, `{ max, windowMs }`, one hour by default; past them it
   * is answered 429 until that window ends. None by default here; buildServer gives REFUSALS to the sign-in routes.
   */
  refusals?: { max: number; windowMs?: number } | false;
  /**
   * Called when a client is stopped, once a window however much it insists: to keep a trace
   * (`() => accounts.note("refused-too-many")`) or to tell the owner. What it throws changes nothing to the answer.
   */
  onBlocked?: (c: Context) => unknown;
  /**
   * Keeps the counts in the app's store (LIMITS_MIGRATION) and not in memory: every copy of the app counts together, and a
   * restart forgets nothing. When the store cannot answer, its table missing for one, memory counts and the log says so once.
   */
  db?: SqlDb | ((c: Context) => SqlDb);
  /** The clock (tests). */
  now?: () => number;
}

/** The refusals of the sign-in routes, per client: 30 an hour, far above what a person mistypes. */
export const REFUSALS = { max: 30, windowMs: 60 * 60_000 } as const;
const REFUSED = new Set([401, 403]);

const WRITES = ["POST", "PUT", "PATCH", "DELETE"];
// An address as a proxy writes it: IPv4, IPv6 (with an IPv4 tail), nothing else and nothing long.
const ADDRESS = /^[0-9A-Fa-f.:]{2,45}$/;

/** Whether an address is this machine's: 127.0.0.0/8, ::1, or IPv4 loopback mapped in IPv6. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.toLowerCase();
  return a === "::1" || /^127\./.test(a) || /^::ffff:127\./.test(a);
}

/** The connection's own peer: @hono/node-server's socket (c.env.incoming), none on Workers. */
export function peerAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? undefined;
}

function named(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v && ADDRESS.test(v) ? v : undefined;
}

/** The client a local proxy names: the last X-Forwarded-For entry that is not this machine, or none. */
export function forwardedClient(header: string | null | undefined): string | undefined {
  const forwarded = header?.split(",").map(named) ?? [];
  while (isLoopback(forwarded.at(-1))) forwarded.pop();
  return forwarded.at(-1);
}

/** The client a request counts against, loopback-aware (see the top of this file). */
export function clientAddress(c: Context): string {
  const peer = peerAddress(c);
  if (peer !== undefined && !isLoopback(peer)) return peer;
  if (peer === undefined) return named(c.req.header("cf-connecting-ip")) ?? "unknown";
  return forwardedClient(c.req.header("x-forwarded-for")) ?? "loopback";
}

/** What an address counts with: itself in IPv4 (mapped in IPv6 or not), its /64 in IPv6; anything else as it is. */
export function clientBlock(address: string): string {
  const a = address.toLowerCase().replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) return mapped[1]!;
  if (!/^[0-9a-f:.]+$/.test(a) || !a.includes(":")) return address;
  const sides = a.split("::");
  if (sides.length > 2) return address;
  // An IPv4 tail stands for two groups; it is never in the first four.
  const groups = (side: string) => (side ? side.split(":").flatMap((g) => (g.includes(".") ? ["0", "0"] : [g])) : []);
  const head = groups(sides[0]!), tail = groups(sides[1] ?? "");
  const missing = 8 - head.length - tail.length;
  if (sides.length === 1 ? missing !== 0 : missing < 1) return address;
  const all = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return address;
  return `${all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

interface Bucket {
  count: number;
  reset: number;
  /** Whether onBlocked was called in this window. */
  said: boolean;
}

/** Counts by client in fixed windows. */
interface Counts {
  /** The client's window under way, or none. */
  at(k: string, t: number): Bucket | undefined | Promise<Bucket | undefined>;
  /** Counts one more. */
  add(k: string, t: number): Bucket | Promise<Bucket>;
  /** Whether this is the first time the window's stop is told. */
  say(k: string, b: Bucket): boolean | Promise<boolean>;
}

/** In memory, `maxKeys` clients at most: past it, the ended windows go, then the oldest. */
class Windows implements Counts {
  readonly max: number;
  readonly #windowMs: number;
  readonly #maxKeys: number;
  readonly #buckets = new Map<string, Bucket>();
  constructor(max: number, windowMs: number, maxKeys: number) {
    if (!(windowMs > 0) || !(max >= 1)) throw new Error("rateLimit: windowMs and max must be positive");
    this.max = max;
    this.#windowMs = windowMs;
    this.#maxKeys = maxKeys;
  }
  at(k: string, t: number): Bucket | undefined {
    const b = this.#buckets.get(k);
    return b && b.reset > t ? b : undefined;
  }
  say(_k: string, b: Bucket): boolean {
    const first = !b.said;
    b.said = true;
    return first;
  }
  add(k: string, t: number): Bucket {
    let b = this.at(k, t);
    if (!b) {
      if (!this.#buckets.has(k) && this.#buckets.size >= this.#maxKeys) this.#forget(t);
      b = { count: 0, reset: t + this.#windowMs, said: false };
      this.#buckets.delete(k);
      this.#buckets.set(k, b);
    }
    b.count++;
    return b;
  }
  #forget(t: number): void {
    for (const [k, b] of this.#buckets) if (b.reset <= t) this.#buckets.delete(k);
    for (const k of this.#buckets.keys()) {
      if (this.#buckets.size < this.#maxKeys) break;
      this.#buckets.delete(k);
    }
  }
}

interface Row {
  count: number;
  reset: number;
}

/** In the app's store. Each count is one write, so two copies of the app that count at once lose none. */
class StoredWindows implements Counts {
  readonly #db: SqlDb;
  readonly #kind: string;
  readonly #windowMs: number;
  constructor(db: SqlDb, kind: string, windowMs: number) {
    this.#db = db;
    this.#kind = kind;
    this.#windowMs = windowMs;
  }
  async #key(k: string): Promise<string> {
    return `${this.#kind}:${await sha256(k)}`;
  }
  async at(k: string, t: number): Promise<Bucket | undefined> {
    const r = await this.#db.first<Row>("SELECT count, reset FROM rate_limits WHERE key = ? AND reset > ?", [await this.#key(k), t]);
    return r ? { ...r, said: false } : undefined;
  }
  async add(k: string, t: number): Promise<Bucket> {
    const r = await this.#db.first<Row>(
      `INSERT INTO rate_limits (key, count, reset) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN reset > ?3 THEN count + 1 ELSE 1 END,
         said = CASE WHEN reset > ?3 THEN said ELSE 0 END,
         reset = CASE WHEN reset > ?3 THEN reset ELSE ?2 END
       RETURNING count, reset`,
      [await this.#key(k), t + this.#windowMs, t],
    );
    if (!r) throw new Error("rate_limits: nothing counted");
    if (r.count === 1) await this.#db.run("DELETE FROM rate_limits WHERE reset <= ?", [t]);
    return { ...r, said: false };
  }
  async say(k: string): Promise<boolean> {
    return (await this.#db.run("UPDATE rate_limits SET said = 1 WHERE key = ? AND said = 0", [await this.#key(k)])).changes === 1;
  }
}

/** The middleware: counts each client's requests in a fixed window and answers 429 past `max`, or past its refusals. */
export function rateLimit(options: RateLimitOptions = {}): MiddlewareHandler {
  const { windowMs = 60_000, max = 20, methods = WRITES, key = (c) => clientBlock(clientAddress(c)), maxKeys = 10_000, refusals, onBlocked, db, now = Date.now } = options;
  const refusedMs = (refusals && refusals.windowMs) || REFUSALS.windowMs;
  const requests = new Windows(max, windowMs, maxKeys);
  const refused = refusals ? new Windows(refusals.max, refusals.windowMs ?? refusedMs, maxKeys) : null;
  let told = false;
  /** One act on the counts: in the store when there is one that answers, else in memory. */
  const on = async <T>(c: Context, memory: Windows, act: (counts: Counts) => T | Promise<T>): Promise<T> => {
    if (!db) return act(memory);
    try {
      const store = typeof db === "function" ? db(c) : db;
      return await act(memory === refused ? new StoredWindows(store, "refused", refusedMs) : new StoredWindows(store, "asked", windowMs));
    } catch (e) {
      if (!told) console.warn(`rate limit: counted in memory, the store does not answer (LIMITS_MIGRATION): ${(e as Error).message}`);
      told = true;
      return act(memory);
    }
  };
  const counted = methods === "all" ? null : new Set(methods.map((m) => m.toUpperCase()));
  const secondsTo = (b: Bucket, t: number) => Math.max(1, Math.ceil((b.reset - t) / 1000));

  const stop = async (c: Context, memory: Windows, k: string, b: Bucket, t: number): Promise<Response> => {
    if (await on(c, memory, (counts) => counts.say(k, b))) {
      try {
        await onBlocked?.(c);
      } catch {
        // A trace that cannot be written never lets the client through.
      }
    }
    const resetSec = secondsTo(b, t);
    const res = c.json({ error: "too many requests", retryAfter: resetSec }, 429);
    res.headers.set("Retry-After", String(resetSec));
    res.headers.set("RateLimit-Limit", String(memory.max));
    res.headers.set("RateLimit-Remaining", "0");
    res.headers.set("RateLimit-Reset", String(resetSec));
    return res;
  };

  return async (c, next) => {
    if (counted && !counted.has(c.req.method)) return next();
    const t = now();
    const k = key(c);
    const held = refused ? await on(c, refused, (counts) => counts.at(k, t)) : undefined;
    if (refused && held && held.count >= refused.max) return stop(c, refused, k, held, t);
    const b = await on(c, requests, (counts) => counts.add(k, t));
    if (b.count > max) return stop(c, requests, k, b, t);
    await next();
    if (refused && REFUSED.has(c.res.status)) await on(c, refused, (counts) => counts.add(k, now()));
    c.res.headers.set("RateLimit-Limit", String(max));
    c.res.headers.set("RateLimit-Remaining", String(max - b.count));
    c.res.headers.set("RateLimit-Reset", String(secondsTo(b, t)));
  };
}
