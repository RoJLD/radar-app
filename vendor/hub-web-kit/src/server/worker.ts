// An app on Cloudflare Workers: the same routes over D1, with passkey accounts at the origin the app's variable names
// (RADAR_ORIGIN, PLANTES_ORIGIN). Taken from Radar's and Plantes' src/worker.ts, parameterised (ADR-017); the page's
// guards (headers.ts) are added here too, which neither app's entry did, and a write another site sent is refused
// (writes.ts).
//
//   export default workerEntry({ originVar: "PLANTES_ORIGIN",
//     create: ({ db, origin }) => createPlantes({ db, auth: { mode: "passkey", origin } }) });
import { Hono } from "hono";
import { d1Db, type D1Like, type SqlDb } from "../store/db.ts";
import { bodyMaxFrom, TOO_LARGE, withinBody } from "./body.ts";
import { originFrom, setHsts, setSecurityHeaders, type HeaderOptions } from "./headers.ts";
import { rateLimit, REFUSALS, type RateLimitOptions } from "./limit.ts";
import { FOREIGN_WRITE, writeAllowed } from "./writes.ts";

/** What the app's factory answers: anything with Hono's fetch. */
export interface FetchApp {
  fetch(request: Request, env?: unknown, ctx?: unknown): Response | Promise<Response>;
}

export interface WorkerOptions<E> extends HeaderOptions {
  /** The variable that holds the page's https origin (passkeys need it); no origin, no answer. */
  originVar: string;
  /** The D1 binding's name (DB). */
  binding?: string;
  /** Builds the app for one request, over D1 at the checked origin. */
  create(deps: { db: SqlDb; origin: string; env: E }): FetchApp;
  /** The largest body a request may have, in bytes (BODY_MAX, 32 MiB, by default); a larger one is answered 413. */
  bodyMax?: number;
  /**
   * The rate limit on the sign-in routes, as buildServer's: 20 writes a minute and 30 refusals an hour per client. Counted
   * in the app's store, for Cloudflare runs many copies of the app: add LIMITS_MIGRATION (./limit.ts) to its migrations.
   * Until then each copy counts alone, and its log says so. Options to change it, false for none.
   */
  authLimit?: RateLimitOptions | false;
  /** A cron trigger (Radar's ingestor), passed through as is. */
  scheduled?(event: unknown, env: E, ctx: unknown): Promise<void>;
}

export interface WorkerEntry<E> {
  fetch(request: Request, env: E, ctx?: unknown): Promise<Response>;
  scheduled?(event: unknown, env: E, ctx: unknown): Promise<void>;
}

const refuse = (error: string) => Response.json({ error }, { status: 500 });

/** The Workers module: `export default workerEntry({ ... })`. */
export function workerEntry<E extends object>(options: WorkerOptions<E>): WorkerEntry<E> {
  const binding = options.binding ?? "DB";
  const max = bodyMaxFrom(options.bodyMax);
  const { authLimit = {} } = options;
  const limit = authLimit
    ? rateLimit({ refusals: REFUSALS, db: (c) => d1Db((c.env as Record<string, unknown>)[binding] as D1Like), ...authLimit })
    : null;
  const entry: WorkerEntry<E> = {
    async fetch(asked, env, ctx) {
      const url = new URL(asked.url);
      const guard = (headers: Headers) => {
        setSecurityHeaders(headers, url.pathname, options);
        if (url.protocol === "https:") setHsts(headers);
      };
      const no = (error: string, status: number) => {
        const res = Response.json({ error }, { status });
        guard(res.headers);
        return res;
      };
      if (!writeAllowed(asked)) return no(FOREIGN_WRITE, 403);
      const request = await withinBody(asked, max);
      if (!request) return no(TOO_LARGE, 413);
      const vars = env as Record<string, unknown>;
      const raw = vars[options.originVar];
      if (typeof raw !== "string" || !raw) return refuse(`${options.originVar} is not set`);
      let origin: string;
      try {
        origin = originFrom(raw, options.originVar);
      } catch (e) {
        return refuse((e as Error).message);
      }
      const d1 = vars[binding] as D1Like | undefined;
      if (!d1) return refuse(`the D1 binding ${binding} is missing`);
      const answer = async () => options.create({ db: d1Db(d1), origin, env }).fetch(request, env, ctx);
      const res = limit && url.pathname.startsWith("/auth/")
        ? await new Hono().use("*", limit).all("*", answer).fetch(request, env, ctx as never)
        : await answer();
      // A WebSocket upgrade's answer cannot be copied; it carries no page.
      if (res.status === 101) return res;
      const out = new Response(res.body, res);
      guard(out.headers);
      return out;
    },
  };
  if (options.scheduled) entry.scheduled = options.scheduled;
  return entry;
}
