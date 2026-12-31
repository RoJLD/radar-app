// A rate limit for the sign-in routes: so many requests a window per client, then
// 429 with Retry-After. buildServer (./server/node) mounts it on /auth/* by default; an app may mount it elsewhere.
// No Node import: the Workers entry can use it too (one isolate's memory there, a first line, not a global count).
//
// The client is its address, loopback-aware: the app's server listens on 127.0.0.1 only (ADR-017), so a request whose
// peer is the loopback came from this machine or through a local proxy or tunnel (Caddy, cloudflared) in front of it;
// then the client is the last X-Forwarded-For entry that is not the loopback: each proxy adds its own peer at the end
// (Caddy, Tailscale, Cloudflare), so a visitor can write the first entries, never the last. CF-Connecting-IP is not
// read there: a proxy that is not Cloudflare's passes on whatever the visitor wrote in it. No entry: the bucket
// `loopback`. A peer that is not the loopback is taken as it is, its headers ignored.
// On Workers (no peer), CF-Connecting-IP, which Cloudflare sets.
// An IPv6 address counts with its /64 (clientBlock): a home or a phone is given at least that many, and changes at will.
import type { Context, MiddlewareHandler } from "hono";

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
  /** The clock (tests). */
  now?: () => number;
}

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

/** The client a request counts against, loopback-aware (see the top of this file). */
export function clientAddress(c: Context): string {
  const peer = peerAddress(c);
  if (peer !== undefined && !isLoopback(peer)) return peer;
  if (peer === undefined) return named(c.req.header("cf-connecting-ip")) ?? "unknown";
  const forwarded = c.req.header("x-forwarded-for")?.split(",").map(named) ?? [];
  while (isLoopback(forwarded.at(-1))) forwarded.pop();
  return forwarded.at(-1) ?? "loopback";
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
}

/** The middleware: counts each client's requests in a fixed window and answers 429 past `max`. */
export function rateLimit(options: RateLimitOptions = {}): MiddlewareHandler {
  const { windowMs = 60_000, max = 20, methods = WRITES, key = (c) => clientBlock(clientAddress(c)), maxKeys = 10_000, now = Date.now } = options;
  if (!(windowMs > 0) || !(max >= 1)) throw new Error("rateLimit: windowMs and max must be positive");
  const counted = methods === "all" ? null : new Set(methods.map((m) => m.toUpperCase()));
  const buckets = new Map<string, Bucket>();

  const forget = (t: number) => {
    for (const [k, b] of buckets) if (b.reset <= t) buckets.delete(k);
    for (const k of buckets.keys()) {
      if (buckets.size < maxKeys) break;
      buckets.delete(k);
    }
  };

  return async (c, next) => {
    if (counted && !counted.has(c.req.method)) return next();
    const t = now();
    const k = key(c);
    let b = buckets.get(k);
    if (!b || b.reset <= t) {
      if (!b && buckets.size >= maxKeys) forget(t);
      b = { count: 0, reset: t + windowMs };
      buckets.delete(k);
      buckets.set(k, b);
    }
    b.count++;
    const resetSec = Math.max(1, Math.ceil((b.reset - t) / 1000));
    if (b.count > max) {
      const res = c.json({ error: "too many requests", retryAfter: resetSec }, 429);
      res.headers.set("Retry-After", String(resetSec));
      res.headers.set("RateLimit-Limit", String(max));
      res.headers.set("RateLimit-Remaining", "0");
      res.headers.set("RateLimit-Reset", String(resetSec));
      return res;
    }
    await next();
    c.res.headers.set("RateLimit-Limit", String(max));
    c.res.headers.set("RateLimit-Remaining", String(max - b.count));
    c.res.headers.set("RateLimit-Reset", String(resetSec));
  };
}
