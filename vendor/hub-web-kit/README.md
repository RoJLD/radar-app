# @hub/web-kit

The hub kit's shared web code (ADR-017): the store and the server that Radar built and Plantes copied, written once
here and copied into each web app, since 0.2.0 the server side of the AI entry (ADR-027), and since 0.3.0 the page's
offline outbox (ADR-028), since 0.4.0 the devkit's backlog route (ADR-032), since 0.5.0 Web Push (ADR-038), since 0.6.0 the sign-in routes' rate limit (ADR-043), since 0.7.0 the ingest contract (ADR-046), since 0.8.0 the artifact faces' fixture and masking (ADR-059), since 0.9.0 the outbox's state for the kit's status chip (ADR-084), since 0.10.0 the app's switch to stay on (ADR-2026-12-16-keep-on-switch), since 0.11.0 the switch between hubs (ADR-2026-12-20-hubs-way-back), since 0.12.0 the page's last reads (ADR-2026-12-23-page-first-reads), since 0.13.0 whose writes the outbox holds (ADR-2026-12-24-outbox-owner), since 0.14.0 Lieux, the places the apps share (ADR-2026-12-25-lieux-place-format), since 0.15.0 the sign-in by passkey and the access to a space (ADR-2026-12-25-kit-access-piece), since 0.16.0 an app that lives without the hub (ADR-2026-12-25-kit-alone), since 0.20.0 the refusal of a write another site's page sent (ADR-2026-12-25-kit-writes-same-site), since 0.25.0 a request's largest size and HTTPS only (ADR-2026-12-25-kit-small-guards), and since 0.24.0 the setting that opens an app to others while it runs (ADR-2026-12-25-kit-opening-setting), and since 0.26.0 the other ways to tell someone and the choice of an AI provider (ADR-2026-12-25-kit-alerts-and-ai-choice). Private; TypeScript sources, compiled by the app's own tools (tsx, vitest, tsc, wrangler),
and the page's modules in plain JavaScript (`src/client`).

**Do not edit a copy.** An app's `vendor/hub-web-kit/` is written by `hub.ps1 kit-update` from hub-apps `kit/web`,
read-only, with its stamp `hub-web-kit.stamp.json`. A change goes into hub-apps `kit/web` (tests, a version bump),
then `kit-update` takes it to the apps. `hub.ps1 status` shows a copy edited by hand.

## Taking it in an app

```powershell
# in hub-apps
.\hub.ps1 kit-update <app>          # the plan
.\hub.ps1 kit-update <app> -Apply   # writes vendor\hub-web-kit and its stamp, nothing else
```

Then in the app: `"@hub/web-kit": "file:vendor/hub-web-kit"` in `dependencies` (once), `pnpm install`, and commit
`vendor/hub-web-kit` with the code that uses it. `hono` (and `@hono/node-server` for the Node server) are peer
dependencies: the app's own.

### What an update can ask of the app

- **From before 0.25.0: a request larger than 32 MiB is now refused** with 413, « body too large », before any route sees
  it. An app that takes larger files gives its own limit, in bytes, with some room above its largest file:
  `buildServer({ ..., bodyMax: 50_000_000 })` (or `workerEntry`) for files of 45 MB. Coulisses does it. A file sent as
  base64 in JSON weighs a third more than on disk: count 32 MiB as about 24 MiB of file. The route keeps its own, smaller check.
- **From before 0.29.1: the app's `web/sw.js` has two lines to change.** Until then the server's files carried no
  `Cache-Control`, so a browser kept them for a tenth of their age, and an updated page could stay half old, half new for
  hours. The server's side comes with the copy. The service worker is the app's own: it must ask the server, not that
  cache, which may still hold old files. As in the template: `c.add(new Request(url, FRESH))` at the install,
  `fetch(req, req.headers.has("range") ? undefined : FRESH)` for the page, with `const FRESH = { cache: "no-cache" }`;
  then raise its `VERSION`. The first opening after the update can still show the old page, and the next one the new.
- **From before 0.29.2: one line of the app's `install.ps1`**, `Get-PushSecretFile`'s `$name`, as in the template: with no
  name in `push.json` it looked for `hub-app-vapid`, the same for every app, so the second app of a computer got no
  notification key. A key already made stays where it is, and the phones stay subscribed.

## What it holds

