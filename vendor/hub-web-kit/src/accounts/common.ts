// @hub/web-kit/accounts/common: a common account as one more way into an account the app already holds (
// ADR-2026-12-25-kit-common-account). Off unless the host names a provider (any OpenID Connect issuer), and then each
// person's own choice. The app's account keeps its id, its data and its roles: joining adds a row, leaving removes it.
//
//   import * as oauth from "oauth4webapi";
//   const common = commonAccount(accounts, signIn, { db, lib: oauth, provider: () => settings.commonAccount });
//   app.route("/", common.routes);        // beside signIn.routes
//
//   GET  /auth/common                     {available, name?, joined, ownKey}
//   POST /auth/common/start    {purpose: "sign-in" | "sign-up" | "join", displayName?, invite?}   -> {url}, where the page goes
//   GET  /auth/common/callback            the provider sends the person back: to `back`?common=<outcome>
//   POST /auth/common/leave               409 while the app holds no passkey of theirs
//
// Two accounts are never merged, and a name or an e-mail never links one: only the provider's own id for the person
// does, checked while they are signed in here. The app gives the OpenID library. No Node import: Workers too.
import type * as oauth4webapi from "oauth4webapi";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { SqlDb } from "../store/db.ts";
import { CHALLENGE_MINUTES, jsonBody, shortText, type Accounts, type PasskeyAuth } from "./index.ts";
import { randomToken, sha256 } from "./random.ts";

/** The common account's tables: the app's migration, after ACCOUNTS_MIGRATION. */
export const COMMON_ACCOUNT_MIGRATION = `-- A common account joined to an account of this app (@hub/web-kit/accounts/common). It holds nothing of the app: a row
-- removed leaves the account, its data and its roles as they are.
CREATE TABLE IF NOT EXISTS common_accounts (
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  PRIMARY KEY (issuer, subject),
  UNIQUE (issuer, user_id)
);
CREATE INDEX IF NOT EXISTS common_accounts_user ON common_accounts (user_id);

-- A round trip to the provider: five minutes, used once, known by the SHA-256 of its cookie.
CREATE TABLE IF NOT EXISTS common_account_trips (
  id_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('sign-in', 'sign-up', 'join')),
  issuer TEXT NOT NULL,
  state TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  user_id TEXT,
  display_name TEXT,
  expires_at TEXT NOT NULL
);
`;

/** Who holds the common accounts, as the host sets it. */
export interface CommonProvider {
  /** The issuer's address, https (http on this computer alone). */
  issuer: string;
  clientId: string;
  /** Absent for a client that cannot keep one. */
  clientSecret?: string;
  /** What the page calls it. */
  name: string;
}

/** The part of oauth4webapi this piece calls: the app passes the module. */
export type OpenIdLib = Pick<
  typeof oauth4webapi,
  | "allowInsecureRequests"
  | "authorizationCodeGrantRequest"
  | "calculatePKCECodeChallenge"
  | "ClientSecretPost"
  | "customFetch"
  | "discoveryRequest"
  | "generateRandomCodeVerifier"
  | "generateRandomNonce"
  | "generateRandomState"
  | "getValidatedIdTokenClaims"
  | "None"
  | "processAuthorizationCodeResponse"
  | "processDiscoveryResponse"
  | "validateAuthResponse"
>;

export const COMMON_ACCOUNT_TEXTS = {
  off: "Cette app n'utilise pas de compte commun.",
  purpose: "Demande inconnue.",
  signedOut: "Connectez-vous.",
  invite: "Code d'invitation incorrect.",
  name: "Donnez un nom de 1 à 60 caractères.",
  unreachable: "Le service du compte commun ne répond pas. Votre clé d'accès marche toujours.",
  ownKey: "Ajoutez d'abord une clé d'accès à cette app : sans elle, vous ne pourriez plus entrer.",
};
export type CommonAccountTexts = typeof COMMON_ACCOUNT_TEXTS;

