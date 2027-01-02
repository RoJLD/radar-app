// @hub/web-kit/opening: an app opened to other people by a setting, while it runs (
// ADR-2026-12-25-kit-opening-setting). At first it answers this computer alone and nobody signs in. Opened, it also answers
// at an https address, and everybody signs in, on this computer too. The server still listens on 127.0.0.1: a proxy the
// owner sets up (Tailscale, a tunnel) carries the address to it, and nothing here opens a network door.
//
//   const opening = createOpening({ db, port, name: "Garde-manger", cookie: "garde-manger", lib: webauthn });
//   app.route("/", opening.routes);
//   app.use("/api/*", opening.guard);                       // 401 for who is not signed in
//   const server = buildServer({ routes: app, port, webRoot, admit: opening.admit });
//   opening.userOf(c)                                       // the person of a request, after the guard
//
//   GET  /api/opening                        {level, origin, owner, atMost?, people?}
//   POST /api/opening          {level, origin?, name?}      the owner; answers {level, origin, link?}
//   POST /api/opening/people   {name} or {id}               the owner; an invitation's link
//   POST /api/opening/people/remove  {id}                   the owner
//   POST /auth/key             {key}                        a key's person signed in, once
//   /auth/*                                                 the sign-in of ../accounts, at the address asked
//
// A person comes by an invitation of the owner, never by themselves. Node or Workers: no Node import.
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { Accounts, jsonBody, passkeyAuth, tidyHourly, type AccountsOptions, type KeptSaid, type PasskeyAuth, type SessionCare, type SignInAlarm, type SignInTexts, type WebAuthnLib } from "../accounts/index.ts";
import { forwardedClient } from "../server/limit.ts";
import type { SqlDb } from "../store/db.ts";
import { LEVELS, OpeningRefused, openingStore, privateAddress, type Level, type OpeningRefusal, type OpeningState, type OpeningStore } from "./state.ts";

export * from "./state.ts";

export const OPENING_TEXTS = {
  signIn: "Connectez-vous.",
  ownerOnly: "Seule la personne qui fait tourner l'app peut changer ce réglage.",
  level: "Réglage inconnu.",
  key: "Ce lien n'ouvre plus rien : il a expiré, ou il a déjà servi. Demandez-en un nouveau.",
  noSignUp: "On entre ici sur invitation : demandez un lien à la personne qui fait tourner l'app.",
  origin: "Donnez l'adresse https de l'app, par exemple https://app.example.org, sans rien après.",
  name: "Donnez un nom de 1 à 60 caractères.",
  owner: "Donnez d'abord votre nom : votre compte est créé avant d'ouvrir, et garde les données déjà là.",
  ownerStays: "Votre compte ne peut pas être retiré.",
  unknown: "Personne inconnue.",
  closed: "L'app est fermée : ouvrez-la d'abord.",
  tooFar: "Cette app ne s'ouvre pas si loin : ce qu'elle garde doit rester sur vos propres appareils.",
};
export type OpeningTexts = typeof OPENING_TEXTS;

export interface OpeningOptions {
  db: SqlDb;
  /** The port the server listens on. */
  port: number;
  /** The app's name, as a device shows it beside the passkey. */
  name: string;
  /** The cookies' prefix, the app's own. */
  cookie: string;
  /** Keeps the trace of sign-ins and refusals (accounts' SIGN_IN_TRACE_MIGRATION, the app's): off by default. */
  trace?: AccountsOptions["trace"];
  /** What the app says it keeps of people (accounts' KeptSaid). */
  kept?: KeptSaid;
  /**
   * The furthest this app may ever be opened (OpeningStoreOptions). Below "internet", a request that comes by the app's
   * address from no private network is refused too, whatever the owner's proxy or tunnel lets through.
   */
  atMost?: Level;
  /** Tells the owner of an unusual number of refusals (accounts' SignInAlarm); needs the trace. */
  alarm?: SignInAlarm;
  /** The care of the sessions (accounts' SessionCare); the owner is then asked their passkey again before changing who gets in. */
  care?: SessionCare;
  /** The way back in when every passkey is lost (accounts' RECOVERY_MIGRATION); needs `care`. */
  recovery?: AccountsOptions["recovery"];
  /** @simplewebauthn/server. */
  lib: WebAuthnLib;
  /** The user id the app's data carries while nobody signs in; the owner's account takes it. "local" by default. */
  localUser?: string;
  /** More ways in for each address the app answers at, such as commonAccount(accounts, signIn, …).routes. */
  more?: (signIn: PasskeyAuth, accounts: Accounts) => Hono;
  texts?: Partial<OpeningTexts>;
  signInTexts?: Partial<SignInTexts>;
  now?: () => Date;
}