| Import | What |
|---|---|
| `@hub/web-kit/store` | `SqlDb` (`all`, `first`, `run`, `batch`), `Statement`, `d1Db(d1)`: one store over D1 and SQLite; `batch` applies its writes all or none. No Node import (Workers) |
| `@hub/web-kit/store/sqlite` | `openSqlite(path)` (foreign keys, WAL), `migrate(db, dir)` (the app's `migrations/*.sql` in name order, each in a transaction, recorded in `_migrations`; since 0.36.2 a store a newer version of the app has migrated is refused, `NewerStoreError`, no data changed; the same files as `wrangler d1 migrations apply`), `sqliteDb(db)` |
| `@hub/web-kit/server` | the page's guards on any host: `DEFAULT_CSP`, `cspWith({ "img-src": ["blob:"] })`, `setSecurityHeaders`, `setHsts` (0.25.0), `API_PREFIXES`, `originFrom(raw, name)` (an origin, nothing after it), `hostOf(origin)` |
| `@hub/web-kit/server/node` | `buildServer({ routes, port, webRoot, mounts, allowedHosts, admit, csp, apiPrefixes, spaFallback, authLimit, bodyMax })` (since 0.6.0 `/auth/*` rate limited by default; since 0.24.0 `admit(request)` decides the hosts, for an app opened while it runs), `startServer({ fetch, port })` (127.0.0.1 only), `portFrom(argv, env, { envVar, fallback, name })`, `hostAllowed` |
| `@hub/web-kit/server/limit` | the rate limit (0.6.0, hub-apps ADR-043): `rateLimit({ windowMs, max, methods, key, maxKeys, now })`, `clientAddress(c)` (loopback-aware), `isLoopback`, `peerAddress`; also exported by `./server/node`. No Node import (Workers) |
| `@hub/web-kit/server/writes` | a write comes from the app's own page (0.20.0, hub-apps ADR-2026-12-25-kit-writes-same-site): `writeAllowed(request)`, `FOREIGN_WRITE`; `buildServer` and `workerEntry` ask it before every route, nothing to turn on; also exported by `./server/node`. No Node import (Workers) |
| `@hub/web-kit/server/body` | the largest body of a request (0.25.0, hub-apps ADR-2026-12-25-kit-small-guards): `BODY_MAX` (32 MiB), `TOO_LARGE`, `withinBody(request, max)`; `buildServer` and `workerEntry` ask it before every route and answer 413 past it, `bodyMax` changes it. No Node import (Workers) |
| `@hub/web-kit/server/worker` | `workerEntry({ originVar, binding, create, scheduled })`: the Cloudflare Workers module over D1 |
| `@hub/web-kit/accounts` | the sign-in by passkey (0.15.0, hub-apps ADR-2026-12-25-kit-access-piece): `ACCOUNTS_MIGRATION`, `SIGN_IN_TRACE_MIGRATION` (0.27.0), `new Accounts(db, { sessions, trace })`, `passkeyAuth(accounts, { origin, name, cookie, lib, invite, onNewUser, texts })` (`routes`: `/auth/*`; `currentUser(c)`, `sameOrigin(c)`, `forget(c)`), `SIGN_IN_TEXTS`, `sha256`, `randomToken`. No Node import (Workers) |
| `@hub/web-kit/accounts/common` | a common account, off by default (0.23.0, below): `COMMON_ACCOUNT_MIGRATION`, `commonAccount(accounts, signIn, { db, lib, provider, back, texts })` (`routes`: `/auth/common*`; `withoutOwnKey()`). No Node import (Workers) |
| `@hub/web-kit/client/common-account` | its page's side (0.23.0), served under `/kit/common-account.js`: `createCommonAccount()` (`state`, `start`, `leave`, `outcome`), `COMMON_OUTCOME_TEXTS` |
| `@hub/web-kit/opening` | who can reach the app, changed while it runs (0.24.0, below): `OPENING_MIGRATION`, `createOpening({ db, port, name, cookie, lib, localUser, more, texts })` (`routes`: `/api/opening*`, `/auth/key`, `/auth/*`; `admit` for `buildServer`, `guard`, `userOf(c)`, `personOf(request)`, `accounts`, `store`), `publicOrigin`, `OpeningRefused`. No Node import |
| `@hub/web-kit/client/opening` | its page's side (0.24.0), served under `/kit/opening.js`: `createOpeningClient()` (`enter`, `state`, `set`, `invite`, `inviteAgain`, `remove`) |
| `@hub/web-kit/access` | who may do what in a space (0.15.0): `ACCESS_MIGRATION`, `createAccess({ db, newToken })` (members and their roles, links, `guard`, `mayActFor`), `callerOf(request)`, `AccessRefused`, `LINK_DAYS`. No Node import (Workers) |
| `@hub/web-kit/access/family` | apps that share their spaces (0.15.0): `familyRoutes(access)` in the app that holds them, `familyOf(origin).open(token)` in the others. No Node import (Workers) |
| `@hub/web-kit/client/passkey` | the page's side of the sign-in (0.15.0), served under `/kit/passkey.js`: `createSignIn()` (`register`, `signIn`, `signOut`, `me`), `passkeysAvailable()`, `deviceLabel()`; since 0.22.0 (ADR-2026-12-25-kit-sign-in-on-a-phone) `removePasskey`, `passkeyAdvice()`, `inAppBrowser()`, `PASSKEY_TEXTS`; since 0.27.0 `sessions()`, `closeSession(id)`; since 0.28.0 `events()` |
| `@hub/web-kit/client/account` | an account's safety on the page (0.28.0), served under `/kit/account.js`: `mountAccount(el, { text, button, signIn, locale })`, `ACCOUNT_TEXT`, `SAYS_PASSKEY` |
| `@hub/web-kit/ai` | the AI entry's server (ADR-027): `createAi({ runner, cap, guard, userOf })` (`fetch(request)` for `/api/ai/sample`, `sample`, `json`), `apiRunner({ apiKey, models })`, `memoryCap(n)`, `storeCap(db, n)`, `checkShape`, `parseJsonReply`, `AiError`; since 0.26.0 the choice of a provider: `createAiChoice`, `memoryVault`, `PROVIDERS`, `settingRunner`, `receiver`. No Node import (Workers) |
| `@hub/web-kit/ai/node` | `cliRunner({ readOnlyTools, cwd, models })` (`claude -p`), `brainUsageGuard()` (`brain usage guard`), `execFile`; since 0.26.0 `aiVault(appId)`, where the choice of a provider is kept |
| `@hub/web-kit/dev/node` | the devkit's backlog route (0.4.0, hub-apps ADR-032): `devRoutes({ project, items, root, docs, command, timeoutMs, cacheMs })` answers `GET /api/hub/dev`; `devRequestAllowed(request)`, `itemsOf`, `waitingOf`, `docsOf`, `DEV_PATH`. Node only (it spawns the brain) |
| `@hub/web-kit/hub/node` | the app's switch « Laisser allumée » (0.10.0, hub-apps ADR-2026-12-16-keep-on-switch): `hubRoutes({ app, env, timeoutMs })` answers `GET` and `POST /api/hub/keep`; `hubRequestAllowed(request, write)`, `KEEP_PATH`. Node only (it runs `hub.ps1 keep`) |
| `@hub/web-kit/hub/switch` | the switch between hubs (0.11.0, hub-apps ADR-2026-12-20-hubs-way-back): `switchRoutes({ env, timeoutMs, probeMs })` answers `GET /api/hub/hubs` (and `?state=1`) and `POST /api/hub/open`; `HUB_PLACE`, `HUBS_PATH`, `OPEN_PATH`. Node only (it runs `hub.ps1 hubs` and `open`) |
| `@hub/web-kit/client/hubs` | the page's way back (0.11.0), served under `/kit/hubs.js`: `openHub(place)` answers `""`, or why Hub d'apps did not open |
| `@hub/web-kit/push` | Web Push's server side (0.5.0, hub-apps ADR-038): `createPush({ db, publicKey, send, offReason, userOf, accept, testMessage })` (`routes`: `GET /api/push`, `POST /api/push/subscribe`, `/unsubscribe`, `/test`; `notify(user, message)`; `store`), `PUSH_MIGRATION`, `pushStore(db)`, `isPushEndpoint`, `validKeys`, `targetOf`, `pushWriteAllowed`, `PUSH_DOMAINS`, `MAX_DEVICES`. No Node import (Workers) |
| `@hub/web-kit/push/node` | the sender and the keys (0.5.0): `nodeSender(vapid, { fetch, accept, ttl })`, `encrypt` (RFC 8291), `vapidAuthorization` (RFC 8292), `vapidFrom`, `newVapidKeys` (the private key always on its 32 bytes since 0.13.0: `vapidKeysOf(ecdh)`, `scalar32(key)`; `vapidFrom` reads a shorter one an earlier kit wrote), `secretPath(name)`, `readPushConfig(root)`, `loadPushKeys(root)`, `writeVapidKeys(root, { replace })`. Node only |
| `@hub/web-kit/reminders` | one message a day to each person, at their hour (0.34.0, hub-apps ADR-2026-12-25-kit-reminders): `createReminders({ name, members, message, handled, devices, send, alerts, now, log })` gives `run()` (one pass), `start(everyMs)` (a pass now, then every 15 minutes, never two at once; answers the stop) and `toDevices(user, message)` (the page's try). The app says who may be reminded and what is due, and keeps its own tables: nothing to migrate. A device that is gone is forgotten; a day where nobody was reached is tried again at the next pass. Also `timeIn`, `dayIn`, `reminderDue` |
| `@hub/web-kit/client/push` | the page's push helper (0.5.0), served under `/kit/push.js`: `pushSupported`, `permission`, `pushState`, `currentSubscription`, `subscribe({ label })`, `unsubscribe`, `sendTest`, `PushError` |
| `@hub/web-kit/alerts` | the other ways to tell someone (0.26.0, hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice, below): `createAlerts({ db, app, ways, push, userOf, texts, onFailure })` (`routes`: `GET /api/alerts`, `POST /api/alerts/start`, `/confirm`, `/test`, `/stop`; `tell(user, message)`, `view(user)`, `forget(user)`), `ALERTS_MIGRATION`, `WAYS`. No Node import |
| `@hub/web-kit/alerts/node` | what this machine can send with, and the owner's setting of it (0.26.0): `loadWays({ app, env, names })`, `waysSetup({ app, ways })` (`/api/alerts/setup`, on this PC only), `mailer(box)` (SMTP on node:tls). Node only |
| `@hub/web-kit/secrets/node` | one private file per secret, where the kit already keeps its keys (0.26.0): `fileSecrets({ env, home })` (`read`, `keep`, `forget`, `file`). Works without the brain. Node only |
| `@hub/web-kit/client/alerts` | the page's side of the alerts (0.26.0), served under `/kit/alerts.js`: `mountAlerts(el, { app, text, base, setup })`, `ALERT_TEXT` |
| `@hub/web-kit/client/ai-choice` | the page's side of the choice of an AI (0.26.0), served under `/kit/ai-choice.js`: `mountAiChoice(el, { app, text, base, onChange })`, `AI_TEXT` |
| `@hub/web-kit/ingest` | the ingest contract (0.7.0, hub-apps ADR-046), Radar's made generic: `runIngest({ sink, check, failed, limit })`, `Sink` (`due`, `report`), `httpSink(apiBase, token, { fetch, prefix, timeoutMs })`, `ingestRoutes({ token, due, report, parse, prefix })` (`GET /ingest/due`, `POST /ingest/report`, a bearer token), `sameToken`, `bearerOf`, `dueLimit`. No Node import (Workers) |
| `@hub/web-kit/feeds` | the app's own collection or Aqueduc's (the Grand ETL), as its setting says (0.36.0, hub-apps ADR-2026-12-26-kit-feeds, below): `collectMode(raw)`, `collect({ mode, keys, read, keyOf, valueOf, own })`, `readFeed({ root, topic, maxAgeMs, purpose })`, `writeFeed`, `writeWants`, `dataRoot(env)`. Node only (it reads files) |
| `@hub/web-kit/client/fixture` | the artifact face's fixture (0.8.0, hub-apps ADR-059), plain JavaScript with no import, in Node and in the page (served under `/kit/fixture.js`): `recordFixture({ fetch, base, paths, scopes, source })` (each read, `{ each, key, path, limit }` one per item; `hubkit.fixture/v1`, a failed read kept with its status, one the network refused in `missed`), `fixtureFetch(fixture, { fallback, origin })` (a recorded read as it was, an unrecorded one 404, a write 403 `{ readOnly: true }`, outside the scopes the fallback), `installFixture(fixture, { win, badge })` (the page's `fetch`, no service worker, `HUB_FACE`, a badge; `uninstall()`), `isFixture`, `FIXTURE_FORMAT`, `FIXTURE_SCOPES` |
| `@hub/web-kit/face` | the artifact faces' masking and leak check (0.8.0, hub-apps ADR-053 and ADR-059), plain JavaScript: `faceMasks({ roots, home, localAppData, user, machines })`, `maskData(json, masks)` (`{ text, counts }`: the paths as written, escaped once or twice and with forward slashes, other drives, the user's and machine's names, local ports, secrets by key and by shape, e-mail addresses; a name or a drive right after a JSON escape such as Windows PowerShell's `\u0027` too, since 0.13.0), `maskPage(html, masks)`, `findLeaks(html, data, masks)`, `externalLoads(html)`, `ALLOWED_HOSTS`, `TOKEN`, `SECRET_KEY`, `EMAIL`, `LOCAL_PORT` |
| `@hub/web-kit/alone` | an app without the hub, and linked to it (0.16.0, below): `runAlone(root, argv, options)`, the commands of the app's `tools/app.mjs`; since 0.22.1 an app that does not commit its kit too. Node only, no dependency |
| `@hub/web-kit/alone/private` | the app's data for its owner alone (0.29.0): `privateData(root)`, called by the app's server before it opens its store, makes `data/` and closes it to the machine's other users (0700), with the folder `kit.json` `alone.folder` names; each `tools/app.mjs` command does it too. The hub and the backups run as the owner and still read it. A folder that is not the app's own (the home, `/tmp`) is left as it is, and said. Under Windows, nothing: the folder has the rights of the one it is in |
| `@hub/web-kit/update/node` | an app's own updates (0.41.0, hub-apps ADR-2026-12-26-kit-update-notice, below): `createUpdate({ root, port })` gives `routes` (`GET` and `POST /api/app/update`), `look()` and `start()` (a look at the start, then once a day; answers what stops it). Node only (it runs `git` and `tools/app.mjs`) |
| `@hub/web-kit/client/update` | its page's side (0.41.0), served under `/kit/update.js`: `mountUpdate({ app, text, into })` (the band, the wait, how it went; answers `{ look, stop }`), `UPDATE_TEXT` |
| `@hub/web-kit/testing` | `memoryDb(migrationsDir)`, `fakeD1(db)` (D1 played by node:sqlite) for the app's tests; since 0.28.0 `watchWrites(db)`, `readsThatWrite(app, watch, ask)` |
| `@hub/web-kit/client/outbox` | the page's offline outbox (0.3.0, hub-apps ADR-028), a browser module in plain JavaScript (types in JSDoc), served as it is: the web template mounts `src/client` at `/kit`. `createOutbox({ send, store, newId, now, owner })` gives `add(event)`, `pending()`, `flush()`, `watch(target, onError)`, and since 0.9.0 (ADR-084) `status()` and `subscribe(listener)`, since 0.13.0 (hub-apps ADR-2026-12-24-outbox-owner) `owner()`, `setOwner(person)` and `signOut({ queued })`; `indexedDbStore(name)`, `memoryStore()`, `jsonSender(url)`, `OutboxSendError`, `SIGN_OUT_QUEUED` |
| `@hub/web-kit/client/reads` | the page's last data (0.12.0, hub-apps ADR-2026-12-23-page-first-reads), a browser module like the outbox, served under `/kit/reads.js`. `createReads({ store, fetch, now, timeoutMs, storeMs })` gives `get(path)`, `last(path)` and `clear()`; `indexedDbReads(name)`, `memoryReads()`, `keepable(res)`, `ageText(at, { now, locale })`, `ReadError` |
| `@hub/web-kit/client/records` | the page's records (0.36.1, hub-apps ADR-2026-12-25-kit-page-base, below), a browser module served under `/kit/records.js`: `createRecords({ lists, places })`, `artifactPlace({ own })`, `serverPlace(name)`, `localPlace(name)`, `memoryPlace(initial)`, `RecordRefused`, `MAX_RECORD_BYTES` |
| `@hub/web-kit/records` | their server side (0.36.1): `RECORDS_MIGRATION`, `recordsRoutes({ db, lists, ownerOf, check })` (`GET` and `POST /api/records`). No Node import (Workers) |
| `@hub/web-kit/client/lieux` | Lieux (0.14.0, hub-apps ADR-2026-12-25-lieux-place-format), the places the apps share, `lieux/v1`: `readPlace(doc)` (the check, a `PlaceError` when it is not one), `walls`, `wallOf`, `openingCenter`, `outline`, `placeBounds`, `buildModel(place)` (the 3D model as data), `wallBoxes`, `fromMaison(plan, home, { id, nom })`, `toMaison(place)` (`{ plan, home, lost }`). A browser module served under `/kit/lieux.js`, which Node runs too; beside it `client/lieux-polygon` (areas, inside, simple outlines) and `client/lieux-sun` (`sunAt`, `sunDirection`, the clock's solar time) |
| `@hub/web-kit/client/lieux-view` | its 3D view (0.14.0): `createView(THREE, stage, options)` (`update(place, { sun, dark, extra })`, `zoom`, `render`, `dispose`), `buildScene(THREE, model, colors)`, the orbit camera. The app gives its own three.js |

## The last reads (the page)

The page opens on what its server said last, and says how old it is, while the server is off or slow:

```js
import { ageText, createReads, indexedDbReads } from "/kit/reads.js";

const reads = createReads({ store: indexedDbReads("garden-reads") });
const show = (r) => draw(r.data, r.stale ? `Dernières données, ${ageText(r.at) || "de date inconnue"}.` : "");
const refresh = () => reads.get("/api/plants") // the server's answer, else the last one, `stale`
  .then(show)
  .catch((error) => drawNothing(error.status)); // refused: what was shown leaves the screen too
// The last one first, without asking (null when nothing is kept). An older version of the page may have kept it in a
// shape this one cannot draw: that must not stop the page.
await reads.last("/api/plants").then((r) => { if (r) show(r); }).catch(() => undefined);
await refresh();
document.addEventListener("hubui:status", refresh); // the status chip: the server stopped, or is back
```

- `get` asks the server first, always (`{ data, at, stale, error }`). It gives the last answer when the server does not
  answer within `timeoutMs` (10 s), fails (5xx, 429) or answers something that is not JSON; `error.status` 0 is « no answer ».
  With nothing kept, or refused (4xx, or a redirect, which it does not follow), it throws a `ReadError`: **take off the
  screen** what `last` had drawn there.
- **Show the age** of every `stale` answer, and draw it again now and then while the page stays open: old data is never
  shown as if it were new. `ageText` gives `""` for an age it cannot know (a clock set back since).
- **Not kept**: an error, and an answer marked `Cache-Control: private` or `no-store`, which also drops the copy kept
  before. Mark so whatever must not stay on the device: a health or a money record, for one.
- **One person's data**: call `reads.clear()` at each sign-in and sign-out, and wait for it. It throws when the store could
  not be emptied: say so, the last person's data may still be on the device; this page then gives nothing kept until a
  `clear()` succeeds. A read that ran meanwhile is not kept, in any tab, and throws in this one. An answer 401 or a
  redirect (a sign-in page) empties the store too; 403, 404 and 410 forget their own path. The store, not the screens: a
  page that stays open takes off itself what it shows.
- Two reads of one path at once: the one asked first never undoes the other; it gives what the server said to that one.
- The service worker keeps the shell and never `/api/`. Put `/kit/reads.js` in its `SHELL`: a module missing there is a page
  that cannot read its last data offline. A read outside `/api/` needs a worker that lets `no-store` requests through, as the
  template's does: else its cache answers for the server that is off, and the old data has no age.
- A store that fails, or does not answer within `storeMs` (2 s), loses the last data, never the read.

## The offline outbox (the page)

What the user does offline is queued in IndexedDB, each event with its own client id (`crypto.randomUUID()`) and
time, and replayed once the network is back:

```js
import { createOutbox, indexedDbStore, jsonSender } from "/kit/outbox.js";

const outbox = createOutbox({ send: jsonSender("/api/events"), store: indexedDbStore("garden-outbox") });
outbox.watch(); // flush when the browser is back online
await outbox.add({ type: "water", plantId: "p1" }); // queued at once, kept across a closed tab
await outbox.flush().catch(() => {}); // try now; offline, the queue waits
```

- `flush` sends the whole queue in one `POST { events }` and removes each event the server answered (`applied`,
  `duplicate` or `refused`: a refused event would be refused again); an event it did not answer stays for the next
  flush. A failed send (`OutboxSendError`, status 0 offline, else the server's) keeps the queue.
- One flush at a time: a call while one runs answers the same promise, so a reconnection and a click never send the
  queue twice.
- The server's part (the app's route): apply each id once, an id seen before is a `duplicate` (an answer lost on the
  way makes the outbox send it again), and answer `{ results: [{ id, status }] }`. Plantes' `POST /api/events` does
  this with its events table.
- The service worker never caches `/api/`: the outbox, not the cache, carries the writes.
- Its state (0.9.0, hub-apps ADR-084), what the kit's status chip (`ui/status.js`) shows: `await outbox.status()`
  answers `{ pending, flushing, error, refused, flushed }`, its count read from the store (an earlier page's events
  included); `outbox.subscribe(listener)` tells it at once, then at each event queued and each flush that starts,
  ends or fails, and answers the function that stops it. `error` is the last flush's failure, `{ status, message }`
  (status 0: no answer, else the server's HTTP status), kept until a flush reaches the server; `refused` counts the
  events the last flush saw refused; `flushed` is when a flush last reached the server (ISO). A listener that throws
  stops neither the queue nor the other listeners. `hubui.status.mount({ outbox })` reads it.

Whose writes (0.13.0, hub-apps ADR-2026-12-24-outbox-owner). On a shared device one person's queued write must never
leave under another's session. An app with a sign-in says who writes:

```js
const outbox = createOutbox({ send: jsonSender("/api/events"), store: indexedDbStore("garden-outbox"), owner: null });
await outbox.setOwner((await (await fetch("/auth/me")).json()).user?.id ?? null); // at the load, and after each sign-in
// the sign-out button, before the server's own sign-out:
const r = await outbox.signOut({ queued: "send" }); // { sent, refused, kept, dropped }
if (r.kept) say(`${r.kept} modification(s) gardée(s) sur cet appareil jusqu'à votre retour`);
await fetch("/auth/logout", { method: "POST" });
```

- Each event carries its author, `owner` (the person's id; null while nobody is signed in). It is the outbox's field:
  `add` refuses an event that brings its own.
- A flush sends only the events of the person this page is signed in as. The others stay queued for their author and
  go once they sign in again on this device (`setOwner`). `pending()` and the state's `pending` are this person's;
  `others` counts the writes kept for someone else.
- `signOut({ queued })`, before the app's own sign-out: `send` (the default) sends the leaver's writes while the server
  still knows them and keeps what could not go (offline, unanswered); `keep` sends nothing; `drop` removes them. It
  answers the counts, so that the page says what it kept or dropped. Then the page writes as nobody.
- Two tabs: `setOwner` and `signOut` tell the device too (the store's `setSignedIn`: `indexedDbStore` keeps it under the
  localStorage key `<name>:signed-in`). A page that another tab has signed someone else in or out since then sends
  nothing (`elsewhere: true` in its state) until it is told again. The device's word only stops a page: what a page was
  not told itself never lets it send. A page that does not know yet who is signed in gives `owner: null`: it sends
  nobody's writes at most, and none while the device says someone is signed in.
- An event queued before 0.13.0, or by a page with no `owner`, carries none: it is nobody's.
- The server's part: an event whose `owner` is not the session's person is left out of `results`, so the outbox keeps
  it. A page can only see its own tabs; the server sees the session.
- An app with no sign-in gives no `owner`: its events carry none and all of them go, as before.

The store's adapters: D1 (`d1Db`) and SQLite (`sqliteDb`), the defaults (KF-3: local, offline, no Docker). A third
slot is named, not built: `@hub/web-kit/store/postgres`, for the server profile on a server node, over its live
Supabase with one schema and one role per app (brain wi-brain-hub-kit-store-postgres). It keeps the same
`SqlDb` (its `?` rewritten as `$n`, `batch` in one transaction), so an app's store code does not change.

The Node server, as both apps had it, the stricter where they differed:

- it listens on 127.0.0.1 only, and answers only the Host `127.0.0.1:<port>` or `localhost:<port>` (DNS
  rebinding): another host only when the app names it in `allowedHosts`, e.g. `[hostOf(origin)]` behind an HTTPS
  proxy;
- every answer gets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, the 403 too; the page
  gets the CSP, the API (`/api/`, `/auth/`) none;
- each file is served `Cache-Control: no-cache` with an `ETag` (0.29.1): the browser asks again each time, and an
  unchanged file is answered 304. It holds for the files a route of the app sends with `serveStatic` too; an app that sets
  another `Cache-Control` keeps it. `/manifest.webmanifest` is served as `application/manifest+json`;
- the app's routes first, then its mounts (`/devkit`, `/core`), then `webRoot`; an unknown path is a 404 unless
  `spaFallback: true` answers `index.html`. Without `webRoot` (0.31.0), as a service, no file is served: every path
  that is neither a route nor in a mount is a 404.

```ts
import { buildServer, portFrom, startServer } from "@hub/web-kit/server/node";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";

const port = portFrom(process.argv.slice(2), process.env, { envVar: "PLANTES_PORT", fallback: 8800, name: "plantes" });
const sqlite = openSqlite(dbPath);
migrate(sqlite, join(REPO, "migrations"));
const server = buildServer({
  routes: createPlantes({ db: sqliteDb(sqlite), auth }),
  port,
  webRoot: join(REPO, "web"),
  mounts: [{ prefix: "/core", dir: join(REPO, "src", "core") }, { prefix: "/devkit", dir: join(REPO, "devkit") }],
  allowedHosts: auth.mode === "passkey" ? [hostOf(auth.origin)] : [],
  csp: cspWith({ "img-src": ["blob:"] }),
});
startServer({ fetch: server.fetch, port }, () => console.log(`plantes: http://127.0.0.1:${port}/`));
```

```ts
// src/worker.ts
import { workerEntry } from "@hub/web-kit/server/worker";
export default workerEntry({
  originVar: "PLANTES_ORIGIN",
  create: ({ db, origin }) => createPlantes({ db, auth: { mode: "passkey", origin } }),
});
```

## The records (`@hub/web-kit/client/records`, ADR-2026-12-25-kit-page-base)

Lists of records by id, for a page that is a Claude artifact today and an app of the hub tomorrow: the page's code is the
same, only where the records are kept changes.

```js
import { artifactPlace, createRecords, serverPlace } from "/kit/records.js";

const server = serverPlace("garden");
const records = createRecords({ lists: ["plants", "tasks"], places: [artifactPlace(), server] }); // the first one this page has
records.subscribe(draw);                 // at once, then at each change
await records.ready;                     // the lists are read: writes are open

const w = records.put("plants", { ...plant, name: "Basilic" });   // on the screen at once
hubui.toast("Renommée.", { undo: w.undo });
await w.saved;                           // optional: what the place answered
```

| Place | Where | When the page has it |
|---|---|---|
| `artifactPlace({ own })` | the artifact's database, shared by those who open it; `own: true` for lists each person has alone (capabilities `db`, and `user` for `own`) | a Claude artifact |
| `serverPlace(name)` | the app's server, through the outbox and the reads: opens and writes offline | an app served over http(s) |
| `localPlace(name)` | this browser's `localStorage` | a page with neither |
| none | in memory: `status().keeps` is false, **say so on the page** | always, last |

In the app, the server's side:

```ts
import { recordsRoutes } from "@hub/web-kit/records";      // its RECORDS_MIGRATION copied to migrations/0002_records.sql
routes.route("/", recordsRoutes({ db, lists: ["plants", "tasks"] }));
```

- **From the artifact to the app**: `records.dump()` in the one gives a JSON copy, `records.load(copy)` in the other writes
  it, with one undo. The copy is also what a page offers as a backup.
- **`status()`**: `loading` (`slow` after 10 s), `saved`, `saving`, or `error`. A write that fails stays on the screen:
  offer `retry()` and `discard()`. `serverPlace` holds the page's offline writes in `server.outbox`: give it to the status
  chip (`hubui.status.mount({ outbox: server.outbox })`), which says how many wait and whether one was refused.
- **Records are frozen**: write a copy. 256 KiB each, ids of letters, digits and `_ . ~ -`: the artifact database's limits,
  held everywhere so that a page never finds them out by moving.
- **The last write that arrives wins, whole record.** Two people who change the same one at once: one is lost, and a write
  made offline can cover a newer one. Keep small records, one per thing that changes.
- `write([...])` is one gesture with one undo, not a transaction: the place takes the writes one by one. `undo()` leaves
  alone a record changed since, and says how many (`kept`).
- **An app with a sign-in** gives `recordsRoutes` an `ownerOf(request)` (a person's id, a space's; `null` answers 401), and
  tells the page's side who is there before it creates its records: `server.outbox.setOwner(id)`, `server.reads.clear()`.
- **Not for sensitive data**: everything here is in clear, in the artifact, in the browser and in SQLite.
- Whole lists travel at each read: hundreds of records, not tens of thousands. An app that needs sums or joins in SQL keeps
  its own tables.
- Offline, put `/kit/records.js`, `/kit/outbox.js` and `/kit/reads.js` in the service worker's `SHELL`.

## Places (`@hub/web-kit/client/lieux`, ADR-2026-12-25-lieux-place-format)

A flat, a stage or a film set is one JSON document, `lieux/v1` (brain's ADR of 2026-12-25): rooms, free walls,
windows, doors and items, in metres, x to the right and y **down** the plan, angles clockwise seen from above, an item's
front at the bottom of the plan at 0. Each app keeps its own places; the kit keeps the format, the walls and the view.

```js
import * as THREE from "/vendor/three/three.module.js"; // the app's own, pinned and served by it
import { readPlace } from "/kit/lieux.js";
import { sunDirection } from "/kit/lieux-sun.js";
import { createView } from "/kit/lieux-view.js";

const view = createView(THREE, document.querySelector("#stage"), { label: "Vue 3D du lieu" });
const place = readPlace(await (await fetch("/api/places/1")).json()); // throws a PlaceError that says where it is wrong
view.update(place, { sun: sunDirection({ latitude: 48.85, nord: place.nord ?? 0 }, 6, 15) }); // no sun: an even light
```

- **Check on both sides**: the server runs `readPlace` before it stores, the page before it draws. A field it does not know
  stays, on the place and on each object: write back what was read. `code` is `"version"` for another version of the format.
- An app's own fields go under `ext.<app id>`. `gradins`, `ambiances`, `modele`, `matiere` and `couleur` are kept names.
- A stage is a room with `murs: false`; its flats are `walls`; a door on its edge is a way in and cuts nothing. `public`
  lists the sides where the audience sits; the dressed view leaves out the walls on them, the plain one draws all.
- A door or a window between two rooms goes through the wall of each (walls up to 35 cm apart).
- `toMaison` answers what Maison cannot hold in `lost`: show it before saving.
- three.js is a dev dependency of the kit, for its tests; the app pins, serves and licenses its own.
- `move(items)` puts the items elsewhere without drawing the walls again; `itemAt(clientX, clientY)` says which one is at a
  point of the page, `highlight(id)` puts it forward.
- With a service worker, put `/kit/lieux.js` and the eight other `/kit/lieux-*.js` in its `SHELL`: `lieux-view.js` imports
  all of them but `lieux-sun.js`.

### Dressed (kit 0.41.0, ADR-2026-12-25-lieux-dressed-view)

The rendering of Coulisses' La Générale: boards or tiles, skirting and cornices, framed windows, doors ajar, furniture by
category, lamps that light, and the wall between the eye and the room not drawn.

```js
createView(THREE, el, { dressed: true });                 // around a home: the sun and the page's theme as before
view.update(place, { light: LIGHTS.soir, dress: { sol: "noir", mur: "#336699" } }); // a stage, in a light of lieux-dress.js
```

An app with its own camera, people or renderer takes the scene alone, `createStage` and `createLighting` (`lieux-stage.js`):

```js
const stage = createStage(THREE, { lookOf, objectOf, shapeOf, ready: draw }), lighting = createLighting(THREE, { lookOf });
scene.add(stage.group, lighting.group);
stage.build(place, dress);            // once a place; `dress`: the fields of `Dress` in lieux-dress.js
lighting.reach(size);
// at each image
stage.items(items);                   // [{ id, categorie, x, y, z?, w, d, h, angle }], the plan's metres
scene.background = lighting.light(L, { ...size, x, z }, items, stage.colours(L).ground); // `size`: { w, d }; x, z: its middle
stage.facing(camera.position);        // on the plan too: take away what `group` was moved by
```

- `lookOf(item)` says how an item is drawn, `{ de, teintes?, finis?, modele? }` or null for a plain box: by its category when
  not given (`usualLook`). `objectOf(id)` gives the app's own simple objects, `shapeOf(look)` the shapes it reads from files.
- `at(raycaster)` answers the item a ray meets, `highlight(id)` puts it forward. `marks` holds the rings of the ways in that
  have no wall. Items with the same look and size share their shapes: three hundred chairs are built once.
- `door(id, angle)` opens a door, in degrees: 0 closed, 90 square to its wall. It holds until the next `build` (or the view's
  `update`), which leaves every door ajar; false when no such door is drawn (web-kit 0.19.0). An app that remembers its
  doors keeps their angles itself and sets them after each `build`: never by looking for a turned group in the scene.
- Nothing of this is stored by the kit, and `lieux/v1` has no new field: an app keeps its looks and its dress under `ext.<app id>`.
- The renderer is the app's: Coulisses' colours need `ACESFilmicToneMapping` and an exposure of 1.12, as `createView` sets.

## The AI entry (`@hub/web-kit/ai`, ADR-027)

The server side of the page's `rt.use('sample')` (kit `devkit/runtime.js`): the Claude artifact runtime's `sample`
contract over `GET` (what it offers) and `POST /api/ai/sample` (one sample). Before the runner it checks the request
as the artifact does (turns starting and ending on a user turn, 256 KiB), the images against the runner's limits,
the user (`userOf`; null is `not_granted`), the per-user daily cap and the usage guard (`rate_limited`, `reason`
`daily_cap` or `usage_guard`); a json call's reply is parsed and checked against its `shape` (`invalid_json` with
the text).

```ts
import { apiRunner, createAi, storeCap } from "@hub/web-kit/ai";
import { brainUsageGuard, cliRunner } from "@hub/web-kit/ai/node";

// the runner by host: the API with the host's key when it has one, else the CLI on the owner's PC, else none
const key = process.env.ANTHROPIC_API_KEY;
const ai = createAi({
  runner: key ? apiRunner({ apiKey: key, models: settings.ai?.models }) : profile === "local" ? cliRunner() : null,
  cap: storeCap(db, 50),                     // 50 calls a user a day, in the app's store
  guard: key ? undefined : brainUsageGuard(), // the subscription: the brain's usage guard first
  userOf: (req) => sessionUser(req),         // the app's session; the owner alone locally: () => "owner"
});
app.all("/api/ai/sample", (c) => ai.fetch(c.req.raw));
// an app route of its own (Plantes' identify): the same checks, a shape the server holds
const plant = await ai.json(prompt, { shape: IDENTIFY, images: [{ mediaType: "image/jpeg", data }] }, user);
```

- **The key is the host's secret.** `apiRunner` takes it from the app, which reads `ANTHROPIC_API_KEY` from the
  host's secrets (the vault, `.dev.vars`, `wrangler secret`); the kit never stores, logs or asks for it, and a page
  never sees it. the owner adds it himself. Without it, leave the runner out: `GET` says `ok: false` and the page hides
  the feature.
- **The CLI runner** runs `claude -p --output-format json --strict-mcp-config` with every tool refused (or `Read`,
  `Glob`, `Grep` in `cwd` with `readOnlyTools`), the prompt on stdin, no shell, a timeout (2 min). Text only (no
  images). It spends the owner's subscription: for his own use on his PC, with `brainUsageGuard()`. An npm-installed CLI
  is run as `cliRunner({ command: "node", prefix: [<cli.js>] })`.
- The tiers map onto models: `quick`, `default`, `complex` onto the latest Haiku, Sonnet and Opus for the API, the
  CLI's aliases for the CLI; `models` overrides them (the app's setting). A page's named model is used only when the
  app lists it in `allowModels`.
- `effort` (`low`, `medium`, `high`) reaches the Claude API as `output_config.effort` (0.7.0; before, `apiRunner`
  dropped it and the model's default applied); the CLI runner ignores it.
- The cap counts a call when it is taken, before it runs. `storeCap` creates its table (`_ai_usage`) when missing.

### The choice of a provider (0.26.0, ADR-2026-12-25-kit-alerts-and-ai-choice)

An option: an app that does not take it keeps its runner as it is. With it, the app's owner chooses in the page who
answers: Ollama or LM Studio on the app's computer, Claude, OpenAI, Mistral, Gemini, or any service that speaks OpenAI's
way. An app takes one provider for its three tiers.

```ts
import { createAi, createAiChoice } from "@hub/web-kit/ai";
import { aiVault, brainUsageGuard, cliRunner } from "@hub/web-kit/ai/node";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";

const guard = brainUsageGuard();
const choice = createAiChoice({
  vault: aiVault("garden"),                          // the setting and its key, one private file on this computer
  mayChange: hubRequestAllowed,                      // this PC's own page; on a host, the app's rule for its owner
  otherwise: cliRunner(),                            // who answers while nothing is chosen; leave it out for nobody
});
routes.route("/", choice.routes);
const ai = createAi({
  runner: choice.runner,                             // asked at each call: a change needs no restart
  cap: choice.cap(db, 50),                           // the owner's daily limit per person, else 50
  guard: () => (choice.chosen() ? true : guard()),   // the subscription's guard is not for another provider
  userOf: (request) => sessionUser(request),
});
```

In the page: `const { mountAiChoice } = await import("/kit/ai-choice.js"); await mountAiChoice("#ai", { app: "Garden" })`,
with `/kit/ai-choice.js` and `/kit/panel.js` in the service worker's shell.

- **The routes.** `GET /api/ai/choice` tells everyone who answers and where the words go, and its owner the setting
  without the key, only whether there is one. `POST /api/ai/choice/models` lists the provider's models (free, it also
  proves the key), `/save` keeps the setting, `/off` erases it and its key.
- **The key** is typed by the owner in the page, goes to the app's server once, and never comes back or reaches a log. It
  is used again only for the same provider at the same address: another address asks for it again.
- **`hosted: true`** for an app on the web: no address of the machine or its network, no free address, so its server is
  never sent looking around the network it lives in.
- **More than one person?** What they ask goes to whoever the owner chose. The panel says who; an app of several people
  asks each one to agree and keeps `receiver(setting)` beside the yes: when the text changes, it asks again.
- Pictures go to Claude, OpenAI, Mistral and Gemini; to the others an image is refused before the call.

## The devkit's backlog (`@hub/web-kit/dev/node`, ADR-032)

The devkit's Backlog panel, on the dev face of an app's page, reads `GET /api/hub/dev` on the app's own server. The
route runs the brain's own reads, with fixed arguments and no shell: `brain --project <project> items --json` (or
`brain items --json --prop <p>` / `--text <t>` when the app's items live in another store, the manifest's
`dev.items_prop` or `dev.items_prefix`) and `brain --project <project> decision pending --json`, and answers
`{ ok, project, at, items, waiting, docs, hub }`, or `{ ok: false, why, docs, hub }` with the reason (no brain on the
PATH, a project not in the registry yet, a deadline). The web template mounts it beside the app's routes:

```ts
import { devRoutes } from "@hub/web-kit/dev/node";
const routes = createApp();
routes.route("/", devRoutes({ project: "garden", root: REPO }));   // items: { prop: "module=A7" } for another store
```

- Read only: `GET` and nothing else; no value of the request reaches the brain but `?refresh=1`, which skips the
  answer kept for `cacheMs` (30 s). Callers at once share one read.
- On this PC only: a loopback Host (`127.0.0.1`, `localhost`, `[::1]` with a port), never a cross-site request
  (`Sec-Fetch-Site`, `Origin`), so an app published behind a proxy under its own host answers 403. The kit's server
  keeps its own Host check around it.
- The docs: `README.md`, `CHANGELOG.md` and `docs/` when they exist, or the list given (paths in the app's folder,
  missing ones marked; links in https only).

## The switch between hubs (`@hub/web-kit/hub/switch`, ADR-2026-12-20-hubs-way-back)

For an app that is a hub: its page draws the menu of hubs (`ui/hubs.js`, the kit's README) and can come back to
Hub d'apps, whose page has a random port and a token per start.

```ts
import { switchRoutes } from "@hub/web-kit/hub/switch";
routes.route("/", switchRoutes());   // HUB_ROOT and HUB_MACHINE, which the hub gives the apps it starts
```

- `GET /api/hub/hubs` is `hub.ps1 hubs -Json`, asked at most once in ten minutes (a minute after an error).
  `?state=1` answers `{ v: 1, states: { <id>: true|false } }`, asked by this server in 1.5 s at most.
- `POST /api/hub/open` with `{}` or `{"place": "machine/the home PC"}` runs `hub.ps1 open`: `{ ok: true, window: "opened" |
  "focused" }`, else 400 (not a place), 502 or 503 with `why`. The places are Hub d'apps' routes (`HUB_PLACE`).
- On this PC, for the app's own page only, as `/api/hub/keep`. Hub d'apps' token is in no answer.

## The app's switch « Laisser allumée » (`@hub/web-kit/hub/node`, ADR-2026-12-16-keep-on-switch)

Whether this app's server starts with the session on this PC: the hub's machine file says it (`apps.<id>.warm`), the
hub alone writes it. The web template mounts the route, and the status chip shows it (`hubui.status.mount({ keep:
"/api/hub/keep" })`, kit 0.30.0):

```ts
import { hubRoutes } from "@hub/web-kit/hub/node";
routes.route("/", hubRoutes({ app: "garden" }));   // the app's id in the hub
```

- `GET /api/hub/keep` answers `{ available: true, on }`, read in the machine file, or `{ available: false, why }`: the
  hub did not start the app (no `HUB_ROOT` in its environment), or does not know it here. The chip then shows nothing.
- `POST /api/hub/keep` with `{"on": true}` or `{"on": false}` runs `hub.ps1 keep <app> on|off -Apply`, fixed arguments
  and no shell, one at a time, and answers the state read again: `{ available, on, ok, logon }`, or 502 with `ok: false`,
  `why`, and `saved: true` when the setting is written and something after it failed (a server that does not answer).
  `logon`, when it is known: `"in place"`, or `"missing"` while the hub's `install.ps1 -Apply` still has to write its task.
- On this PC only: a loopback Host, no forwarding header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`), never a cross-site
  request; a change also needs the page's own `Origin` and a JSON body.
- It never stops the app: the page that asks is served by it. The hub's page has that button.

## Web Push (`@hub/web-kit/push`, ADR-038)

The server side of Plantes' daily reminder, made generic: the devices' subscriptions in the app's store, the routes
the page's helper calls, and `notify`, which sends one message to a user's devices. The web template wires it:

```ts
import { createPush } from "@hub/web-kit/push";
import { loadPushKeys, nodeSender } from "@hub/web-kit/push/node";
const keys = loadPushKeys(REPO);   // push.json's public key, the private key from the brain's secrets store
const push = createPush({ db, publicKey: keys.publicKey, send: keys.state === "ready" ? nodeSender(keys.vapid) : null,
  ...(keys.state === "ready" ? {} : { offReason: keys.why }) });
routes.route("/", push.routes);
// the app's own job: Plantes' round, a reminder at a time of day
await push.notify("local", { title: "Garden", body: "Water the tomatoes", url: "/today", tag: "water" });
```

- **The store**: `PUSH_MIGRATION`, the table `push_subscriptions` (endpoint, user, p256dh, auth, label, created_at,
  last_sent_at), the app's `migrations/0001_push.sql` in the template. `pushStore(db)` keeps one row per endpoint (a
  known endpoint moves to the last user), at most `MAX_DEVICES` (20) per user, the oldest dropped.