/**
 * What the page finds in `?common=` after the round trip. `unknown`: no account here has this common account (sign up,
 * or sign in with the passkey and join). `taken`: another account here has it, or this one has another.
 */
export type CommonOutcome = "signed-in" | "signed-up" | "joined" | "unknown" | "taken" | "cancelled" | "ended" | "failed";

export interface CommonAccountOptions {
  db: SqlDb;
  /** oauth4webapi. */
  lib: OpenIdLib;
  /** Read at each request, so that a setting applies while the app runs. null: no common account. */
  provider: () => CommonProvider | null | Promise<CommonProvider | null>;
  /** The page's path the person comes back to; "/" by default. */
  back?: string;
  texts?: Partial<CommonAccountTexts>;
  /** For the tests: the time, and the way to the provider. */
  now?: () => Date;
  fetch?: typeof fetch;
}

export interface CommonAccount {
  readonly routes: Hono;
  /** People who would be shut out if the common account were turned off: they have joined it and have no passkey here. */
  withoutOwnKey(): Promise<{ id: string; displayName: string }[]>;
}

type Purpose = "sign-in" | "sign-up" | "join";
const PURPOSES: readonly unknown[] = ["sign-in", "sign-up", "join"] satisfies Purpose[];
interface Trip {
  purpose: Purpose;
  issuer: string;
  state: string;
  nonce: string;
  verifier: string;
  user_id: string | null;
  display_name: string | null;
  expires_at: string;
}

