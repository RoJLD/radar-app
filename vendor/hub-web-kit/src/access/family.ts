// @hub/web-kit/access/family: apps that share the same spaces (the Coulisses apps: a troupe). One of them holds the
// members, the roles and the links; the others ask it who a link's holder is and keep no second list.
//
//   app.route("/", familyRoutes(access));                                  // in the app that holds the spaces
//   const caller = await familyOf("http://127.0.0.1:8860").open(token);    // in the others
//
// The link itself is the proof: whoever holds it could ask the first app the same. No Node import.
import { Hono } from "hono";
import type { Access, Caller } from "./index.ts";

/** A link's holder, as the app that holds the spaces answers. */
export type LinkCaller = Extract<Caller, { via: "link" }>;

export const FAMILY_PATH = "/api/access/caller";
const BEARER = /^Bearer ([A-Za-z0-9_-]{16,128})$/;

/** `GET /api/access/caller` with `Authorization: Bearer <link>`: the caller, or 401. Leave it open in the app's guard. */
export function familyRoutes(access: Pick<Access, "open">): Hono {
  const app = new Hono();
  app.get(FAMILY_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    const caller = await access.open(BEARER.exec(c.req.header("authorization") ?? "")?.[1]);
    return caller ? c.json({ caller }) : c.json({ error: "unknown link" }, 401);
  });
  return app;
}

export interface FamilyOptions {
  fetch?: typeof fetch;
  /** 5 000 by default. */
  timeoutMs?: number;
}

/**
 * The app that holds the spaces, at its origin. `open` answers null for a link that opens nothing, and throws when the
 * app does not answer: the page then says it is unreachable, never that the link has ended.
 */
export function familyOf(origin: string, options: FamilyOptions = {}): { open(token: string): Promise<LinkCaller | null> } {
  const url = new URL(FAMILY_PATH, origin);
  if (url.origin !== origin) throw new Error(`familyOf: an origin and nothing after it, such as ${url.origin}`);
  const call = options.fetch ?? fetch;
  return {
    async open(token) {
      const authorization = `Bearer ${token}`;
      if (!BEARER.test(authorization)) return null;
      const r = await call(url, { headers: { authorization }, redirect: "error", signal: AbortSignal.timeout(options.timeoutMs ?? 5000) });
      if (r.status === 401) return null;
      if (!r.ok) throw new Error(`the app that holds the spaces answered ${r.status}`);
      const caller = ((await r.json()) as { caller?: Partial<LinkCaller> }).caller;
      const known = caller?.via === "link" && typeof caller.space === "string" && (caller.role === "member" ? typeof caller.member === "string" : caller.role === "guest" && typeof caller.opens === "string");
      if (!known) throw new Error("the app that holds the spaces answered something else than a link's holder");
      return caller as LinkCaller;
    },
  };
}
