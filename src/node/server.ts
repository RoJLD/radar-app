// Radar on Node: the PWA (web/) and the API over a local SQLite store, on the hub kit's server
// (@hub/web-kit/server/node, ADR-017): 127.0.0.1 only, the Host check, the page's guards, /auth/* rate limited.
//
// Who the caller is (RADAR_AUTH):
//   local    (default) one local user, no sign-in: the PC's own app (the hub's launch)
//   passkey  accounts by passkey; WebAuthn needs a domain, so open it at http://localhost:<port>/ (RADAR_ORIGIN to
//            name another origin, e.g. behind an HTTPS proxy)
//
//   pnpm dev                              # http://127.0.0.1:8790/
//   pnpm dev -- --port 8791               # how the hub's launcher passes the machine's port
//   RADAR_AUTH=passkey pnpm dev           # http://localhost:8790/, sign up with a passkey
//   RADAR_PORT=8791 RADAR_DB=data/other.db pnpm dev
//   RADAR_SEED=fixtures/face-seed.json    # local mode: the local user seeded at start from that invented sample when
//                                         # they follow nothing yet (the artifact face's sandbox record, ADR-059)
//
// While it runs, the server reads the sources due and builds the reports (routine.ts); RADAR_ROUTINE=off leaves both to
// `pnpm ingest` and to another host.
//
// RADAR_YOUTUBE_KEY (the owner's YouTube Data API key, set in the environment by him) offers the YouTube source.
// RADAR_GITHUB_REPO, RADAR_GITHUB_BRANCH and RADAR_GITHUB_TOKEN (his token, set by him) turn on the private export to
// his GitHub repo (SPEC §8.1); RADAR_GITHUB_ACCOUNT names the account it serves in passkey mode.
//
// RADAR_SMTP_* and RADAR_MAIL_TO (src/mail/mail.ts) send the reports by e-mail. The notifications need nothing: their keys
// are made at the first start, beside the store.
//
// On Windows, a voice of the system reads the month aloud (voice.ts); RADAR_VOICE=off for none.
//
// RADAR_INBOX_* (src/mail/inbox.ts) name the mailbox where the alerts of leboncoin, Dealabs and idealo arrive. HUB_DATA, the
// hub's common folder, shares the followed products with Erreurs de prix (products.ts).
//
// RADAR_AI (src/node/ai.ts), off by default, offers the reports' summaries by an AI.
//
// The hub's bus: off without HUB_BUS_URL. On it, the reward mode's bridge with App Focus (SPEC §5.5) and the releases
// to come published for Envies' agenda, hub/radar/etat/agenda (SPEC §5.6): the local user's, or in passkey mode the
// account RADAR_AGENDA_ACCOUNT names (a user id).
// On it too, each report ready whose follow asks for a notification (hub/radar/rapport_pret) and what the e-mail
// alerts brought (hub/radar/trouvaille), for the hub's notification
// centre. What that centre keeps for the digest is shown in Radar's (RADAR_HUB_DIGEST, hub-digest.ts).
//   $env:HUB_BUS_URL = 'mqtt://127.0.0.1:1883'; $env:HUB_BUS_PASSWORD_RADAR = …   # as the identity « radar »
import { privateData } from "@hub/web-kit/alone/private";
import { DEFAULT_CSP, originFrom } from "@hub/web-kit/server";
import { buildServer as kitServer, hostAllowed, portFrom as kitPortFrom, startServer } from "@hub/web-kit/server/node";
import type { SqlDb } from "@hub/web-kit/store";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import type { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRadar, mayMail, type AuthMode, type Phone } from "../api/radar.ts";
import { githubConfigFrom, type GithubConfig } from "../export/github.ts";
import { runIngest } from "../core/ingest.ts";
import { startRoutine, type Routine } from "./routine.ts";
import { createPush } from "@hub/web-kit/push";
import { createUpdate } from "@hub/web-kit/update/node";
import type { Mailer } from "../core/delivery.ts";
import { parsePacks, type Pack } from "../core/packs.ts";
import { inboxFrom } from "../mail/inbox.ts";
import { mailerFrom } from "../mail/mail.ts";
import { buildAndDeliver } from "./deliver.ts";
import { pushSetup, type PushSetup } from "./push-keys.ts";
import type { Answer } from "../core/recall.ts";
import { aiRunnerFrom, answerer, ideaAsker, summariser, trialWriter } from "./ai.ts";
import { findsPublisher, findsTeller } from "./finds.ts";
import { sharedProducts } from "./products.ts";
import type { Product } from "../core/products.ts";
import { askTrials } from "./trials.ts";
import { proposeIdeas } from "./ideas.ts";
import { IdeaStore } from "../store/ideas.ts";
import { TrialStore } from "../store/trials.ts";
import { SuggestionStore } from "../store/suggestions.ts";
import { ActionStore } from "../store/actions.ts";
import { CreationStore } from "../store/creations.ts";
import { ReportStore } from "../store/reports.ts";
import { AgendaPublisher, agendaAccount } from "../bus/agenda.ts";
import { connectFocusBridge } from "../bus/focus.ts";
import { connectHubBus } from "../bus/hub.ts";
import { reportTeller } from "../bus/reports.ts";
import type { HubNotice } from "../core/hub-digest.ts";
import { brainFrom } from "./brain.ts";
import type { BrainProject } from "../core/brain.ts";
import { hubDigestFrom, hubDigestPath } from "./hub-digest.ts";
import { agendaItems, MAX_AGENDA_ITEMS } from "../core/agenda.ts";
import type { BridgeStatus } from "../core/reward.ts";
import type { Adapter } from "../core/sources.ts";
import { adaptersFor, journalUrl } from "../sources/index.ts";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { SourceStore } from "../store/sources.ts";
import { Store } from "../store/store.ts";
import { seedFile } from "./seed.ts";
import { shareDoor } from "../api/flux.ts";
import { doorOf } from "../auth/door.ts";
import { accountsOf, type Tell } from "../auth/sign-in.ts";
import { type Accounts, tidyHourly } from "@hub/web-kit/accounts";
import { readPlace, startPrivateDoor } from "./private-door.ts";
import { voiceFrom } from "./voice.ts";
import type { Voice } from "../api/audio.ts";
import { signalsIn } from "./signals.ts";
import type { SignalSettings } from "../core/signals.ts";
import { SharingStore } from "../store/sharing.ts";
import type { Service, Services, Startup } from "../api/services.ts";
import { servicesIn, startupOf } from "./services.ts";
import { startCopies } from "./copies.ts";