- **The routes**: `GET /api/push` answers `{ publicKey, sending, why?, devices }`; `POST /api/push/subscribe`
  (`{ endpoint, keys: { p256dh, auth }, label }`, 201), `/unsubscribe` (`{ endpoint }`, the user's own device only),
  `/test` (the test message to the user's devices). A write needs a JSON body and no cross-site `Sec-Fetch-Site`
  (`pushWriteAllowed`), so another site's page cannot subscribe or send; `userOf(request)` names the user (one local
  user by default); an endpoint must be an https URL of a known push service (`isPushEndpoint`: FCM, Apple,
  Mozilla, Windows), since the server POSTs to it.
- **`notify(user, message)`** sends `{ title, body, url, tag }` to each device (every device for `null`), drops those
  the push service answers 404 or 410, records `last_sent_at`, and reports `{ sent, gone, failed }`; without a sender
  it throws with the reason.
- **The sender** (`./push/node`, Node only): `nodeSender(vapid, { fetch, accept, ttl })`, RFC 8291 (aes128gcm) and
  RFC 8292 (an ES256 VAPID JWT for the push service's origin, 12 hours) on node:crypto alone, Plantes' code checked
  byte for byte against RFC 8291's appendix A. No `web-push` package: it brings five dependencies (`http_ece`,
  `asn1.js`, `jws`, `https-proxy-agent`, `minimist`) for what node:crypto does in 150 lines, and the bundle stays
  one file.
- **The keys**: the public key in the app's `push.json` (`publicKey`, `subject`: the contact the push services ask
  for, `mailto:` or an `https:` origin; `secret`: the private key's name), the private key in the brain's secrets
  store, `<BRAIN_HOME>\secrets\<secret>` (with no `secret` in push.json, `hub-<app>-vapid` by the app's `kit.json` since
  0.29.2, and `hub-app-vapid`, the name all apps shared before, when a public key is there; BRAIN_HOME defaulting to `~\.brain`; the path in `BRAIN_SECRET_<NAME>`
  overrides it, `secretPath`), never in git, never printed. `writeVapidKeys(root)` makes the pair (refused when one
  exists, unless `replace`: a new pair ends every device's subscription); `loadPushKeys(root)` answers `off` (no key
  yet), `no-subject`, `broken` (the reason names the file, never a key) or `ready` with the `vapid` identity.
- **The page** (`/kit/push.js`, `@hub/web-kit/client/push`): `pushSupported()`, `permission()`, `pushState()`,
  `currentSubscription()`, `subscribe({ label })` (asks the permission, so from a click only; replaces a
  subscription made with another key), `unsubscribe()`, `sendTest()`; a refusal is a `PushError` whose `code` says
  why (`unsupported`, `refused`, `no-worker`, `off`, `server`). The service worker shows what arrives (the template's
  `web/sw.js`: `push` and `notificationclick`).
- On Workers: the store and the routes run there (no Node import); the sender and the keys' files are Node's. A
  Workers sender (WebCrypto) and a Workers secret are the extension point.

## The other ways to tell someone (`@hub/web-kit/alerts`, ADR-2026-12-25-kit-alerts-and-ai-choice)

Options beside Web Push, for the phone where it does not work or the person who wants something else: ntfy, a Telegram
bot, a mail. Each person asks for a way and proves it before anything is sent there. The web template wires it:

```ts
import { createAlerts } from "@hub/web-kit/alerts";
import { loadWays, waysSetup } from "@hub/web-kit/alerts/node";
const about = { id: "garden", name: "Garden" };
const { ways, notes } = loadWays({ app: about });          // what this machine is set for
const alerts = createAlerts({ db, app: about, ways, push, userOf });
routes.route("/", alerts.routes);
routes.route("/", waysSetup({ app: about, ways }));        // the owner's guided setting, on this PC only
// the app's own job: the browser's notifications and every way the person asked for, at once
await alerts.tell("local", { title: "Garden", body: "Water the tomatoes", url: "/today" });
```

- **An app that wants none** leaves these lines out, or passes `ways: {}`; one that wants two of them deletes the third
  from `ways`. A panel with nothing to offer stays hidden.
- **What is sent is short, and never a link.** ntfy and Telegram can read what they carry: `title` and `body` go out,
  `url` goes to the browser's notifications only. The app decides what to say, to whom and when.
- **Proofs.** ntfy: a topic nobody can guess, then a trial. Telegram: the person opens the app's bot by a link of their
  own, then a trial. Mail: a six-digit code, 15 minutes, five tries, two minutes between two codes and a few a day.
- **ntfy** needs no setting: `https://ntfy.sh`, another server by `HUB_NTFY=https://ntfy.example.org`, none by
  `HUB_NTFY=0`.
- **Telegram and the mailbox** are set in the page by the app's owner, at `http://localhost:<port>` only: the token or the
  password goes to the server once, is tried, then kept in `hub-<app>-telegram` and `hub-<app>-mail` in the kit's secrets
  store (one private file each, not encrypted, like the push key), never shown again. **One bot per app**: Telegram
  gives a bot's messages to one program only.
- **The store**: `ALERTS_MIGRATION`, the table `alert_ways`, the app's `migrations/0002_alerts.sql` in the template.
  `alerts.forget(user)` when a person leaves.
- **The page**: `mountAlerts("#alerts")` from `/kit/alerts.js`, with `/kit/panel.js` in the service worker's shell.
- Not on Workers yet: the mail needs node:tls. ntfy and Telegram alone would run there with ways read from its secrets.

**In an app already in service**: `kit-update <app> -Apply`; copy `ALERTS_MIGRATION` as the next migration; add the lines
above to the server, `<section id="alerts" hidden></section>` and `mountAlerts` to the page, and both files to the shell with
its version raised. An app with a table of its own (Coulisses) keeps it, or copies its rows with its own migration.

## The sign-in rate limit (`@hub/web-kit/server/limit`, ADR-043)

`buildServer` mounts `rateLimit()` on `/auth/*`: 20 writes (POST, PUT, PATCH, DELETE) a minute per client, then
`429 { error: "too many requests", retryAfter }` with `Retry-After`; each counted answer carries `RateLimit-Limit`,
`RateLimit-Remaining` and `RateLimit-Reset`. A page reading its session (GET) is not counted. `authLimit: { max: 5 }`
changes it, `authLimit: false` removes it (an app that limits its sign-in itself).

```ts
import { rateLimit } from "@hub/web-kit/server/limit";
routes.use("/api/invite/*", rateLimit({ max: 5, windowMs: 10 * 60_000, methods: "all" }));
```

The client is its address, loopback-aware: the server listens on 127.0.0.1 only, so a request whose peer is the
loopback came from this machine or through a local proxy or tunnel in front of it (Caddy, cloudflared); its client is
then the last `X-Forwarded-For` entry that is not the loopback, the one the proxy added (since 0.25.0
`CF-Connecting-IP` is not read there: a proxy that is not Cloudflare's passes on what the visitor wrote in it), else
the shared bucket `loopback`. A peer that is not the loopback is counted as it is, its headers ignored; on Workers,
`CF-Connecting-IP`. A header that is not an address is ignored. The counts live in the process's memory (at most
`maxKeys` clients, 10 000), so a restart forgets them; on Workers they are one isolate's, a first line only.

## Sign-in and access (`@hub/web-kit/accounts` and `/access`, ADR-2026-12-25-kit-access-piece)

Two pieces: `accounts` says who a person is, `access` what they may do in one space (a troupe, a household). An app may
take one without the other. Install the WebAuthn library in the app (`pnpm add @simplewebauthn/server`) and write the
app's migrations from `ACCOUNTS_MIGRATION` and `ACCESS_MIGRATION`.

```ts
import * as webauthn from "@simplewebauthn/server";
import { Accounts, passkeyAuth } from "@hub/web-kit/accounts";
import { callerOf, createAccess } from "@hub/web-kit/access";

const signIn = passkeyAuth(new Accounts(db), { origin, name: "Coulisses", cookie: "coulisses", lib: webauthn, invite });
app.route("/", signIn.routes);

const access = createAccess({ db });
// the space's own row and its first organiser, all or none
await db.batch([insertTroupe, ...access.foundWrites(troupeId, { id: newId(), userId, name })]);
const space = (c) => c.req.param("id");
app.use("/api/troupes/:id/*", access.guard({ user: signIn.currentUser, space }));
app.use("/api/troupes/:id/members/*", access.guard({ user: signIn.currentUser, space, role: "organiser" }));
// after the guard: callerOf(c.req.raw) is { via, space, role, member, userId }
```

| Role | May |
|---|---|
| `organiser` | everything in the space: its members and roles, its links, its end. Has an account; the last one cannot leave |
| `member` | read what the space shares, write what concerns them. With or without an account |
| `guest` | the one thing their sharing link opens |

- **A write to the app's own API** needs `signIn.sameOrigin(c)` too: the sign-in's routes check it themselves, the guard
  does not.
- **A personal link** (`drawPersonal(space, memberId)`) stands for a member and reaches their own lines only (`own: true`),
  even an organiser's. Drawing another ends it. **A sharing link** (`drawSharing(space, "callsheet:42")`) opens one thing.
- **A link's token is given once**, when it is drawn: only its SHA-256 is stored, so an app cannot show it again, only draw
  another. It ends after 30 days (`days`), or lasts until it is withdrawn (`days: null`: say so on the page).
  An app whose addresses take one form of token gives its own drawing (0.22.0): `createAccess({ db, newToken })`, at
  random, 128 bits at least.
- **`open(token)`** answers the caller, or null. The app checks that `opens` is the thing asked, or that the line is the
  member's (`mayActFor(caller, memberId)`).
- **`attach(token, userId)`** gives an account the member's place when they sign in with their link in hand: their history
  stays, the link ends. A second organiser joins so: added, invited by their link, signed in, then `setRole`.
- **A lost device**: an organiser calls `releaseAccount(space, memberId)`, then draws a personal link; the person signs up
  again and finds their place and history. A second passkey (`register()` while signed in) avoids it: from the device they
  still have, `signIn.removePasskey(id)` (0.22.0; `id` from `me().passkeys`) takes the lost one's off and signs the account
  out everywhere else. The last passkey is never taken off. `signIn.signOutElsewhere()` (0.24.0) ends the
  sessions of the other devices and keeps the passkeys. A sign-in or an added passkey under way on the lost device at that
  moment is refused (0.34.1): the check is in the same write as the session or the passkey.
- **The open sessions** (0.27.0, ADR-2026-12-25-kit-sessions-and-trace): `signIn.sessions()` lists them, `[{ id, device, createdAt,
  expiresAt, current }]`, and `signIn.closeSession(id)` ends one. `device` is known when the app keeps the trace.
- **The trace of sign-ins and refusals** (0.27.0), off by default: add `SIGN_IN_TRACE_MIGRATION` after
  `ACCOUNTS_MIGRATION`, then `new Accounts(db, { trace: true })` (or `createOpening({ trace: true })`). It notes a kind, a
  time, the account when it is known and the family of the device, never an address, a name or a code; 90 days, and the
  last 500 refusals. `GET /auth/events` gives a person their own; `accounts.events()` gives the app's owner all of them, for
  a page only the owner sees (`GET /api/opening/events` with the opening setting). Not noted: a 429, and a write that
  `buildServer` refused before the sign-in saw it.
- **On the page** (0.28.0, ADR-2026-12-25-kit-account-panel): `mountAccount("#account")` from `/kit/account.js` draws the
  passkeys with « Retirer », the devices signed in with « Déconnecter » and the last events; it answers `{ refresh }`, for the page that
  has just added a passkey. Nothing shows to somebody signed out or offline. Its words say neither « tu » nor « vous »
  (`text: SAYS_PASSKEY` for a page that says « passkey »); `button` is the class of the page's buttons.
  In the service worker's shell: `/kit/account.js`, `/kit/panel.js`, `/kit/passkey.js`.
- **The cookies' names** (0.27.0): behind HTTPS they start with `__Host-`, so no neighbour address can plant one. Taking
  0.27.0 asks each person who came by HTTPS to sign in once more. Apps on one host name still receive each other's cookies,
  whatever their port: give each app its own prefix, and its own host name where you can.
- **What the page says when it fails** (0.22.0): each error of `createSignIn()` has a message to show as it is, in French
  or in your `texts` (`PASSKEY_TEXTS`; `PASSKEY_TEXTS_TU` for an app that says « tu », 0.32.0; `saysPasskey(...)`
  of either for a page that says « passkey », 0.33.0), whether the server, the
  device or the network refused. `passkeyAdvice()` is the
  sentence to show before a try, or null: a link opened inside Instagram or Facebook often has no passkeys.
- **A managed profile** is a member with no account, held by another (`heldBy`): a child by a parent.
- **A refusal** is an `AccessRefused` with a `code`: `last-organiser`, `no-account`, `already-member`, `taken`, `unknown`.
- **The host's operator is no role**: nothing here gives them a space.

### A common account, if the person wants one (`@hub/web-kit/accounts/common`, ADR-2026-12-25-kit-common-account)

An app keeps its own accounts, with or without the hub. Its host may also name a provider of common accounts (any OpenID
Connect issuer), and each person then chooses to join theirs or not. Linking an app to the hub never turns it on.

Install the library (`pnpm add oauth4webapi`), add `COMMON_ACCOUNT_MIGRATION` after `ACCOUNTS_MIGRATION`, then:

```ts
import * as oauth from "oauth4webapi";
import { commonAccount } from "@hub/web-kit/accounts/common";

// provider() is read at each request: { issuer, clientId, clientSecret?, name }, or null for none
const common = commonAccount(accounts, signIn, { db, lib: oauth, provider: () => settings.commonAccount });
app.route("/", common.routes);
```

- **The account stays the app's**: the same id, data and roles before, during and after. Joining adds a row, leaving takes
  it away.
- **Three purposes**: `join` (signed in here), `sign-in`, `sign-up` (the host's `invite` is asked as for a passkey). A
  common account nobody joined answers `unknown` and makes nothing: the page offers to sign up, or to sign in with the
  passkey and join.
- **Leaving needs a passkey of this app** (409 without one): offer `register()` first, while signed in.
- **Before turning it off for everybody**, `withoutOwnKey()` names those it would shut out.
- **Two accounts are never merged**, and a name or an e-mail never links one.
- **Declare to the provider** the return address `<origin>/auth/common/callback`. A provider over `http` is taken on this
  computer alone.
- **A service worker** must let `/auth/` through to the network.

### Opening the app to others while it runs (`@hub/web-kit/opening`, ADR-2026-12-25-kit-opening-setting)

An app made for one person answers this computer alone, with no sign-in. A setting opens it, and closes it, with no restart:

| Level | Who reaches it | Sign-in |
|---|---|---|
| `me` (at first) | this computer | none |
| `private` | also an https address of one's own private network (Tailscale) | everybody, on this computer too |
| `internet` | also a public https address (a tunnel, a proxy) | the same |

Add `ACCOUNTS_MIGRATION`, then `OPENING_MIGRATION`, and `@simplewebauthn/server`, then:

```ts
import * as webauthn from "@simplewebauthn/server";
import { createOpening } from "@hub/web-kit/opening";

const opening = createOpening({ db, port, name: "Garde-manger", cookie: "garde-manger", lib: webauthn });
app.route("/", opening.routes);
app.use("/api/*", opening.guard);          // before the app's own routes; leave /api/health before it
buildServer({ routes: app, port, webRoot, admit: opening.admit });   // in place of allowedHosts
// opening.userOf(c): "local" while closed, the signed-in person when opened
// createPush and createAi take the request alone: userOf: opening.personOf (0.25.1), their routes after the guard
```

- **The kit opens no network door.** The server still listens on 127.0.0.1. The owner sets up what carries the address to
  it (`tailscale serve`, a tunnel); it must keep the `Host` it was asked and add the usual `X-Forwarded-For`. `private` and
  `internet` differ by what the owner sets up there: the app cannot see which it is, and asks the same of everybody.
- **The owner's account takes the data already there**: its id is the one the app writes today (`localUser`, `"local"` by
  default; `kit.json` `alone.user` says the same to the command below). Opening for the first time asks their name.
- **`set()` answers a `link`**, the owner's way in at the new address (ten minutes, one use): follow it there, then offer
  `register()`. The page that opened the app goes on, signed in (0.25.1); a passkey cannot be made at `127.0.0.1`.
- **People come by invitation**: `invite(name)` answers a link, seven days, one use, shown once. The page calls `enter()` at
  load, then offers `register()` when `passkeys` is 0. Show `passkeyAdvice()` before `enter()`: a browser inside another app would
  use the link up. `inviteAgain(id)` is for a lost phone. Nobody signs up alone.
- **Whether the people see the same data** is the app's: a household's app shares it all; another filters by `userOf(c)`, or
  takes `access` for groups and roles. **Only the owner** changes the setting; that is no role in a group.
- **Closing** cuts the address at the next request and ends the invitations; accounts, passkeys and data stay.
- **Another address** makes the former passkeys useless (a passkey belongs to a name): each person needs `inviteAgain`.
- **A common account** goes in `more`: `(signIn, accounts) => commonAccount(accounts, signIn, { … }).routes`.
- **A service worker** must let `/auth/` through, and the page must not keep what `/api/` answered after a 401.

From the computer, without the page, the app running or not: `node tools/app.mjs access` (next section). `open` gives its
window a key, so the holder of the computer always comes in, even with every passkey lost. Opened from the hub's own
tile, the page asks who one is once the session has ended (30 days): open it by its own icon then.

### In an app already in service

It has accounts, one organiser per space and links in clear. The names below are Coulisses'.

1. **Stop the app and copy its database**: the copy is the last way back.
2. **Accounts: no migration** when the tables are the copied code's (Radar: `sessions: "sessions"`). Keep the same `origin`
   and the same `cookie` prefix: passkeys and open sessions go on.
3. **One new migration, additive**: `ACCESS_MIGRATION`, then the people. A member keeps their id.

   ```sql
   INSERT INTO memberships (id, space, user_id, role, name, created_at)
     SELECT lower(hex(randomblob(12))), t.id, t.owner_id, 'organiser', u.display_name, t.created_at
     FROM troupes t JOIN users u ON u.id = t.owner_id;
   INSERT INTO memberships (id, space, role, name, created_at)
     SELECT id, troupe_id, 'member', name, created_at FROM members;
   ```

   A space with no owner yet (made on its owner's PC) gets its organiser by `found`, in `onNewUser`.
4. **The links already sent** go on working at the same address: at each start, after the migrations, call
   `adoptPersonal(space, [{ memberId, token }], { days })` for each space, from the old column. `days: null` leaves them
   without an end, as they were; a number ends them that many days after the first start, so tell people. Repeating it is
   safe: a link withdrawn since stays withdrawn.
5. **The code**: read `of`, `spacesOf` and `guard` instead of `owner_id`; find a member by `open` instead of their token; add,
   rename and remove a member in both places; draw a link on the page instead of showing it.
6. **The way back**, while the old columns are there: put the former version back, started with `HUB_NEWER_STORE=accept`
   (since 0.36.2 a version older than its store refuses it); it ignores the new tables. It does not
   know what was done since (a second organiser, a new link), and **a link withdrawn since opens again**, as the old column
   still holds it. Otherwise restore the copy.
7. **Later**, when the former version will not come back: one release stops calling `adoptPersonal` and its migration puts
   random texts in the old column (`lower(hex(randomblob(16)))`: it is `NOT NULL UNIQUE`). Until then the links are still in
   clear in the store.

## The ingest contract (`@hub/web-kit/ingest`, ADR-046)

An app that reads outside sources (Radar's feeds) runs one ingestor wherever it is packaged: a CLI on the PC, a
Workers cron, a runner on another host. The runner asks a **sink** for the sources due, checks each with the app's own
code, and reports what it found; the sink is the app's store itself, or its ingest API over HTTP.

```ts
import { httpSink, ingestRoutes, runIngest } from "@hub/web-kit/ingest";

// the runner: the app's check of one source, and the report of a failed one (its cursor kept, its error recorded)
const r = await runIngest({ sink: sources.sink(), limit: 50, check: (s) => checkSource(s, adapters),
  failed: (s, error) => ({ sourceId: s.id, entries: [], cursor: s.cursor, error }) });
// the API the store serves to a runner elsewhere, behind the host's token (none: 404)
routes.route("/", ingestRoutes({ token: env.RADAR_INGEST_TOKEN, due: (n) => sources.due(n), report: (rep) => sources.report(rep), parse: parseReport }));
// a runner on another host: the API as its sink
const sink = httpSink("https://radar.example.org", process.env.RADAR_INGEST_TOKEN!);
```

- **The runner** checks the sources in turn; a check that throws is the source's failure, reported with `failed`
  (the store backs it off) and listed in the result (`{ checked, added, failed }`); a report the sink refuses stops
  the run, which the next one retries.
- **The routes**: `GET /ingest/due?limit=N` (1 to 500, 100 by default) and `POST /ingest/report`, each with
  `Authorization: Bearer <token>`; no token configured: 404 (the API is off); a missing or wrong one: 401, compared in
  constant time (`sameToken`, SHA-256 on WebCrypto); a body that is not JSON: 400 `{ error, field: "body" }`.
  `prefix` moves them.
- **Outside data is never an instruction**: the app's `parse` checks every report (sizes, kinds, URLs) and sets what
  it decides itself (Radar's priority from the entry's kind) before its store takes it; it throws on a bad one, and the
  app's error handler answers the 400.
- **The store's side**: a report's writes go in one `batch` (all or none), so a failure halfway leaves no item
  without its source's cursor moved.
- The token is the host's secret (a manifest's `secrets`, ADR-043; `wrangler secret` on Workers), never in git.

## The app's own collection, or the ETL's (`@hub/web-kit/feeds`, ADR-2026-12-26-kit-feeds)

An app that needs outside data keeps its own collection. A setting may hand it to Aqueduc (the Grand ETL); the app then reads what
the ETL wrote in the common folder, and collects itself whatever that lacks.

```ts
import { collect, collectMode, dataRoot, readFeed } from "@hub/web-kit/feeds";

const got = await collect({
  mode: collectMode(process.env.GARDEN_COLLECT),               // "own" (nothing set) or "delegated"; another word throws
  keys: ["EUR/USD"],
  read: () => readFeed({ root: dataRoot(), topic: "marche/cours", maxAgeMs: 36 * 3600_000 }),
  keyOf: (r) => r.ref ?? r.entity_id,                            // `ref`: the reference of the wants a record answers
  valueOf: (r) => (typeof r.price === "number" ? r.price : null),   // null: not usable here, the app collects it
  own: (keys) => fetchRates(keys),                             // for the keys left alone; not called when none is
});
got.items;      // key -> { by: "etl" | "own", value }
got.fallback;   // null, or { why, detail, keys }: show it, or a silent ETL goes unseen
```

- **The common folder** is where `HUB_DATA` says (a full path). Not set: the app collects itself (`no-root`).
- **The files**: `<root>/etl/shared/open/<topic>.json` and `.../shared/personal/<topic>.json`, one format
  (`contracts/schemas/feed-1.schema.json`, its examples in `contracts/fixtures/feeds/`), so an app in another language reads
  them too. Each is written whole, and readable by its owner alone.
- **The right of use** is by folder: `open`, anyone's use; `personal`, its owner's alone. `purpose: "business"` opens the open
  folder and no other, and leaves out a record there that does not say `open` itself. A record that says nothing is personal.
- **Why the app falls back**: `no-root`, `missing`, `stale` (older than `maxAgeMs`), `ahead` (dated more than 5 minutes
  ahead), `newer-format`, `invalid`, or `item-missing` (the feed answers, without that key). A bad record is left out alone.
- **What the app wants**: `writeWants(root, "garden", "marche/cours", ["EUR/USD"])` says it to the ETL in the app's own folder.
  Public references alone: never a quantity, an amount or a note.
- The ETL's side is `writeFeed({ root, topic, records })`, for a writer in TypeScript.

## An app without the hub (`@hub/web-kit/alone`, ADR-2026-12-25-kit-alone)

The app declares its port and its store in `kit.json`: `"alone": { "port": 8830, "store": "data/app.db" }`. Its
`tools/app.mjs` (the web template's) hands the command line to `runAlone`:

| Command | What |
|---|---|
| `status` | the version, alone or linked, running or not, the copies of the data |
| `open` | the day's copy of the data, the server started when it does not answer, the page in a window (`--no-window`: the server alone). Linked, the hub opens it, with its bus; if the hub cannot, the app opens alone and says so |
| `stop` | stops the server this folder started, or asks the linked hub to |
| `restore [<copy>]` | the plan: the copy checked and what it holds; `--apply` puts it where the app lives (0.37.0). The app must start on it, or the former data return; what it replaces is kept aside |
| `place` | where the app lives, and the move: « Where an app lives » below (0.37.0) |
| `copy` | a checked copy of the store, now, in the brain's `app-copies/<app>/`, outside the app's folder (0.38.0; the ones made before stay in `data/backups/`, still read). Every 28 days the newest is restored apart to prove it, and `status` says when (`--daily`: the day's, unless it is made; the app on Cloudflare: its data brought here). The copies are their owner's alone (0700, 0600; since 0.27.5, each command closes the older ones too); under Windows they have the rights of the folder the app is in |
| `update` | what the published `main` brings; `--apply` copies the data, takes it, builds, starts it and asks for its health. Any failure brings back the former code and the former data |
| `uninstall` | (0.38.0) the plan; `--apply` takes the folder, the icons and the line in Windows' list of apps off, and keeps the data in the brain's `app-data-kept/<app>/`: installed again, `restore <that folder>` gives it back. `--erase-data <app>` erases the data and its copies too. Refused when the folder holds work of yours (a change, a commit never sent) |
| `link --hub <folder>` | the plan; `--apply` declares this folder to the hub (`hub.ps1 config`), which then leaves its updates to this command. Refused when the hub opens the app from another folder, whose data is its own, or has no machine file for this computer yet: the refusal names the file to write |
| `unlink` | the plan; `--apply` takes the folder off the hub |
| `access` | who can reach the app, and the people let in (0.24.0). `access private --at https://<name> [--name <you>]` or `access internet …`: the plan; `--apply` opens it and gives the owner's way in. `access me --apply` closes it at once. `access key`: another way in for the owner |

Neither `link` nor `unlink` moves the data. Copies are kept 14 days, the newest always. Only the store is copied: files
an app keeps beside it (photos) are not. An update is refused when the code was changed in the folder, when it is not on
the branch the repo publishes, or when something still answers on the port. `data/update.json` is there while an update runs: if the computer
stops in the middle, the next command goes back first. Exit codes: 0 done, 1 failed, 2 refused with nothing changed.

### Where an app lives (0.37.0, ADR-2026-12-26-kit-place)

| `place` | The app and its data | What stays yours to do |
|---|---|---|
| `network --at https://<name>` | on this computer, reached from your private network (`access private`) | what carries the address here (Tailscale) |
| `cloudflare --at https://<name>` | a Worker and a D1 database on your account | `wrangler login` once; a domain on that account, or a `*.workers.dev` name |
| `server --at https://<name>` | on a Linux server with systemd and Node 24 | carry the folder it prepares, run its `install.sh`, give its `Caddyfile` to your web server |
| `here` | back on this computer, the address closed first; from a server, `--from <its last copy>` | delete there what is left |

Each is a plan; `--apply` does it, `--name <you>` makes your account the first time. `place cloudflare … --rehearse` does it all on
this computer with no account. `install.ps1 -Alone -Apply -Place <one of them> -At https://<name> -Name <you>` asks it at the installation.
The new version of an app that lives elsewhere: `update --apply` here, then `place cloudflare|server --apply`.

An app takes it when it has:

- **the opening setting** (above): without a sign-in, whoever has the address would read everything, and `place` refuses;
- **its data in the store alone**: files beside it would stay behind, and `place` refuses, naming them;
- for Cloudflare, **`src/worker.ts`**: `trial/place/app/src/worker.ts` is the whole of it. It asks `opening.admit` before
  anything, so the app answers nobody once closed, and gives the page by `env.ASSETS`. The address is in `<APP>_ORIGIN`.

**Give each app a name of its own**: a passkey belongs to the name, so two apps at one name share it, and a move to
another name asks each person for a new one.

`pnpm trial:windows <an empty folder>` tries an app's whole life on a real Windows account: installed, opened by its icon, updated,
a broken version, taken off, installed again. `pnpm trial:place` proves the places on invented data: here, then on Cloudflare's local runtime. `trial/place/server.sh` goes on with
the folder it makes, on a throwaway Linux.

### A version that is out, said in the page (0.41.0, ADR-2026-12-26-kit-update-notice)

The app looks for a new version when it starts and then once a day. Its page says so in a band, with what is new, « Mettre à
jour et relancer » and « Plus tard » (a day). The click runs `update --apply` above in a process of its own; the page
waits, loads itself again, then says « C'est à jour » or « L'ancienne version est revenue » and why. The web template has it. In
an app already in service, after `kit-update`:

```ts
// src/node/server.ts: root is the app's folder, port the one it listens on
import { createUpdate } from "@hub/web-kit/update/node";
const update = createUpdate({ root: REPO, port });
routes.route("/", update.routes);            // after the guard, in an app opened to others
startServer({ fetch: server.fetch, port }, () => { update.start(); });
```

```js
// the page; into: a place of its own when the top of the body is not one
import("/kit/update.js").then(({ mountUpdate }) => mountUpdate({ app: "Garden" })).catch(() => undefined);
```

Add `/kit/update.js` and `/kit/panel.js` to the shell of `web/sw.js`, and raise its `VERSION`. The app needs `/kit` served,
`tools/app.mjs` and the `alone` section of `kit.json`; nothing is added to `kit.json`.

- **Nothing is taken without a click**, and only from the page open on this computer: a loopback Host, no proxy, the page's
  own Origin, a JSON body. A phone sees the announcement and no button. The version taken is the one that was shown.
- **One owner**: an app the hub starts (`HUB_ROOT`) or is linked to looks for nothing and shows nothing.
- **The button needs a server that `tools/app.mjs open` started** (the app's icon): the update stops no other.
- The news are the titles of the published commits. `data/update-asked.json` says how the last one went, `data/update.log`
  what it printed.

### An app that does not commit its kit (0.22.1, ADR-2026-12-25-kit-alone-installed)

A public app (`"files": "installed"`, ADR-099) takes its kit itself, at the commit its `kit.json` names:

```json
"kit_version": "0.47.1",
"kit_commit": "<the kit's commit, 40 digits>",
"alone": { "port": 8840, "name": "Patrimoine", "python": ["live"], "folder": { "env": "PATRIMOINE_DATA", "app_data": "patrimoine" } }
```

```powershell
node setup.mjs --kit <the kit's folder or git address>            # the plan
node setup.mjs --kit <the kit's folder or git address> --apply    # lays it, then install.ps1 -Alone -Apply
```

- `setup.mjs` is the app's own, committed: copy Budget's. `name` fills the kit's `{name}`. `folder` is data outside the app's
  folder, where `env` says, else in the brain's `app-data/<app_data>`. `python` (`true`, or the extras it needs)
  keeps a `.venv` with what `pyproject.toml` asks for, marked `.venv/.hub-pyproject.sha256`.
- `update` takes the app and the kit it names together, and goes back with both. `data/kit.json` holds the kit's address.
- **To raise the kit**: `hub.ps1 adopt <app> -Root <worktree> -Apply` writes `.gitignore`'s kit block; then set `kit_version` and
  `kit_commit` to a commit of the hub's `main`. A file the block misses is refused at the installation: nothing is laid.
- A folder the hub laid takes `setup.mjs` once. Its files changed since go to `data/kit-replaced/`.

An app already in service takes it with `kit-update`, then by hand: `kit.json` (`alone`), `tools/app.mjs` and the
template's `install.ps1` (`-Alone`).

### Trying the sign-in on a phone

```powershell
cd kit\web
pnpm install
pnpm trial         # a temporary https address and its QR code; Ctrl+C ends it and erases everything
```

The phone needs https: `pnpm trial` opens a Cloudflare quick tunnel (`cloudflared` installed, no account), whose address
changes each time. `-- --origin https://...  --port N` uses an address that already leads here, `-- --local` this machine's
own browser. The page (`trial/`, never copied into an app) has three buttons on made-up data in memory: a passkey made, a
sign-in, a lost phone; it also checks that a used link and an ended one open nothing. The result shows in the terminal.
While it runs, anyone who has the whole address can use this trial, and nothing else of the machine.

## A read never writes (`readsThatWrite`, 0.28.0)

A page of another site cannot send the app a write, but it can make a browser send a read. An app's test calls them all:

```ts
import { readsThatWrite, watchWrites } from "@hub/web-kit/testing";

const watch = watchWrites(sqliteDb(memoryDb(MIGRATIONS)));
const app = createGarden({ db: watch.db });
expect(await readsThatWrite(app, watch, (path) => app.request(path.replace(":id", plant.id)))).toEqual({});
```

What is due goes by the server's own round, not by whoever opens a page.

## Changing it (in hub-apps)

```powershell
cd kit\web
pnpm install
pnpm test          # vitest
pnpm coverage      # @vitest/coverage-v8, thresholds in vitest.config.ts
pnpm typecheck
```

A change raises `version` in `package.json` (a fix: patch; a new export: minor; a changed signature: major), gets a
CHANGELOG line in the hub, and reaches the apps by `hub.ps1 kit-update -All -Apply`.
