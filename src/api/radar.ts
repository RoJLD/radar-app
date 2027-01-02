// Radar's whole HTTP app: who the caller is (one local user, or passkey accounts), the account's routes, the
// follows' sources, the ingest API and the user API, the same on Node and Workers.
import type { Opening } from "@hub/web-kit/opening";
import { Hono, type Context } from "hono";
import { HttpRefusal, InputError } from "../core/model.ts";
import { serviceRoutes, type Services, type Startup } from "./services.ts";
import type { Pack } from "../core/packs.ts";
import { TRADES } from "../core/trades.ts";
import type { BridgeStatus } from "../core/reward.ts";
import { SourceError, type Adapter, type LinkOffer } from "../core/sources.ts";
import type { Accounts } from "@hub/web-kit/accounts";
import { accountsOf, type PasskeyConfig, signInBy } from "../auth/sign-in.ts";
import type { Product } from "../core/products.ts";
import { ADAPTERS } from "../sources/index.ts";
import type { SqlDb } from "@hub/web-kit/store";
import { NO_MAILER, type Mailer } from "../core/delivery.ts";
import { createPush, type PushSend } from "@hub/web-kit/push";
import { REPORT_CSP, reportHtml, reportText, reportTitle } from "../core/report-html.ts";
import type { HubNotice } from "../core/hub-digest.ts";
import { ReportStore } from "../store/reports.ts";
import type { Report } from "../core/report.ts";
import { SuggestionStore } from "../store/suggestions.ts";
import { SourceStore } from "../store/sources.ts";
import { Store } from "../store/store.ts";
import { GithubError, githubConfigFrom, publicConfig, runExport, type GithubConfig } from "../export/github.ts";
import { createApp, type Auth } from "./app.ts";
import { ActionStore } from "../store/actions.ts";
import { actionRoutes } from "./actions.ts";
import { trialRoutes } from "./trials.ts";
import { ideaRoutes } from "./ideas.ts";
import { creationRoutes } from "./creations.ts";
import type { Creation } from "../core/creations.ts";
import { CreationStore } from "../store/creations.ts";
import { IdeaStore } from "../store/ideas.ts";
import { TrialStore } from "../store/trials.ts";
import type { BrainProject } from "../core/brain.ts";
import { linkRoutes } from "./links.ts";
import { recallRoutes } from "./recall.ts";
import type { Answer } from "../core/recall.ts";
import { recipeRoutes } from "./recipes.ts";
import { audioRoutes, type Voice } from "./audio.ts";
import { signalRoutes } from "./signals.ts";
import { DEFAULT_SIGNALS, type SignalSettings } from "../core/signals.ts";
import { DEFAULT_ALGORITHM } from "../core/ranking.ts";
import { SharingStore } from "../store/sharing.ts";
import { fluxRoutes } from "./flux.ts";
import { ingestApi } from "./ingest-api.ts";

/** Local: one user and no sign-in; with a `door`, that user can open Radar to their other devices, which sign in. */
export type AuthMode = { mode: "local"; userId: string; displayName?: string; door?: Opening } | ({ mode: "passkey" } & PasskeyConfig);