export const LOCAL_USER = "local";
const REPO = join(import.meta.dirname, "..", "..");
export const WEB_ROOT = join(REPO, "web");
export const DEVKIT_ROOT = join(REPO, "devkit");
/** The kit's client modules (the account's panel, the notifications). */
export const KIT_ROOT = join(REPO, "vendor", "hub-web-kit", "src", "client");

/** The reader of an iPhone's photos (LGPL-3.0), served as its package gives it: web/heic-worker.js asks for it. */
export const HEIF_ROOT = join(REPO, "node_modules", "libheif-js", "libheif");

/** The page's policy: the kit's (its own origin only; inline styles for the radar's SVG and the devkit's panel). */
export const CSP = DEFAULT_CSP;

export function localHostAllowed(host: string | undefined, port: number): boolean {
  return hostAllowed(host, port);
}

/** The auth mode from the environment: local by default; passkey with its origin. */
export function authFrom(env: Record<string, string | undefined>, port: number): AuthMode {
  const mode = env.RADAR_AUTH ?? "local";
  if (mode === "local") return { mode: "local", userId: LOCAL_USER, displayName: "Local user" };
  if (mode === "passkey") {
    const signup = env.RADAR_SIGNUP ?? "invited";
    if (signup !== "invited" && signup !== "open") throw new Error(`radar: RADAR_SIGNUP must be invited or open, not ${signup}`);
    return { mode: "passkey", origin: env.RADAR_ORIGIN ?? `http://localhost:${port}`, signup, ...(env.RADAR_INVITE && { invite: env.RADAR_INVITE }) };
  }
  throw new Error(`radar: RADAR_AUTH must be local or passkey, not ${mode}`);
}

/**
 * Radar's server: its routes on the kit's (the loopback Host check, the page's guards, the service worker uncached,
 * /devkit, /kit, /heif, the page, and the page again for an unknown path: its router's).
 */