export interface Opening {
  readonly routes: Hono;
  readonly accounts: Accounts;
  readonly store: OpeningStore;
  /** For buildServer: whether the server answers this request at all. Read each time. */
  admit(request: Request): Promise<boolean>;
  /** The person of a request: the local user while the app is closed, else who is signed in, or null. */
  userOf(c: Context): Promise<string | null>;
  /** The same after the guard, for a piece that gives the request alone: createPush and createAi's `userOf`. */
  personOf(request: Request): string | null;
  /** Lets a signed-in person through, or everybody of this computer while the app is closed; else 401. */
  readonly guard: MiddlewareHandler;
}

/** What a proxy adds. A request that has one came from elsewhere, whatever its Host says. */
const CARRIED = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "cf-connecting-ip", "tailscale-user-login"];

export function createOpening(options: OpeningOptions): Opening {
  const { db, port } = options;
  const say: OpeningTexts = { ...OPENING_TEXTS, ...options.texts };
  const store = openingStore(db, options);
  const accounts = new Accounts(db, { now: options.now, trace: options.trace, alarm: options.alarm, care: options.care, recovery: options.recovery });
  tidyHourly(accounts);
  // This computer's own names (../server/node.ts says why each app may have one); no Node import here.
  const mine = (host: string) => host.endsWith(`:${port}`) && /^(127\.0\.0\.1|localhost|[a-z0-9][a-z0-9-]{0,62}\.localhost):\d+$/.test(host);
  const hostOf = (request: Request) => request.headers.get("host") ?? new URL(request.url).host;

  /** Where a request came in: this computer, the app's address, or nowhere it answers. */
  const doorOf = (request: Request, state: OpeningState): string | null => {
    const host = hostOf(request);
    if (mine(host)) return CARRIED.some((h) => request.headers.has(h)) ? null : `http://${host}`;
    if (state.level === "me" || !state.origin || new URL(state.origin).host !== host) return null;
    // The app cannot see what carries its address, a private network or the whole internet; it sees who comes by it.
    if (store.atMost !== "internet" && !privateAddress(forwardedClient(request.headers.get("x-forwarded-for")) ?? "")) return null;
    return state.origin;
  };

  // A sign-in is bound to its address: one for each the app answers at.
  const doors = new Map<string, { signIn: PasskeyAuth; routes: Hono }>();
  const doorAt = (origin: string) => {
    let door = doors.get(origin);
    if (!door) {
      // The address changed: the former one's sign-in goes.
      for (const known of doors.keys()) if (known.startsWith("https:")) doors.delete(known);
      const signIn = passkeyAuth(accounts, {
        kept: options.kept,
        origin, name: options.name, cookie: options.cookie, lib: options.lib,
        // Nobody signs up alone: a code nobody has.
        invite: crypto.randomUUID(),
        texts: { invite: say.noSignUp, ...options.signInTexts },
      });
      const routes = new Hono();
      routes.route("/", signIn.routes);
      if (options.more) routes.route("/", options.more(signIn, accounts));
      doors.set(origin, (door = { signIn, routes }));
    }
    return door;
  };
  const doorFor = async (request: Request) => {
    const state = await store.read();
    const origin = doorOf(request, state);
    return { state, door: origin ? doorAt(origin) : null };
  };

  const userOf: Opening["userOf"] = async (c) => {
    const { state, door } = await doorFor(c.req.raw);
    if (!door) return null;
    return state.level === "me" ? store.localUser : door.signIn.currentUser(c);
  };
  const persons = new WeakMap<Request, string>();
  const guard: MiddlewareHandler = async (c, next) => {
    const user = await userOf(c);
    if (!user) return c.json({ error: say.signIn }, 401);
    persons.set(c.req.raw, user);
    return next();
  };

  const wordOf: Record<OpeningRefusal, string> = { origin: say.origin, name: say.name, owner: say.owner, unknown: say.unknown, closed: say.closed, "too-far": say.tooFar };
  const linkTo = (origin: string, key: string) => `${origin}/#key=${key}`;

  const routes = new Hono();
  routes.onError((e, c) => {
    if (e instanceof OpeningRefused) return c.json({ error: wordOf[e.code], code: e.code }, e.code === "unknown" ? 404 : e.code === "closed" ? 409 : e.code === "too-far" ? 403 : 400);
    throw e;
  });
  const ownerOnly: MiddlewareHandler = async (c, next) => {
    c.header("Cache-Control", "no-store");
    const user = await userOf(c);
    if (!user) return c.json({ error: say.signIn }, 401);
    if (user !== store.localUser) return c.json({ error: say.ownerOnly }, 403);
    // A write names the page's own address, as the sign-in's do.
    if (c.req.method !== "GET" && c.req.header("origin") !== doorOf(c.req.raw, await store.read())) return c.json({ error: "foreign origin" }, 403);
    if (c.req.method !== "GET") {
      const no = await (await doorFor(c.req.raw)).door?.signIn.unsure(c, { forGood: true }); // each of them gives or takes a way in
      if (no) return no;
    }
    return next();
  };

  routes.get("/api/opening", async (c) => {
    c.header("Cache-Control", "no-store");
    const user = await userOf(c);
    const { level, origin } = await store.read();
    if (!user) return c.json({ level, origin, owner: false });
    const owner = user === store.localUser;
    return c.json({ level, origin, owner, ...(store.atMost === "internet" ? {} : { atMost: store.atMost }), ...(owner ? { people: await store.people() } : {}) });
  });

  routes.post("/api/opening", ownerOnly, async (c) => {
    const b = (await jsonBody(c)) ?? {};
    if (!LEVELS.includes(b.level as Level)) return c.json({ error: say.level, code: "level" }, 400);
    const level = b.level as Level;
    if (level === "me") return c.json(await store.close());
    const before = await store.read();
    const state = await store.open(level, b.origin, b.name);
    // Whoever opens it here was its only user a moment ago: their page goes on, signed in.
    if (before.level === "me") await (await doorFor(c.req.raw)).door!.signIn.enter(c, store.localUser);
    // The owner's way in at the new address, where a passkey can be made.
    const fresh = before.level === "me" || before.origin !== state.origin;
    return c.json({ ...state, ...(fresh ? { link: linkTo(state.origin!, await store.ownerKey()) } : {}) });
  });

  // Who came in and what was refused, for the owner; empty without the trace.
  routes.get("/api/opening/events", ownerOnly, async (c) => c.json({ events: await accounts.events({ limit: 200 }) }));

  routes.post("/api/opening/people", ownerOnly, async (c) => {
    const b = (await jsonBody(c)) ?? {};
    const { origin } = await store.read();
    if (typeof b.id === "string") return c.json({ id: b.id, link: linkTo(origin!, await store.inviteAgain(b.id)) });
    const { id, key } = await store.invite(b.name);
    return c.json({ id, link: linkTo(origin!, key) }, 201);
  });

  routes.post("/api/opening/people/remove", ownerOnly, async (c) => {
    const id = (await jsonBody(c))?.id;
    if (id === store.localUser) return c.json({ error: say.ownerStays, code: "owner" }, 400);
    await store.remove(typeof id === "string" ? id : "");
    return c.body(null, 204);
  });

  routes.post("/auth/key", async (c) => {
    c.header("Cache-Control", "no-store");
    const { state, door } = await doorFor(c.req.raw);
    if (!door || !door.signIn.sameOrigin(c)) return c.json({ error: door?.signIn.texts.origin ?? say.signIn }, 403);
    const user = state.level === "me" ? null : await store.useKey((await jsonBody(c))?.key);
    if (!user) {
      await accounts.note("refused-invite");
      return c.json({ error: say.key }, 401);
    }
    await door.signIn.enter(c, user, { sure: true });
    return c.json({ user: { id: user, displayName: await accounts.displayName(user) }, passkeys: (await accounts.passkeysOf(user)).length });
  });

  // The rest of /auth: the sign-in of the address the request came to. Closed, nobody signs in.
  routes.all("/auth/*", async (c) => {
    const { state, door } = await doorFor(c.req.raw);
    if (!door) return c.json({ error: say.signIn }, 403);
    if (state.level === "me") return c.req.path === "/auth/mode" ? c.json({ mode: "local" }) : c.json({ error: say.closed, code: "closed" }, 409);
    return door.routes.fetch(c.req.raw);
  });

  return {
    routes,
    accounts,
    store,
    async admit(request) {
      return doorOf(request, await store.read()) !== null;
    },
    userOf,
    personOf: (request) => persons.get(request) ?? null,
    guard,
  };
}