export interface RadarDeps {
  db: SqlDb;
  auth: AuthMode;
  store?: Store;
  accounts?: Accounts;
  sources?: SourceStore;
  reports?: ReportStore;
  suggestions?: SuggestionStore;
  actions?: ActionStore;
  trials?: TrialStore;
  ideas?: IdeaStore;
  creations?: CreationStore;
  adapters?: Record<string, Adapter>;
  /** The ingest API's token (RADAR_INGEST_TOKEN); without one, /ingest/* answers 404. */
  ingestToken?: string;
  /** What a source's search by name fetches with (the tests' fixtures; the platform's fetch otherwise). */
  fetch?: typeof fetch;
  /** The bridge with App Focus (the hub's bus, Node only): GET /api/reward reports it. */
  bridge?: () => BridgeStatus;
  /** The private export to the user's GitHub repo (RADAR_GITHUB_*, SPEC §8.1); none: not configured. */
  github?: GithubConfig;
  /** The reports by e-mail (src/mail/mail.ts, Node only). */
  mailer?: Mailer;
  /** Whether the host has an AI for the reports' summaries (src/node/ai.ts). */
  ai?: boolean;
  /** Has the host's AI answer a question from its sources (src/node/ai.ts); none: the search alone. */
  answer?: Answer;
  sharing?: SharingStore;
  /** What the host does by itself, with its switches (src/node/services.ts); none: it decides. */
  services?: Services | null;
  /** The start with the computer (Windows only). */
  startup?: Startup | null;
  /** A version that is out, and its « Mettre à jour et relancer » (@hub/web-kit/update/node): one local user only. */
  update?: Hono;
  /** The ready-made themes the host offers (data/packs.json on Node). */
  packs?: () => Pack[];
  /** What makes a subject rise (core/signals.ts); data/signals.json on Node. */
  signals?: () => SignalSettings;
  /** The voice that reads the month aloud (src/node/voice.ts); none: the page reads it itself. */
  voice?: Voice | null;
  /** What the hub's notification centre keeps for this user's digest (src/node/hub-digest.ts, Node only). */
  /** The products another app of the user follows. */
  products?: (userId: string) => Promise<Product[]>;
  hubDigest?: (userId: string) => HubNotice[];
  /** The address of the hub's journal for this user (sources/app-creations.ts); null: none. */
  journal?: (userId: string) => string | null;
  /** The projects and decisions of the user's brain on this machine (src/node/brain.ts); none elsewhere. */
  brain?: (userId: string) => BrainProject[];
  /** Where the readers outside the PC reach what is shared (RADAR_SHARE_ORIGIN); none: this server's own address. */
  shareOrigin?: string;
  /** Where the owner's devices reach this host, once it has its certificate (src/node/private-door.ts). */
  phone?: Phone;
  /** The notifications (Web Push): the server's public key and its sender; none: off. */
  push?: { publicKey: string | null; send: PushSend | null; offReason?: string };
}

export interface Phone {
  origin: string;
  /** The page that gives a device the root to install. */
  install: string;
  expiresAt: string;
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const v = await c.req.json();
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new InputError("body", "the body must be a JSON object");
}