<<<<<<< HEAD
export function buildServer({ db, auth, phone, port, ingestToken, adapters, bridge, github, mailer, push, ai, answer, shareOrigin, packs, signals, voice, hubDigest, products, brain, services, startup, update, accounts = accountsOf(db), webRoot = WEB_ROOT, devkitRoot = DEVKIT_ROOT }: { db: SqlDb; auth: AuthMode; /** passkey mode's, with the way to tell their person (main) */ accounts?: Accounts; phone?: Phone; port: number; ingestToken?: string; adapters?: Record<string, Adapter>; bridge?: () => BridgeStatus; github?: GithubConfig; mailer?: Mailer; push?: PushSetup; ai?: boolean; answer?: Answer; shareOrigin?: string; packs?: () => Pack[]; signals?: () => SignalSettings; voice?: Voice | null; hubDigest?: (userId: string) => HubNotice[]; products?: (userId: string) => Promise<Product[]>; brain?: (userId: string) => BrainProject[]; services?: Services | null; startup?: Startup | null; update?: Hono; webRoot?: string; devkitRoot?: string }): Hono {
  return kitServer({
    routes: createRadar({ db, auth, accounts, ...(phone && { phone }), ingestToken, adapters, ...(bridge && { bridge }), ...(github && { github }), ...(mailer && { mailer }), ...(push && { push }), ...(ai && { ai }), ...(answer && { answer }), ...(shareOrigin && { shareOrigin }), ...(packs && { packs }), ...(signals && { signals }), ...(voice && { voice }), ...(hubDigest && { hubDigest }), ...(products && { products }), ...(brain && { brain }), services, startup, ...(update && { update }) }),
=======
export function buildServer({ db, auth, phone, port, ingestToken, adapters, bridge, github, mailer, push, ai, answer, shareOrigin, packs, signals, voice, hubDigest, journal, products, brain, services, startup, update, webRoot = WEB_ROOT, devkitRoot = DEVKIT_ROOT }: { db: SqlDb; auth: AuthMode; phone?: Phone; port: number; ingestToken?: string; adapters?: Record<string, Adapter>; bridge?: () => BridgeStatus; github?: GithubConfig; mailer?: Mailer; push?: PushSetup; ai?: boolean; answer?: Answer; shareOrigin?: string; packs?: () => Pack[]; signals?: () => SignalSettings; voice?: Voice | null; hubDigest?: (userId: string) => HubNotice[]; journal?: (userId: string) => string | null; products?: (userId: string) => Promise<Product[]>; brain?: (userId: string) => BrainProject[]; services?: Services | null; startup?: Startup | null; update?: Hono; webRoot?: string; devkitRoot?: string }): Hono {
  return kitServer({
    routes: createRadar({ db, auth, ...(phone && { phone }), ingestToken, adapters, ...(bridge && { bridge }), ...(github && { github }), ...(mailer && { mailer }), ...(push && { push }), ...(ai && { ai }), ...(answer && { answer }), ...(shareOrigin && { shareOrigin }), ...(packs && { packs }), ...(signals && { signals }), ...(voice && { voice }), ...(hubDigest && { hubDigest }), ...(journal && { journal }), ...(products && { products }), ...(brain && { brain }), services, startup, ...(update && { update }) }),
>>>>>>> origin/main
    port,
    webRoot,
    mounts: [{ prefix: "/devkit", dir: devkitRoot }, { prefix: "/kit", dir: KIT_ROOT }, { prefix: "/heif", dir: HEIF_ROOT }],
    ...(auth.mode === "local" && auth.door && { admit: auth.door.admit }),
    // a client stopped for a while is noted among the refusals, which the alarm counts
    authLimit: { onBlocked: () => (auth.mode === "local" ? auth.door?.accounts : accounts)?.note("refused-too-many") },
    csp: CSP,
    spaFallback: true,
  });
}

/**
 * The server's fetch, with `changed` called after each write the API took (a non-GET under /api/ or /ingest/ that
 * succeeded): a follow, a source, a status, a report may change the releases to come (SPEC §5.6).
 */
export function watchWrites(fetch: (req: Request) => Response | Promise<Response>, changed: () => void): (req: Request) => Promise<Response> {
  return async (req) => {
    const res = await fetch(req);
    if (req.method !== "GET" && req.method !== "HEAD" && res.ok && /^\/(api|ingest)\//.test(new URL(req.url).pathname)) changed();
    return res;
  };
}

/** The port: `--port N` on the command line, else RADAR_PORT, else 8790 (the kit's reading). */
export function portFrom(argv: string[], env: Record<string, string | undefined>): number {
  return kitPortFrom(argv, env, { envVar: "RADAR_PORT", fallback: 8790, name: "radar" });
}

/** The user's ready-made themes: packs.json beside the database, read at each ask, so a new file needs no restart. */
export function packsIn(dir: string): Pack[] {
  const path = join(dir, "packs.json");
  if (!existsSync(path)) return [];
  try {
    return parsePacks(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    console.log(`radar: ${path} is not used: ${(e as Error).message}`);
    return [];
  }
}

/**
 * The door for the readers outside this PC: RADAR_SHARE_PORT, a port that answers what is shared and nothing else, and
 * RADAR_SHARE_ORIGIN, the https address a tunnel gives it. Both or neither.
 */
export function shareFrom(env: Record<string, string | undefined>, port: number): { port: number; origin: string } | null {
  const [rawPort, origin] = [env.RADAR_SHARE_PORT?.trim(), env.RADAR_SHARE_ORIGIN?.trim()];
  if (!rawPort && !origin) return null;
  if (!rawPort || !origin) throw new Error("radar: RADAR_SHARE_PORT and RADAR_SHARE_ORIGIN go together");
  const sharePort = Number(rawPort);
  if (!Number.isInteger(sharePort) || sharePort < 1 || sharePort > 65535 || sharePort === port) throw new Error(`radar: RADAR_SHARE_PORT must be a port other than ${port}, not ${rawPort}`);
  if (!origin.startsWith("https://")) throw new Error("radar: RADAR_SHARE_ORIGIN must be an https origin");
  return { port: sharePort, origin: originFrom(origin, "RADAR_SHARE_ORIGIN") };
}

/** The port of 127.0.0.1 the private network's tool carries the devices to: RADAR_HTTPS_PORT, else 8793. */
export function privatePortFrom(env: Record<string, string | undefined>, port: number): number {
  const listen = Number(env.RADAR_HTTPS_PORT?.trim() || 8793);
  if (!Number.isInteger(listen) || listen < 1 || listen > 65535 || listen === port) throw new Error(`radar: RADAR_HTTPS_PORT must be a port other than ${port}`);
  return listen;
}

export async function main(): Promise<void> {
  const port = portFrom(process.argv.slice(2), process.env);
  const mode = authFrom(process.env, port);
  const share = shareFrom(process.env, port);
  const dbPath = resolve(process.env.RADAR_DB ?? "data/radar.db");
  privateData(REPO); // data/ is its owner's alone on a machine other people use too
  mkdirSync(dirname(dbPath), { recursive: true });
  startCopies({ root: REPO, dbPath, log: console.log });

  const sqlite = openSqlite(dbPath);
  const applied = migrate(sqlite, MIGRATIONS_DIR);
  const db = sqliteDb(sqlite);
  const push = pushSetup(dirname(dbPath));
  // A new device and unusual refusals are told by the app's notifications, where the person turned them on.
  const notify = push.send ? createPush({ db, ...push }).notify : null;
  const tell: Tell | undefined = notify ? (userId, m) => notify(userId, m) : undefined;
  const auth: AuthMode = mode.mode === "local" ? { ...mode, door: doorOf(db, { port, userId: mode.userId, tell }) } : mode;
  const accounts = accountsOf(db, undefined, tell);
  if (auth.mode === "passkey") tidyHourly(accounts, console.log); // in local mode, the door does it
  const store = new Store(db);
  if (auth.mode === "local") await store.ensureUser(auth.userId, auth.displayName ?? "Local user");
  // RADAR_SEED: an invented sample for the local user, when they follow nothing yet
  const seedPath = process.env.RADAR_SEED;
  const seeded = auth.mode === "local" && seedPath ? await seedFile(store, auth.userId, seedPath) : null;
  // the hub's bus, one connection: a completed App Focus session unlocks the reward mode of the users who turned the
  // bridge on; the releases to come go to Envies' agenda
  const bus = await connectHubBus({ env: process.env, log: console.log });
  const account = agendaAccount(auth, process.env);
  const sources = new SourceStore(db);
  const agenda = new AgendaPublisher({
    bus,
    read: "userId" in account ? async () => agendaItems(await sources.upcoming(account.userId, new Date().toISOString(), MAX_AGENDA_ITEMS)) : null,
    ...("why" in account && { why: account.why }),
    log: console.log,
  }).start();
  const focus = await connectFocusBridge({
    bus,
    log: console.log,
    onSession: async (s) => {
      const users = await store.unlockFromFocus(s);
      console.log(`radar: App Focus session ${s.sessionId} ${s.outcome} (${s.minutes} min): ${users.length} unlocked`);
    },
  });

  // One owner's list: shared in local mode alone, where the only user is that owner.
  const products = auth.mode === "local" ? sharedProducts({ env: process.env, own: () => sources.products(auth.userId), log: console.log }) : null;
  const inbox = inboxFrom(process.env);
  const adapters = adaptersFor(process.env, inbox, products?.others);
  const github = githubConfigFrom(process.env);
  const mailer = mailerFrom(process.env);
  const ai = aiRunnerFrom(process.env);
  const hubNotices = hubDigestFrom(hubDigestPath(process.env));
  const brain = brainFrom(process.env.RADAR_BRAIN);
  const httpsDir = join(dirname(dbPath), "https");
  const place = auth.mode === "local" ? readPlace(httpsDir) : null;
  const phone = place && { origin: `https://${place.name}:${place.port}`, install: `http://${place.name}:${place.port}/`, expiresAt: place.expiresAt };
  const signals = () => signalsIn(dirname(dbPath));
  // What the routine does, one switch each; a reading asked by hand goes once, whatever its switch.
  let asked = false;
  const offered: Service[] = ["sources", "reports", ...(ai.runner ? (["ai"] as const) : [])];
  const services = servicesIn(dirname(dbPath), offered, () => {
    asked = true;
    routine?.poke();
  });
  const update = createUpdate({ root: REPO, port });
<<<<<<< HEAD
  const app = buildServer({ db, auth, accounts, ...(phone && { phone }), port, ingestToken: process.env.RADAR_INGEST_TOKEN || undefined, adapters, bridge: focus.status, github, mailer, push, ai: Boolean(ai.runner), ...(ai.runner && { answer: answerer(db, ai.runner) }), ...(share && { shareOrigin: share.origin }), packs: () => packsIn(dirname(dbPath)), signals, voice: voiceFrom(process.env, join(dirname(dbPath), "audio")), hubDigest: (userId) => ("userId" in account && userId === account.userId ? hubNotices() : []), ...(products && { products: products.others }), brain: (userId) => (brain && "userId" in account && userId === account.userId ? brain() : []), ...(auth.mode === "local" && process.env.RADAR_ROUTINE !== "off" && { services }), ...(auth.mode === "local" && { startup: startupOf({ root: REPO, port }) }), update: update.routes });
=======
  const app = buildServer({ db, auth, ...(phone && { phone }), port, ingestToken: process.env.RADAR_INGEST_TOKEN || undefined, adapters, bridge: focus.status, github, mailer, push, ai: Boolean(ai.runner), ...(ai.runner && { answer: answerer(db, ai.runner) }), ...(share && { shareOrigin: share.origin }), packs: () => packsIn(dirname(dbPath)), signals, voice: voiceFrom(process.env, join(dirname(dbPath), "audio")), hubDigest: (userId) => ("userId" in account && userId === account.userId ? hubNotices() : []), journal: (userId) => ("userId" in account && userId === account.userId ? journalUrl(process.env) : null), ...(products && { products: products.others }), brain: (userId) => (brain && "userId" in account && userId === account.userId ? brain() : []), ...(auth.mode === "local" && process.env.RADAR_ROUTINE !== "off" && { services }), ...(auth.mode === "local" && { startup: startupOf({ root: REPO, port }) }), update: update.routes });
>>>>>>> origin/main
  const reports = new ReportStore(db, undefined, undefined, signals);
  if (share) startServer({ fetch: shareDoor({ store, sharing: new SharingStore(db, reports), actions: new ActionStore(db), creations: new CreationStore(db), origin: share.origin }).fetch, port: share.port }, () => console.log(`radar: what is shared, alone on port ${share.port}, for ${share.origin}`));
  if (place) {
    const listen = privatePortFrom(process.env, port);
    startPrivateDoor({ dir: httpsDir, place, port, listen }, () => console.log(`radar: https for ${place.name} on 127.0.0.1:${listen}, certificate until ${place.expiresAt.slice(0, 10)}`));
  }
  const tellFinds = findsTeller({ db, notify: push.send && createPush({ db, ...push }).notify, log: console.log });
  const publishFinds = findsPublisher({ db, bus, account, log: console.log });
  const suggestions = new SuggestionStore(db, store, sources);
  const routine: Routine | null =
    process.env.RADAR_ROUTINE === "off"
      ? null
      : startRoutine({
          log: console.log,
          turn: async () => {
            if (services.on("sources") || asked) {
              asked = false;
              const r = await runIngest({ sink: sources.sink(), adapters });
              if (r.added) agenda.poke();
              await tellFinds();
              await publishFinds();
              for (const f of r.failed) console.log(`radar: source ${f.sourceId} failed: ${f.error}`);
              const proposed = await suggestions.lookDue(fetch, console.log);
              if (proposed) console.log(`radar: ${proposed} thing(s) to follow proposed`);
              if (r.checked) console.log(`radar: ${r.checked} source(s) read, ${r.added} new item(s)`);
            }
            if (!services.on("reports")) return;
            const writer = services.on("ai") ? ai.runner : null;
            const built = await buildAndDeliver({ reports, mailer, mayMail: (userId) => mayMail(auth.mode, mailer, userId), notify: push.send && createPush({ db, ...push }).notify, tell: reportTeller(bus, account), ...(writer && { summarise: summariser(db, writer), suggestTrial: trialWriter(db, writer) }), log: console.log });
            await askTrials({ trials: new TrialStore(db), notify: push.send && createPush({ db, ...push }).notify, log: console.log });
            if (built) console.log(`radar: ${built} report(s) built`);
            const ideas = writer ? await proposeIdeas({ ideas: new IdeaStore(db), ask: ideaAsker(db, writer), log: console.log }) : 0;
            if (ideas) console.log(`radar: ${ideas} idea(s) proposed for the projects`);
          },
        });
  const changed = () => {
    void products?.publish();
    agenda.poke();
    routine?.poke();
  };
  startServer({ fetch: watchWrites(app.fetch, changed), port }, async () => {
    if (auth.mode === "local") update.start();
    console.log(`radar: ${dbPath} (${applied.length ? `migrated ${applied.join(", ")}` : "schema current"})`);
    await products?.publish();
    if (seeded) console.log(`radar: seeded from ${seedPath}: ${seeded.follows} follows, ${seeded.items} items`);
    const opened = auth.mode === "local" ? await auth.door?.store.read() : null;
    if (opened && opened.level !== "me") console.log(`radar: ${opened.origin}/  (this user's other devices, each signed in)`);
    console.log(
      auth.mode === "local"
        ? `radar: http://127.0.0.1:${port}/  (one local user)`
        : `radar: ${auth.origin}/  (passkey accounts)`,
    );
    const b = focus.status();
    console.log(`radar: App Focus bridge ${b.available ? `on (${process.env.HUB_BUS_URL})` : `off (${b.why})`}`);
    const a = agenda.status();
    console.log(`radar: Envies' agenda (hub/radar/etat/agenda) ${a.available ? "on" : `off (${a.why})`}`);
    console.log(`radar: the brain's projects and decisions ${brain ? `read from ${process.env.RADAR_BRAIN}: ${brain().length} project(s)` : "off (RADAR_BRAIN is not set)"}`);
    console.log(`radar: GitHub export ${github.missing.length ? `off (missing ${github.missing.join(", ")})` : `to ${github.repo} (${github.branch})`}`);
    console.log(`radar: alerts' mailbox ${inbox.missing.length ? `off (missing ${inbox.missing.join(", ")})` : "on"}`);
    console.log(`radar: e-mail ${mailer.send ? "on" : `off (missing ${mailer.missing.join(", ")})`}, notifications ${push.send ? "on" : `off (${push.offReason})`}, AI summaries ${ai.runner ? `by ${ai.runner.name}` : `off (${ai.why})`}`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main();
}