export const COMMON_CALLBACK = "/auth/common/callback";
const TIMEOUT_MS = 8_000;
const HERE = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function commonAccount(accounts: Accounts, signIn: PasskeyAuth, options: CommonAccountOptions): CommonAccount {
  const { db, lib } = options;
  const back = options.back ?? "/";
  if (!/^\/(?![/\\])[^?#]*$/.test(back)) throw new Error("commonAccount: back is a path of the page, such as /");
  const say: CommonAccountTexts = { ...COMMON_ACCOUNT_TEXTS, ...options.texts };
  const now = options.now ?? (() => new Date());
  const iso = (offsetMs = 0) => new Date(now().getTime() + offsetMs).toISOString();
  const secure = signIn.origin.startsWith("https:");
  const TRIP = signIn.cookieName("common");
  const once = secure ? "/" : "/auth/common";
  const redirectUri = signIn.origin + COMMON_CALLBACK;

  /** The options of each call to the provider: http is for a provider on this computer. */
  const http = (issuer: URL) => ({
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(issuer.protocol === "http:" && HERE.has(issuer.hostname) ? { [lib.allowInsecureRequests]: true } : {}),
    ...(options.fetch ? { [lib.customFetch]: options.fetch as never } : {}),
  });
  const discover = async (p: CommonProvider) => {
    const issuer = new URL(p.issuer);
    return lib.processDiscoveryResponse(issuer, await lib.discoveryRequest(issuer, http(issuer)));
  };

  const accountOf = async (issuer: string, subject: string) =>
    (await db.first<{ user_id: string }>("SELECT user_id FROM common_accounts WHERE issuer = ? AND subject = ?", [issuer, subject]))?.user_id ?? null;
  const joinedTo = async (issuer: string, userId: string) => Boolean(await db.first("SELECT 1 AS x FROM common_accounts WHERE issuer = ? AND user_id = ?", [issuer, userId]));
  const joinWrite = (issuer: string, subject: string, userId: string) => ({
    sql: "INSERT INTO common_accounts (issuer, subject, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    params: [issuer, subject, userId, iso(), iso()],
  });

  /** The trip of the cookie, removed as it is read; null when unknown, used or ended. */
  const takeTrip = async (c: Context): Promise<Trip | null> => {
    const id = getCookie(c, TRIP);
    deleteCookie(c, TRIP, { path: once, secure });
    if (!id) return null;
    const hash = await sha256(id);
    const trip = await db.first<Trip>("SELECT * FROM common_account_trips WHERE id_hash = ?", [hash]);
    const taken = (await db.run("DELETE FROM common_account_trips WHERE id_hash = ?", [hash])).changes === 1;
    return trip && taken && trip.expires_at > iso() ? trip : null;
  };

  /** Who the provider says came back: its id for them and their name. Throws when anything does not match. */
  const identify = async (p: CommonProvider, trip: Trip, url: URL): Promise<{ subject: string; name: string | null }> => {
    const server = await discover(p);
    const client = { client_id: p.clientId };
    const params = lib.validateAuthResponse(server, client, url, trip.state);
    const answer = await lib.authorizationCodeGrantRequest(
      server,
      client,
      p.clientSecret ? lib.ClientSecretPost(p.clientSecret) : lib.None(),
      params,
      redirectUri,
      trip.verifier,
      http(new URL(p.issuer)),
    );
    const claims = lib.getValidatedIdTokenClaims(await lib.processAuthorizationCodeResponse(server, client, answer, { expectedNonce: trip.nonce, requireIdToken: true }));
    if (!claims) throw new Error("the provider gave no identity");
    return { subject: claims.sub, name: shortText(claims.name) ?? null };
  };

  const finish = async (c: Context): Promise<CommonOutcome> => {
    const trip = await takeTrip(c);
    if (!trip) return "ended";
    const p = await options.provider();
    // Turned off, or another provider named, while the person was away.
    if (!p || p.issuer !== trip.issuer) return "ended";
    // The address the provider was given, whatever a proxy made of the request's.
    const url = new URL(redirectUri + new URL(c.req.url).search);
    if (url.searchParams.get("error") === "access_denied" && url.searchParams.get("state") === trip.state) return "cancelled";
    let who: { subject: string; name: string | null };
    try {
      who = await identify(p, trip, url);
    } catch {
      return "failed";
    }
    const known = await accountOf(p.issuer, who.subject);

    if (trip.purpose === "join") {
      // For the person who asked, still signed in here.
      if (!trip.user_id || (await signIn.currentUser(c)) !== trip.user_id) return "ended";
      if (known) return known === trip.user_id ? "joined" : "taken";
      await db.batch([joinWrite(p.issuer, who.subject, trip.user_id)]);
      return (await accountOf(p.issuer, who.subject)) === trip.user_id ? "joined" : "taken";
    }
    if (known) {
      await db.run("UPDATE common_accounts SET last_used_at = ? WHERE issuer = ? AND subject = ?", [iso(), p.issuer, who.subject]);
      await signIn.enter(c, known);
      return "signed-in";
    }
    if (trip.purpose === "sign-in") return "unknown";
    const name = trip.display_name ?? who.name;
    if (!name) return "failed";
    const userId = trip.user_id ?? signIn.newUserId();
    if (!(await signIn.takesIn(userId))) return "ended";
    // The account and its common account in one write; of two sign-ups at once, the second changes nothing.
    await db.batch([
      {
        sql: "INSERT INTO users (id, display_name, created_at) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM common_accounts WHERE issuer = ? AND subject = ?)",
        params: [userId, name, iso(), p.issuer, who.subject],
      },
      {
        sql: "INSERT INTO common_accounts (issuer, subject, user_id, created_at, last_used_at) SELECT ?, ?, id, ?, ? FROM users WHERE id = ?",
        params: [p.issuer, who.subject, iso(), iso(), userId],
      },
    ]);
    if ((await accountOf(p.issuer, who.subject)) !== userId) return "taken";
    await signIn.enter(c, userId, { isNew: true });
    return "signed-up";
  };

  const routes = new Hono();
  routes.use("/auth/common/*", async (c, next) => {
    if (c.req.method === "POST" && !signIn.sameOrigin(c)) return c.json({ error: signIn.texts.origin }, 403);
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  routes.get("/auth/common", async (c) => {
    c.header("Cache-Control", "no-store");
    const p = await options.provider();
    const userId = await signIn.currentUser(c);
    return c.json({
      available: Boolean(p),
      ...(p ? { name: p.name } : {}),
      joined: Boolean(p && userId && (await joinedTo(p.issuer, userId))),
      ownKey: Boolean(userId && (await accounts.passkeysOf(userId)).length),
    });
  });

  routes.post("/auth/common/start", async (c) => {
    const p = await options.provider();
    if (!p) return c.json({ error: say.off }, 404);
    const b = await jsonBody(c);
    if (!b || !PURPOSES.includes(b.purpose)) return c.json({ error: say.purpose, field: "purpose" }, 400);
    const purpose = b.purpose as Purpose;
    const userId = purpose === "join" ? await signIn.currentUser(c) : null;
    if (purpose === "join" && !userId) return c.json({ error: say.signedOut }, 401);
    // Another way in is not for somebody a recovery code let in: it would outlive their hold.
    const no = purpose === "join" ? await signIn.held(c) : null;
    if (no) return no;
    const displayName = purpose === "sign-up" ? shortText(b.displayName) : null;
    if (displayName === undefined) return c.json({ error: say.name, field: "displayName" }, 400);
    // The account's id is drawn now: the invitation is held for it until the person is back.
    const newUser = purpose === "sign-up" ? signIn.newUserId() : null;
    if (newUser && !(await signIn.admits(b.invite, newUser))) {
      await accounts.note("refused-invite");
      return c.json({ error: say.invite, field: "invite" }, 403);
    }

    const trip = { state: lib.generateRandomState(), nonce: lib.generateRandomNonce(), verifier: lib.generateRandomCodeVerifier() };
    let url: URL;
    try {
      const server = await discover(p);
      url = new URL(server.authorization_endpoint!);
    } catch {
      return c.json({ error: say.unreachable }, 502);
    }
    const params = {
      client_id: p.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: trip.state,
      nonce: trip.nonce,
      code_challenge: await lib.calculatePKCECodeChallenge(trip.verifier),
      code_challenge_method: "S256",
    };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const id = randomToken(24);
    await db.batch([
      { sql: "DELETE FROM common_account_trips WHERE expires_at < ?", params: [iso()] },
      {
        sql: "INSERT INTO common_account_trips (id_hash, purpose, issuer, state, nonce, verifier, user_id, display_name, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params: [await sha256(id), purpose, p.issuer, trip.state, trip.nonce, trip.verifier, newUser ?? userId, displayName, iso(CHALLENGE_MINUTES * 60_000)],
      },
    ]);
    // Lax, not Strict: the person comes back from another site.
    setCookie(c, TRIP, id, { httpOnly: true, secure, path: once, sameSite: "Lax", maxAge: CHALLENGE_MINUTES * 60 });
    return c.json({ url: url.href });
  });

  routes.get(COMMON_CALLBACK, async (c) => {
    const outcome = await finish(c);
    return c.redirect(`${back}?common=${outcome}`, 303);
  });

  routes.post("/auth/common/leave", async (c) => {
    const userId = await signIn.currentUser(c);
    if (!userId) return c.json({ error: say.signedOut }, 401);
    const no = await signIn.held(c);
    if (no) return no;
    // Allowed with no provider set too. The passkey is checked in the write itself.
    const left = await db.run("DELETE FROM common_accounts WHERE user_id = ? AND EXISTS (SELECT 1 FROM credentials WHERE user_id = ?)", [userId, userId]);
    if (!left.changes && (await db.first("SELECT 1 AS x FROM common_accounts WHERE user_id = ?", [userId]))) return c.json({ error: say.ownKey }, 409);
    return c.body(null, 204);
  });

  return {
    routes,
    async withoutOwnKey() {
      return db.all<{ id: string; displayName: string }>(
        "SELECT u.id, u.display_name AS displayName FROM users u WHERE EXISTS (SELECT 1 FROM common_accounts a WHERE a.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM credentials k WHERE k.user_id = u.id) ORDER BY u.created_at, u.rowid",
      );
    },
  };
}