export function createRadar({ db, auth, phone, signals = () => DEFAULT_SIGNALS, voice = null, store = new Store(db), accounts = accountsOf(db), sources = new SourceStore(db), reports = new ReportStore(db, undefined, undefined, signals), suggestions = new SuggestionStore(db, store, sources), adapters = ADAPTERS, ingestToken, fetch: fetchFn = (input, init) => globalThis.fetch(input, init), bridge, github = githubConfigFrom({}), mailer = NO_MAILER, ai = false, answer, sharing = new SharingStore(db, reports), services = null, startup = null, update, actions = new ActionStore(db), trials = new TrialStore(db), ideas = new IdeaStore(db), creations = new CreationStore(db), shareOrigin, packs = () => [], hubDigest = () => [], journal = () => null, products, brain = () => [], push = { publicKey: null, send: null } }: RadarDeps): Hono {
  const app = new Hono();
  let who: Auth;
  let forget: (c: Parameters<Auth>[0]) => void = () => {};
  /** Asks the passkey again before the account's end, when it was not checked these last minutes. */
  let unsure: (c: Context) => Promise<Response | null> = async () => null;

  // The ingest API authenticates by its bearer token, not by a cookie: no Origin needed.
  app.route("/", ingestApi(sources, ingestToken));

  if (auth.mode === "passkey") {
    const pk = signInBy(accounts, db, auth);
    // A write must come from the page's own origin (with the Lax session cookie, no other site can act for the user).
    app.use("*", async (c, next) => {
      if (c.req.path.startsWith("/ingest/")) return next();
      if (MUTATING.has(c.req.method) && c.req.header("origin") !== pk.origin) return c.json({ error: "foreign origin" }, 403);
      return next();
    });
    app.route("/", pk.routes);
    who = pk.currentUser;
    forget = pk.forget;
    unsure = pk.unsure;
  } else {
    const { door } = auth;
    who = door ? door.userOf : async () => auth.userId;
    app.get("/auth/me", async (c, next) => {
      if (door && (await door.store.read()).level !== "me") return next();
      return c.json({ mode: "local", user: { id: auth.userId, displayName: (await accounts.displayName(auth.userId)) ?? auth.displayName ?? "Local" }, passkeys: [] });
    });
    if (door) {
      // One person's Radar: a link for another of their devices, never for someone else (the host's e-mail, AI and themes are theirs).
      app.post("/api/opening/people", async (c, next) => {
        const b = (await c.req.raw.clone().json().catch(() => null)) as { id?: unknown } | null;
        return b?.id === auth.userId ? next() : c.json({ error: "Radar s'ouvre à tes appareils seulement." }, 403);
      });
      app.route("/", door.routes);
      // Opened, everything asks who one is, but the health check and what is read by its own address (fluxRoutes).
      app.use("/api/*", (c, next) => (/^\/api\/(health$|flux\/)/.test(c.req.path) ? next() : door.guard(c, next)));
    }
  }

  const signedIn = async (c: Context): Promise<string> => {
    const userId = await who(c);
    if (!userId) throw new HttpRefusal(401, "sign in first");
    return userId;
  };
  app.onError((err, c) => {
    if (err instanceof HttpRefusal) return c.json({ error: err.message }, err.status);
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  app.get("/api/phone", async (c) => {
    await signedIn(c);
    return c.json(phone ?? null);
  });
  app.route("/", serviceRoutes({ services, startup, signedIn, jsonBody }));
  // After the door's guard. It answers a change from this computer's own page only.
  if (update && auth.mode === "local") app.route("/", update);

  // The readers elsewhere, by their address alone.
  app.route("/", fluxRoutes({ store, sharing, actions, creations, ...(shareOrigin && { origin: shareOrigin }) }));

  // --- the account: everything of the user's, as JSON; and its erasure ---
  app.get("/api/account/export", async (c) => {
    const userId = await signedIn(c);
    c.header("Content-Disposition", 'attachment; filename="radar-export.json"');
    const follows = await store.listFollows(userId);
    // « photo » is the first one, « otherPhotos » the rest of an album
    const withPhotos = (list: Creation[]) =>
      Promise.all(
        list.map(async ({ photos, ...x }) => {
          const [photo = null, ...otherPhotos] = photos.length ? await creations.photos(userId, x.id) : [];
          return { ...x, photo, ...(otherPhotos.length && { otherPhotos }) };
        }),
      );
    return c.json({
      format: "radar-export/1",
      exportedAt: new Date().toISOString(),
      user: { id: userId, displayName: await accounts.displayName(userId) },
      follows: await Promise.all(follows.map(async (f) => ({ ...f, sources: (await sources.list(userId, f.id)).map(({ source, ref, settings }) => ({ source, ref, settings })) }))),
      items: await store.listItems(userId, undefined, { watchlist: true }),
      settings: await store.getSettings(userId),
      digests: await store.listDigests(userId),
      reports: await reports.list(userId),
      channels: await channels(userId),
      accesses: await sharing.accesses(userId),
      projects: await actions.projects(userId),
      actions: await actions.list(userId, { all: true }),
      trials: await trials.list(userId),
      ideas: await ideas.list(userId),
      // each photo with its JPEG, in base 64
      creations: await withPhotos(await creations.list(userId)),
      creationDrafts: await withPhotos(await creations.drafts(userId)),
      creationApps: await creations.allowedApps(userId),
      focusUnlocks: await store.listUnlocks(userId),
      passkeys: (await accounts.passkeysOf(userId)).map((p) => ({ deviceLabel: p.deviceLabel, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })),
    });
  });

  // --- the private export to the user's GitHub repo (SPEC §8.1): the host's token, the host's owner only ---
  const githubState = (userId: string) => {
    const missing = [...github.missing];
    // in passkey mode the host's token serves one account, named by RADAR_GITHUB_ACCOUNT
    if (auth.mode === "passkey" && !github.account) missing.push("RADAR_GITHUB_ACCOUNT");
    const allowed = auth.mode === "local" || !github.account || github.account === userId;
    return { ...publicConfig(github), missing, allowed, account: userId };
  };

  app.get("/api/export/github", async (c) => c.json(githubState(await signedIn(c))));

  app.post("/api/export/github", async (c) => {
    const userId = await signedIn(c);
    const state = githubState(userId);
    if (!state.allowed) return c.json({ error: "this host's GitHub export belongs to another account" }, 403);
    if (state.missing.length) return c.json({ error: `the GitHub export is not configured: missing ${state.missing.join(", ")}`, missing: state.missing }, 409);
    try {
      return c.json(await runExport({ config: github, store, sources, userId, fetch: fetchFn }));
    } catch (e) {
      if (e instanceof GithubError) return c.json({ error: e.message }, 502);
      throw e;
    }
  });

  app.delete("/api/account", async (c) => {
    const userId = await signedIn(c);
    if (auth.mode === "local") return c.json({ error: "the local user cannot be deleted; delete data\\radar.db instead" }, 400);
    const no = await unsure(c);
    if (no) return no;
    await store.deleteUser(userId);
    forget(c);
    return c.body(null, 204);
  });

  // --- where each follow is watched (SPEC §5.1) ---
  app.get("/api/source-kinds", async (c) => {
    await signedIn(c);
    return c.json(Object.values(adapters).map((a) => ({ id: a.id, label: a.label, families: a.families, hint: a.hint, fields: a.fields ?? [], search: Boolean(a.search), links: Boolean(a.links) })));
  });

  app.get("/api/sources/:source/search", async (c) => {
    await signedIn(c);
    const adapter = adapters[c.req.param("source")];
    if (!adapter?.search) return c.json({ error: "this source has no search" }, 404);
    const q = (c.req.query("q") ?? "").trim();
    if (q.length < 2 || q.length > 100) throw new InputError("q", "q must be 2 to 100 characters");
    try {
      return c.json(await adapter.search(q, { fetch: fetchFn }));
    } catch (e) {
      if (e instanceof InputError) throw e;
      return c.json({ error: e instanceof SourceError ? e.message : "the source did not answer" }, 502);
    }
  });

  app.get("/api/follows/:id/sources", async (c) => {
    const userId = await signedIn(c);
    if (!(await store.getFollow(userId, c.req.param("id")))) return c.json({ error: "no such follow" }, 404);
    return c.json(await sources.list(userId, c.req.param("id")));
  });

  // Where the follow's sources say it can be watched or read (AniList's streaming pages): offered as its link, on the
  // user's click; Radar never reads those pages.
  app.get("/api/follows/:id/links", async (c) => {
    const userId = await signedIn(c);
    if (!(await store.getFollow(userId, c.req.param("id")))) return c.json({ error: "no such follow" }, 404);
    const offers: (LinkOffer & { source: string })[] = [];
    const seen = new Set<string>();
    let failure: string | null = null;
    for (const s of await sources.list(userId, c.req.param("id"))) {
      const adapter = adapters[s.source];
      if (!adapter?.links) continue;
      try {
        for (const o of await adapter.links(s.ref, { fetch: fetchFn })) {
          if (!seen.has(o.url)) offers.push({ ...o, source: s.source });
          seen.add(o.url);
        }
      } catch (e) {
        failure = e instanceof SourceError ? e.message : "the source did not answer";
      }
    }
    return failure && !offers.length ? c.json({ error: failure }, 502) : c.json(offers);
  });

  app.post("/api/follows/:id/sources", async (c) => {
    const userId = await signedIn(c);
    const b = await jsonBody(c);
    const adapter = typeof b.source === "string" ? adapters[b.source] : undefined;
    if (!adapter) throw new InputError("source", `source must be one of ${Object.keys(adapters).join(", ")}`);
    if (typeof b.ref !== "string" || !b.ref.trim()) throw new InputError("ref", "ref is required");
    const settings = b.settings && typeof b.settings === "object" && !Array.isArray(b.settings) ? (b.settings as Record<string, unknown>) : {};
    const n = adapter.normalise(b.ref, settings);
    const added = await sources.add(userId, c.req.param("id"), { source: adapter.id, ...n });
    return added ? c.json(added, 201) : c.json({ error: "no such follow" }, 404);
  });

  // --- the ready-made themes (core/packs.ts): a follow, its sort by relevance and its sources in one go ---
  const packFollow = async (userId: string, name: string) => (await store.listFollows(userId)).find((f) => f.category === "theme" && f.name === name);

  // The host's own themes, and the recipes by trade every host offers (core/trades.ts).
  const offered = () => [...packs(), ...TRADES];

  app.get("/api/packs", async (c) => {
    const userId = await signedIn(c);
    return c.json(await Promise.all(offered().map(async (p) => ({ id: p.id, trade: TRADES.includes(p), name: p.name, description: p.description, sources: p.feeds.length, followId: (await packFollow(userId, p.name))?.id ?? null }))));
  });

  // Added again, it completes the follow: its missing sources, and its keywords when it has none.
  app.post("/api/packs/:id", async (c) => {
    const userId = await signedIn(c);
    const pack = offered().find((p) => p.id === c.req.param("id"));
    const adapter = adapters.rss;
    if (!pack || !adapter) return c.json({ error: "no such pack" }, 404);
    const existing = await packFollow(userId, pack.name);
    const follow = !existing
      ? await store.createFollow(userId, { name: pack.name, category: "theme", kind: null, progress: null, relevance: pack.relevance, report: pack.report })
      : existing.relevance
        ? existing
        : (await store.updateFollow(userId, existing.id, { relevance: pack.relevance }))!;
    const have = new Set((await sources.list(userId, follow.id)).map((s) => s.ref));
    let added = 0;
    for (const feed of pack.feeds) {
      const n = adapter.normalise(feed, {});
      if (have.has(n.ref)) continue;
      await sources.add(userId, follow.id, { source: adapter.id, ...n });
      added++;
    }
    return c.json({ follow, added }, existing ? 200 : 201);
  });

  // --- the guided recipes and the dates not to miss (api/recipes.ts) ---
  app.route("/", recipeRoutes({ signedIn, store, sources, adapters, ...(products && { products }) }));

  // --- asking one's own watch (api/recall.ts) ---
  app.route("/", recallRoutes({ signedIn, store, ...(answer && { answer }) }));

  // --- the subjects on the rise (api/signals.ts) ---
  app.route("/", signalRoutes({ signedIn, store, settings: signals }));

  // --- the month told aloud (api/audio.ts) ---
  app.route("/", audioRoutes({ signedIn, reports, voice }));

  // --- the links the user sends themselves (api/links.ts) ---
  app.route("/", linkRoutes({ signedIn, store, adapters, fetch: fetchFn }));

  // --- what the user prepares from an item, for their projects (api/actions.ts) ---
  app.route("/", actionRoutes({ signedIn, store, actions, brain }));

  // --- what the user tries from their reports, and their balance (api/trials.ts) ---
  app.route("/", trialRoutes({ signedIn, reports, trials }));

  // --- what the user's projects could take from what they follow (api/ideas.ts) ---
  app.route("/", ideaRoutes({ signedIn, ideas }));
  app.route("/", creationRoutes({ signedIn, jsonBody, creations, journal, fetch: fetchFn }));

  // --- what Radar proposes to follow (core/suggest.ts) ---
  /** The hub's other apps' notices, shown at the end of the digest: [{title, body, app, at}]. */
  app.get("/api/hub-digest", async (c) => c.json(hubDigest(await signedIn(c))));

  app.get("/api/suggestions", async (c) => c.json(await suggestions.list(await signedIn(c))));

  app.post("/api/suggestions/:id", async (c) => {
    const userId = await signedIn(c);
    const { action } = await jsonBody(c);
    if (action !== "follow" && action !== "watchlist" && action !== "dismiss" && action !== "restore") throw new InputError("action", "action must be follow, watchlist, dismiss or restore");
    return (await suggestions.answer(userId, c.req.param("id"), action)) ? c.body(null, 204) : c.json({ error: "no such suggestion waiting" }, 404);
  });

  // --- the reports (core/report.ts) ---
  app.get("/api/reports", async (c) => c.json((await reports.list(await signedIn(c))).map(withText)));

  // The period under way, as it stands; the final report comes by itself (src/node/routine.ts).
  app.post("/api/follows/:id/report", async (c) => {
    const report = await reports.buildNow(await signedIn(c), c.req.param("id"));
    return report ? c.json(withText(report), 201) : c.json({ error: "no such follow, or it wants no report" }, 404);
  });

  // --- what others may read (core/publication.ts): the channels, and the addresses that open a feed ---
  const channels = async (userId: string) =>
    (await sharing.channels(userId)).map((ch) => ({ ...ch, publications: ch.publications.map((p) => ({ id: p.id, visibility: p.visibility, reportId: p.report.id })) }));

  app.get("/api/channels", async (c) => c.json(await channels(await signedIn(c))));

  // The same, brought up to date first: a read never writes.
  app.post("/api/channels", async (c) => {
    const userId = await signedIn(c);
    await sharing.refresh(userId);
    return c.json(await channels(userId));
  });

  // Shared with those who hold the channel's link, or private again. Always the user's own act.
  app.patch("/api/publications/:id", async (c) => {
    const userId = await signedIn(c);
    const { visibility } = await jsonBody(c);
    if (visibility !== "private" && visibility !== "link") throw new InputError("visibility", "visibility must be private or link");
    return (await sharing.setVisibility(userId, c.req.param("id"), visibility)) ? c.json({ id: c.req.param("id"), visibility }) : c.json({ error: "no such publication" }, 404);
  });

  app.get("/api/accesses", async (c) => c.json({ origin: shareOrigin ?? null, accesses: await sharing.accesses(await signedIn(c)) }));

  // {name, recipe}, {name, channelId}, {name, projectId} or {name, creations: true}: the token comes in this answer only.
  app.post("/api/accesses", async (c) => {
    const userId = await signedIn(c);
    const b = await jsonBody(c);
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 60) throw new InputError("name", "name must be 1 to 60 characters");
    if (typeof b.channelId === "string") {
      const opened = await sharing.open(userId, name, { channelId: b.channelId });
      return opened ? c.json(opened, 201) : c.json({ error: "no such channel" }, 404);
    }
    if (typeof b.projectId === "string") {
      const opened = await sharing.open(userId, name, { projectId: b.projectId });
      return opened ? c.json(opened, 201) : c.json({ error: "no such project" }, 404);
    }
    if (b.creations === true) return c.json(await sharing.open(userId, name, { creations: true }), 201);
    const { profiles } = (await store.getSettings(userId)).algorithm ?? DEFAULT_ALGORITHM;
    if (!profiles.some((p) => p.name === b.recipe)) throw new InputError("recipe", "recipe must name a saved recipe");
    return c.json(await sharing.open(userId, name, { recipe: b.recipe as string }), 201);
  });

  app.delete("/api/accesses/:id", async (c) => {
    const userId = await signedIn(c);
    return (await sharing.cut(userId, c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such address" }, 404);
  });

  app.get("/api/ai", async (c) => (await signedIn(c), c.json({ available: ai })));

  // The e-mails go to the address the host names: the page sees it and may ask for a trial, never change it.
  const mailState = (userId: string) => {
    const missing = [...mailer.missing];
    if (auth.mode === "passkey" && !mailer.account) missing.push("RADAR_MAIL_ACCOUNT");
    const allowed = mayMail(auth.mode, mailer, userId) || missing.length > 0;
    return { to: allowed ? mailer.to : null, missing, allowed };
  };

  app.get("/api/mail", async (c) => c.json(mailState(await signedIn(c))));

  app.post("/api/mail/test", async (c) => {
    const state = mailState(await signedIn(c));
    if (!state.allowed) return c.json({ error: "this host's e-mails belong to another account" }, 403);
    if (state.missing.length || !mailer.send) return c.json({ error: `the e-mail is not configured: missing ${state.missing.join(", ")}` }, 409);
    try {
      const text = "Les rapports de Radar arriveront à cette adresse.";
      await mailer.send({ subject: "Radar : essai d’e-mail", text, html: `<p>${text}</p>` });
      return c.json({ to: state.to });
    } catch (e) {
      return c.json({ error: `the mailbox refused: ${(e as Error).message}` }, 502);
    }
  });

  // The notifications: the kit's routes, whose user is this request's.
  const pushUsers = new WeakMap<Request, string>();
  app.use("/api/push/*", async (c, next) => {
    const userId = await who(c);
    if (userId) pushUsers.set(c.req.raw, userId);
    return next();
  });
  app.route("/", createPush({ db, ...push, userOf: (r) => pushUsers.get(r) ?? null, testMessage: { title: "Radar", body: "Les notifications arrivent sur cet appareil.", url: "/", tag: "push-test" } }).routes);

  // The report as a page: shown and printed by the app, or downloaded (?download).
  app.get("/api/reports/:id/page", async (c) => {
    const report = await reports.get(await signedIn(c), c.req.param("id"));
    if (!report) return c.json({ error: "no such report" }, 404);
    c.header("Content-Security-Policy", REPORT_CSP);
    if (c.req.query("download") !== undefined) c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(reportTitle(report).replace(/[\\/:*?"<>|]+/g, "-"))}.html`);
    return c.html(reportHtml(report));
  });

  app.delete("/api/sources/:id", async (c) => {
    const userId = await signedIn(c);
    return (await sources.remove(userId, c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such source" }, 404);
  });

  app.route("/", createApp({ store, auth: who, ...(bridge && { bridge }) }));
  return app;
}

const withText = (r: Report) => ({ ...r, text: reportText(r) });

/** Whether the host's address may receive a user's reports: the local user's, or the account it names. */
export const mayMail = (mode: AuthMode["mode"], mailer: Pick<Mailer, "account">, userId: string): boolean => (mode === "local" ? true : mailer.account === userId);
