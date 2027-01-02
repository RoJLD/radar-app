# @hub/web-kit

The hub kit's shared web code (ADR-017): the store and the server that Radar built and Plantes copied, written once
here and copied into each web app, since 0.2.0 the server side of the AI entry (ADR-027), and since 0.3.0 the page's
offline outbox (ADR-028), since 0.4.0 the devkit's backlog route (ADR-032), since 0.5.0 Web Push (ADR-038), since 0.6.0 the sign-in routes' rate limit (ADR-043), since 0.7.0 the ingest contract (ADR-046), since 0.8.0 the artifact faces' fixture and masking (ADR-059), since 0.9.0 the outbox's state for the kit's status chip (ADR-084), since 0.10.0 the app's switch to stay on (ADR-2026-12-16-keep-on-switch), since 0.11.0 the switch between hubs (ADR-2026-12-20-hubs-way-back), since 0.12.0 the page's last reads (ADR-2026-12-23-page-first-reads), since 0.13.0 whose writes the outbox holds (ADR-2026-12-24-outbox-owner), since 0.14.0 Lieux, the places the apps share (ADR-2026-12-25-lieux-place-format), since 0.15.0 the sign-in by passkey and the access to a space (ADR-2026-12-25-kit-access-piece), since 0.16.0 an app that lives without the hub (ADR-2026-12-25-kit-alone), since 0.20.0 the refusal of a write another site's page sent (ADR-2026-12-25-kit-writes-same-site), since 0.25.0 a request's largest size and HTTPS only (ADR-2026-12-25-kit-small-guards), and since 0.24.0 the setting that opens an app to others while it runs (ADR-2026-12-25-kit-opening-setting), and since 0.26.0 the other ways to tell someone and the choice of an AI provider (ADR-2026-12-25-kit-alerts-and-ai-choice). TypeScript sources, compiled by the app's own tools (tsx, vitest, tsc, wrangler),
and the page's modules in plain JavaScript (`src/client`).

> **Outside the hub.** This reference was written beside the hub, a private launcher that installs and updates its
> owner's apps. Where it says `hub.ps1`, the hub or the brain, read « optional, and not published »: the modules work
> without them. `ADR-…` names a design note that is not published either.

**Do not edit a copy.** An app's `vendor/hub-web-kit/` is written by `create.mjs`, with its stamp
`hub-web-kit.stamp.json`. A change goes into `kit/web`, then `node create.mjs --update <app folder>` brings it.

### What an update can ask of the app

- **From before 0.25.0: a request larger than 32 MiB is now refused** with 413, « body too large », before any route sees
  it. An app that takes larger files gives its own limit, in bytes, with some room above its largest file:
  `buildServer({ ..., bodyMax: 50_000_000 })` (or `workerEntry`) for files of 45 MB. Theatre does it. A file sent as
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
- **From before 0.53.1: one line in each of the app's `tests/push.test.ts` and `tests/alerts.test.ts`**, as in the
  template. They compared the app's migration with the kit's text letter for letter, and a comment of that text has
  changed. They now compare the statements alone. Do not edit the migration: one that went out never changes. An app that
  also has `tests/records.test.ts` or `tests/files.test.ts` changes the same line there, where it compares a migration with
  `RECORDS_MIGRATION` or `FILES_MIGRATION`.
- **From before 0.56.3, for an app with a `tests/pages.test.ts`: its `vitest.config.ts`** takes the template's two `projects` in
  the place of its own `include` (both together run the tests twice), so that
  the pages are tried once the other tests are over. Together they slowed each other past their limits on a busy Windows machine,
  and a test that writes in `data/` stopped the pages' one. Try the pages' parts one after the other too, not at once.
- **From before 0.55.2, if you want it: one line in the `scripts` of the app's `package.json`**,
  `"texts": "node vendor/hub-web-kit/src/slop/slop.mjs"`, as in the template. `pnpm texts` then checks the app's texts.
- **From before 0.62.0, for an app with a `tests/pages.test.ts`: `phone: true` in its `probeApp`**, as in the template, once
  its pages fit a phone. Until then the test passes and its output says, page by page, what does not: a text squeezed, a
  block past the edge, a control too small for a finger.
- **From before 0.67.0, for a hub, if you want it: its own copy of the server goes.** Take `src/app.ts`,
  `src/node/server.ts`, `tools/demo.ts`, `tests/app.test.ts`, `tests/hub.test.ts` and `tests/pages.test.ts` as in
  `kit/template-hub`, put back `search: true` and your own routes, and remove `src/node/serve.ts`. Nothing changes for one that keeps it.
- **From before 0.70.0, for an app with a page: `pnpm texts` fails while the page wears the kit's own blue and grey.** Add
  `"look": "node vendor/hub-web-kit/src/look/look.mjs"` to the `scripts` of its `package.json`, then
  `pnpm look --colour "#b4532a"` with a colour of its subject, `pnpm icons`, and a higher `VERSION` in `web/sw.js`. An app
  whose `web/look.css` sets its own `--ui-accent` has nothing to do. To have the CI ask too, add the template's step `pnpm texts`.

## What it holds

| Import | What |
|---|---|
| `@hub/web-kit/store` | `SqlDb` (`all`, `first`, `run`, `batch`), `Statement`, `d1Db(d1)`: one store over D1 and SQLite; `batch` applies its writes all or none. No Node import (Workers) |
| `@hub/web-kit/store/sqlite` | `openSqlite(path)` (foreign keys, WAL), `migrate(db, dir)` (the app's `migrations/*.sql` in name order, each in a transaction, recorded in `_migrations`; since 0.36.2 a store a newer version of the app has migrated is refused, `NewerStoreError`, no data changed; the same files as `wrangler d1 migrations apply`), `sqliteDb(db)` |
| `@hub/web-kit/server` | the page's guards on any host: `DEFAULT_CSP`, `cspWith({ "img-src": ["blob:"] })`, `setSecurityHeaders`, `setHsts` (0.25.0), `API_PREFIXES`, `originFrom(raw, name)` (an origin, nothing after it), `hostOf(origin)` |
| `@hub/web-kit/server/node` | `buildServer({ routes, port, webRoot, mounts, allowedHosts, admit, csp, apiPrefixes, spaFallback, authLimit, bodyMax })` (since 0.6.0 `/auth/*` rate limited by default; since 0.24.0 `admit(request)` decides the hosts, for an app opened while it runs), `startServer({ fetch, port })` (127.0.0.1 only; since 0.57.0 with an https door beside it when the computer holds a certificate for its private network), `portFrom(argv, env, { envVar, fallback, name })`, `hostAllowed` |
| `@hub/web-kit/server/limit` | the rate limit (0.6.0, ADR-043): `rateLimit({ windowMs, max, methods, key, maxKeys, now })`, `clientAddress(c)` (loopback-aware), `clientBlock(address)` (since 0.66.0, an IPv6 address's /64), `isLoopback`, `peerAddress`; also exported by `./server/node`. No Node import (Workers) |
| `@hub/web-kit/server/writes` | a write comes from the app's own page (0.20.0, ADR-2026-12-25-kit-writes-same-site): `writeAllowed(request)`, `FOREIGN_WRITE`; `buildServer` and `workerEntry` ask it before every route, nothing to turn on; also exported by `./server/node`. No Node import (Workers) |
| `@hub/web-kit/server/body` | the largest body of a request (0.25.0, ADR-2026-12-25-kit-small-guards): `BODY_MAX` (32 MiB), `TOO_LARGE`, `withinBody(request, max)`; `buildServer` and `workerEntry` ask it before every route and answer 413 past it, `bodyMax` changes it. No Node import (Workers) |
| `@hub/web-kit/server/worker` | `workerEntry({ originVar, binding, create, scheduled })`: the Cloudflare Workers module over D1 |
| `@hub/web-kit/accounts` | the sign-in by passkey (0.15.0, ADR-2026-12-25-kit-access-piece): `ACCOUNTS_MIGRATION`, `SIGN_IN_TRACE_MIGRATION` (0.27.0), `new Accounts(db, { sessions, trace })`, `passkeyAuth(accounts, { origin, name, cookie, lib, invite, onNewUser, texts })` (`routes`: `/auth/*`; `currentUser(c)`, `sameOrigin(c)`, `forget(c)`), `SIGN_IN_TEXTS`, `sha256`, `randomToken`. No Node import (Workers) |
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
| `@hub/web-kit/dev/node` | the devkit's backlog route (0.4.0, ADR-032): `devRoutes({ project, items, root, docs, command, timeoutMs, cacheMs })` answers `GET /api/hub/dev`; `devRequestAllowed(request)`, `itemsOf`, `waitingOf`, `docsOf`, `DEV_PATH`. Node only (it spawns the brain) |
| `@hub/web-kit/hub/node` | the app's switch « Laisser allumée » (0.10.0, ADR-2026-12-16-keep-on-switch): `hubRoutes({ app, env, timeoutMs })` answers `GET` and `POST /api/hub/keep`; `hubRequestAllowed(request, write)`, `KEEP_PATH`. The machine file is read where the hub's `data-dir.local` says (0.69.2). Node only (it runs `hub.ps1 keep`) |
| `@hub/web-kit/hub/switch` | the switch between hubs (0.11.0, ADR-2026-12-20-hubs-way-back): `switchRoutes({ env, timeoutMs, probeMs })` answers `GET /api/hub/hubs` (and `?state=1`) and `POST /api/hub/open`; `HUB_PLACE`, `HUBS_PATH`, `OPEN_PATH`. Node only (it runs `hub.ps1 hubs` and `open`) |
| `@hub/web-kit/hub/card` | a hub's card (0.43.1, ADR-2026-12-26-hub-card): `cardRoutes({ id, label, module, version, kitVersion, search, now })` answers `GET /api/hub/card`, the document hub-card-1; `cardWords(doc)`, what a menu says of it |
| `@hub/web-kit/hub/reads` | what a hub shows of other programs (0.43.1, ADR-2026-12-26-hub-reads): `createHubReads({ reads, dir, now, log })`, `hubReadRoutes(reads)` answers `GET /api/reads/<name>` and `POST /api/reads/<name>/again`; `jsonCommand(command, args)`, `hubCommand(args)`, `brainCommand(args, { app })` (0.67.0), `ReadFailure`; `isRow`, `textOf`, `numberOf`, `listOf`, `rowsOf` to cut an answer down. Node only |
| `@hub/web-kit/hub/serve` | a hub's own server (0.67.0, below): `startHub(about, reads, { envVar, fallback })`, `hubServer(options)`, `appRoot(import.meta.url)`. Node only |
| `@hub/web-kit/hub/demo` | the same hub on invented data (0.67.0, below): `startDemo(about, reads, invented, { envVar, fallback })`, `inventedReads(reads, invented)`, `DEMO_READY`. Node only |
| `@hub/web-kit/hub/files` | a hub's reads of JSON files in a folder of this machine (0.67.0, below): `dataFile(places)`, `dataFiles(places)`. Node only |
| `@hub/web-kit/client/hub-page` | the page of a hub (0.43.1, the same ADR), served under `/kit/hub-page.js` with `/kit/hub-page.css`: `mountPanels({ hub, draw })`, `createList(options)`, `figures`, `facts`, `link`, `el`, `day`, `count`, `stateOf` |
| `@hub/web-kit/client/hubs` | the page's way back (0.11.0), served under `/kit/hubs.js`: `openHub(place)` answers `""`, or why Hub d'apps did not open; `hubMenu(button, { current })` (0.43.1, ADR-2026-12-26-hub-template): the hub's name in its bar opens the menu of hubs, loaded at the first click |
| `@hub/web-kit/push` | Web Push's server side (0.5.0, ADR-038): `createPush({ db, publicKey, send, offReason, userOf, accept, testMessage })` (`routes`: `GET /api/push`, `POST /api/push/subscribe`, `/unsubscribe`, `/test`; `notify(user, message)`; `store`), `PUSH_MIGRATION`, `pushStore(db)`, `isPushEndpoint`, `validKeys`, `targetOf`, `pushWriteAllowed`, `PUSH_DOMAINS`, `MAX_DEVICES`. No Node import (Workers) |
| `@hub/web-kit/push/node` | the sender and the keys (0.5.0): `nodeSender(vapid, { fetch, accept, ttl })`, `encrypt` (RFC 8291), `vapidAuthorization` (RFC 8292), `vapidFrom`, `newVapidKeys` (the private key always on its 32 bytes since 0.13.0: `vapidKeysOf(ecdh)`, `scalar32(key)`; `vapidFrom` reads a shorter one an earlier kit wrote), `secretPath(name)`, `readPushConfig(root)`, `loadPushKeys(root)`, `writeVapidKeys(root, { replace })`. Node only |
| `@hub/web-kit/reminders` | one message a day to each person, at their hour (0.34.0, ADR-2026-12-25-kit-reminders): `createReminders({ name, members, message, handled, devices, send, alerts, now, log })` gives `run()` (one pass), `start(everyMs)` (a pass now, then every 15 minutes, never two at once; answers the stop) and `toDevices(user, message)` (the page's try). The app says who may be reminded and what is due, and keeps its own tables: nothing to migrate. A device that is gone is forgotten; a day where nobody was reached is tried again at the next pass. Also `timeIn`, `dayIn`, `reminderDue` |
| `@hub/web-kit/client/push` | the page's push helper (0.5.0), served under `/kit/push.js`: `pushSupported`, `permission`, `pushState`, `currentSubscription`, `subscribe({ label })`, `unsubscribe`, `sendTest`, `PushError` |
| `@hub/web-kit/alerts` | the other ways to tell someone (0.26.0, ADR-2026-12-25-kit-alerts-and-ai-choice, below): `createAlerts({ db, app, ways, push, userOf, texts, onFailure })` (`routes`: `GET /api/alerts`, `POST /api/alerts/start`, `/confirm`, `/test`, `/stop`; `tell(user, message)`, `view(user)`, `forget(user)`), `ALERTS_MIGRATION`, `WAYS`. No Node import |
| `@hub/web-kit/alerts/node` | what this machine can send with, and the owner's setting of it (0.26.0): `loadWays({ app, env, names })`, `waysSetup({ app, ways })` (`/api/alerts/setup`, on this PC only), `mailer(box)` (SMTP on node:tls). Node only |
| `@hub/web-kit/secrets/node` | one private file per secret, where the kit already keeps its keys (0.26.0): `fileSecrets({ env, home })` (`read`, `keep`, `forget`, `file`). Works without the brain. Node only |
| `@hub/web-kit/client/alerts` | the page's side of the alerts (0.26.0), served under `/kit/alerts.js`: `mountAlerts(el, { app, text, base, setup })`, `ALERT_TEXT` |
| `@hub/web-kit/client/ai-choice` | the page's side of the choice of an AI (0.26.0), served under `/kit/ai-choice.js`: `mountAiChoice(el, { app, text, base, onChange })`, `AI_TEXT` |
| `@hub/web-kit/ingest` | the ingest contract (0.7.0, ADR-046), Radar's made generic: `runIngest({ sink, check, failed, limit })`, `Sink` (`due`, `report`), `httpSink(apiBase, token, { fetch, prefix, timeoutMs })`, `ingestRoutes({ token, due, report, parse, prefix })` (`GET /ingest/due`, `POST /ingest/report`, a bearer token), `sameToken`, `bearerOf`, `dueLimit`. No Node import (Workers) |
| `@hub/web-kit/feeds` | the app's own collection or Aqueduc's (the Grand ETL), as its setting says (0.36.0, ADR-2026-12-26-kit-feeds, below): `collectMode(raw)`, `collect({ mode, keys, read, keyOf, valueOf, own })`, `readFeed({ root, topic, maxAgeMs, purpose })`, `writeFeed`, `writeWants`, `dataRoot(env)`. Node only (it reads files) |
| `@hub/web-kit/feeds/pages` | the pages Aqueduc read on a listed site (0.58.0, ADR-2026-12-28-kit-collected-pages, below): `readPages({ root, site, maxAgeMs, purpose })`, `readCollected({ root, record })`, `ended(record)`. Node only |
| `@hub/web-kit/feeds/vehicles` | the characteristics of a model of vehicle, from open sources through Aqueduc (0.64.0, ADR-2026-12-28-kit-vehicle-sheets, below): `vehicleRef({ kind, make, model, year, powerKw })`, `readVehicles({ root, maxAgeMs, variant })`, `agreed(values)`. Node only |
| `@hub/web-kit/prospects` | companies to offer something to (0.56.0, below), plain JavaScript with no import: `findCompanies({ areas, profiles, max }, { refused, directory, rank })` over France's public company directory, `createDirectory({ pauseMs, tries })` (`page`, `all`: any question, no faster than the directory allows), `rankCompany`, `objects(record)`, `distanceKm`, `SIZES`, `DirectoryError`. It contacts nobody |
| `@hub/web-kit/client/fixture` | the artifact face's fixture (0.8.0, ADR-059), plain JavaScript with no import, in Node and in the page (served under `/kit/fixture.js`): `recordFixture({ fetch, base, paths, scopes, source })` (each read, `{ each, key, path, limit }` one per item; `hubkit.fixture/v1`, a failed read kept with its status, one the network refused in `missed`), `fixtureFetch(fixture, { fallback, origin })` (a recorded read as it was, an unrecorded one 404, a write 403 `{ readOnly: true }`, outside the scopes the fallback), `installFixture(fixture, { win, badge })` (the page's `fetch`, no service worker, `HUB_FACE`, a badge; `uninstall()`), `isFixture`, `FIXTURE_FORMAT`, `FIXTURE_SCOPES` |
| `@hub/web-kit/face` | the artifact faces' masking and leak check (0.8.0, ADR-053 and ADR-059), plain JavaScript: `faceMasks({ roots, home, localAppData, user, machines })`, `maskData(json, masks)` (`{ text, counts }`: the paths as written, escaped once or twice and with forward slashes, other drives, the user's and machine's names, local ports, secrets by key and by shape, e-mail addresses; a name or a drive right after a JSON escape such as Windows PowerShell's `\u0027` too, since 0.13.0), `maskPage(html, masks)`, `findLeaks(html, data, masks)`, `externalLoads(html)`, `ALLOWED_HOSTS`, `TOKEN`, `SECRET_KEY`, `EMAIL`, `LOCAL_PORT` |
| `@hub/web-kit/alone` | an app without the hub, and linked to it (0.16.0, below): `runAlone(root, argv, options)`, the commands of the app's `tools/app.mjs`; since 0.22.1 an app that does not commit its kit too. Node only, no dependency |
| `@hub/web-kit/alone/private` | the app's data for its owner alone (0.29.0): `privateData(root)`, called by the app's server before it opens its store, makes `data/` and closes it to the machine's other users (0700), with the folder `kit.json` `alone.folder` names; each `tools/app.mjs` command does it too. The hub and the backups run as the owner and still read it. A folder that is not the app's own (the home, `/tmp`) is left as it is, and said. Under Windows, nothing: the folder has the rights of the one it is in |
| `@hub/web-kit/update/node` | an app's own updates (0.41.0, ADR-2026-12-26-kit-update-notice, below): `createUpdate({ root, port })` gives `routes` (`GET` and `POST /api/app/update`), `look()` and `start()` (a look at the start, then once a day; answers what stops it). Node only (it runs `git` and `tools/app.mjs`) |
| `@hub/web-kit/client/update` | its page's side (0.41.0), served under `/kit/update.js`: `mountUpdate({ app, text, into })` (the band, the wait, how it went; answers `{ look, stop }`), `UPDATE_TEXT` |
| `@hub/web-kit/testing` | `memoryDb(migrationsDir)`, `fakeD1(db)` (D1 played by node:sqlite) for the app's tests; since 0.28.0 `watchWrites(db)`, `readsThatWrite(app, watch, ask)`; since 0.66.0 `reachGaps(app, people, expected, ask, hidden?)`, every route asked by every person (below); since 0.46.2 what differs between Windows and Linux, named once: `PYTHON` (`python` on Windows, `python3` elsewhere), `HAS_FILE_MODES` (for `it.skipIf(!HAS_FILE_MODES)`), `filesUnder(dir)` (a folder's files with `/` on every system, a link by its own name and never followed), `tryLink(target, path, type?)` (false where Windows answers EPERM, which is its answer to an account without the privilege to make links, and to a folder one may not write; `"junction"` needs no privilege) and `unportable(sources)`, the lines of test sources that hold on one system only: `python3` in a string, a link that is no junction, a file's mode in a test nothing guards, a recursive listing of names whose statement does not turn `\` into `/`. It reads lines, not the program |
| `@hub/web-kit/testing/pages` | since 0.53.0 (ADR-2026-12-28-probe-in-kit), an app's pages tried in a browser by its own tests, without the hub: `probeApp({ root, env, examples, pages, clicks? })` starts the app's server on a free port with a throwaway store, sends it its examples, fills every field, clicks each distinct button and gives back one line per button that empties what was typed (`[]` when all is well); `clicks: true` also names the controls that do nothing. Since 0.62.0 each page is first loaded 390 px wide, with a finger for a pointer, and read there: the page or a block that goes past the edge, a sentence squeezed into a third of the screen, a menu that hides entries, a control under 24 px one way or under 44 px both ways. `phone: true` makes that a failure (the template's), nothing given a warning in the test's output (not read then with `slow`), `false` skips it; it has a minute of its own. The app has `startMs` to answer (120 s, since 0.56.1), then the pages `totalMs` (150 s): the test's own limit holds both. `env` says where the store goes, with `{tmp}` for the run's own folder; without `env` and `examples`, `kit.json`'s `artifact.record` gives them. **The app is kept off its owner's data**: not started without a `{tmp}` or when the sources leave one of those names unread; stopped before its examples when it started without reading each of them in `process.env` itself (a copy of the environment, or a read in a worker or a forked process alone, does not count), and before the first click when nothing was written there or when its start or its examples wrote in its own `data/`; it gets the system's variables and those of `env`, none of the owner's others, and a home folder of its own. A start is not undone: an app whose sources only write the name in a text may have opened its owner's store as it started. A store with no variable is not covered, so give each one a name: what a click writes in `data/` is reported once done, and a store elsewhere is not seen at all. One written place is enough for several names. A save the probe cannot recognise (a price sent in cents) reads as a loss: name its button in the page's `resets`. A field emptied while the app has not answered yet is read again, within 40 s for a page (since 0.56.3), so a slow server is no loss. A page where no button could be clicked once its fields were filled (a search that empties its list) is a line too: it tested nothing. A step clicks the first element shown that its selector names, and waits 5 s for it. Give two examples at least of each thing a list shows. `findBrowser()`: this machine's Chrome, Chromium or Edge, or the one `HUB_A11Y_BROWSER` names; nothing is downloaded. **`slow: true`** (since 0.69.0) tries the pages on a slow server instead, below |
| `@hub/web-kit/testing/states` | since 0.68.0, the kit's buttons and fields read in each of their states, in the app's colours: `statesFaults({ ui, look? })` lays them in this machine's own browser, in each palette of `web/look.css`, by day and by night, at rest, under the pointer, reached by the keyboard, held down and turned off (the rules of `ui/base.css` for these states, played on an attribute), and gives back one line per fault, `[]` when there is none: a text or a field's example words under 4.5 to 1, a field's edge or the keyboard's frame under 3 to 1, no frame, a control that looks the same held down or turned off. The kit's own colours are read with them. The template's `tests/states.test.ts` runs it; an app made before copies that file. It does not see the app's own controls. `findBrowser` skips it where there is no browser |
| `@hub/web-kit/testing/personal` | since 0.46.2: `trackedText(repo)`, the files git tracks, as text (not `vendor/`, a lock file nor a submodule; UTF-8 or UTF-16; a picture, an archive, a database and a link keep their name alone). It answers `null` where `repo` is in no git repository, is not there, or git is not installed, and throws on any other failure of git; a text file over 20 MB, not text inside or not readable is given as `UNREAD`. `personal(sources, { allow })` gives the lines that hold the shape of a key or a token (API, GitHub, npm, AWS, Slack keys, a private key however written), a personal mail address at a consumer provider or the path of a person's home folder (Windows with either slash, Git Bash, WSL, `/home/…`, `/Users/…`; not a placeholder, a system's own account, a page's `/users/…` route), and the files of keys (`.env`, `*.pem`), as `path:line: what`, never the value. A line that holds `personal:allow`, `gitleaks:allow` or `public-check:allow` is left alone, whole; `allow` names files left alone. Shapes only: no list of names travels with the kit. It reads today's files, not the history, and a `/home/…` route of a page can look like a home folder |
| `@hub/web-kit/testing/migrations` | since 0.46.2: `releasedMigrations(repo)`, the app's migrations against those that went out: its last release's (the newest `v<number>…` tag) and the default branch's where the work left it, both where both are there, since an installed app is updated from the default branch; read from git with nothing run. Its `problems` name a migration changed or removed since, and a new one ordered before them: an installed store keeps the names of the migrations it ran, not their text. `null` when neither can be told (a shallow checkout), or, for an app without a tag, on the default branch's own commit with nothing changed |
| `@hub/web-kit/testing/mqtt` | since 0.46.2, for an app's tests of its bus: `FakeBroker` (and its `FakeClient`), an in-memory stand-in for the `mqtt` package: `mqtt.connect`, retained messages (an empty one clears its topic, as a broker does), the filters `+` and `#`, `down` to play a broker that is off, `send`, `state`, `route`, `log`. |
| `@hub/web-kit/testing/push` | since 0.46.2, for an app's tests of its notifications: RFC 8291's published device keys (`RFC`), `unb64`, `subscription(endpoint, label)`, the decryption a device does and `fakePush()`, a push service that decrypts what it receives. |
| `src/slop/slop.mjs` | since 0.55.2, a command, not an import: `pnpm texts` reads the app's pages and messages, in French first, and fails on what reads as machine-made and unread (a variable's name or a README on the screen, « 3 tâche(s) », « tu » then « vous », a hollow phrase, a violet gradient); `--all` also shows what deserves a second reading. An exception goes in the app's `slop.json`, with its reason. The rule it serves: `docs/textes-et-ecrans.md` of the kit's repository |
| `src/look/look.mjs` | since 0.70.0, a command, not an import: `pnpm look --colour "#b4532a"` gives an app a ground, panels, a top bar and an accent of one family, by day and by night, each text at 4.5 to 1 or more, in `web/look.css`, and the same colour to the browser's bar and the icons. `--auto` draws the colour from the app's id, once, for a new app. A `look.css` written by hand is refused without `--replace`. `pnpm texts` fails on a page left in the kit's own colours, and `--all` names one whose colours nobody chose |
| `@hub/web-kit/client/outbox` | the page's offline outbox (0.3.0, ADR-028), a browser module in plain JavaScript (types in JSDoc), served as it is: the web template mounts `src/client` at `/kit`. `createOutbox({ send, store, newId, now, owner })` gives `add(event)`, `pending()`, `flush()`, `watch(target, onError)`, and since 0.9.0 (ADR-084) `status()` and `subscribe(listener)`, since 0.13.0 (ADR-2026-12-24-outbox-owner) `owner()`, `setOwner(person)` and `signOut({ queued })`; `indexedDbStore(name)`, `memoryStore()`, `jsonSender(url)`, `OutboxSendError`, `SIGN_OUT_QUEUED` |
| `@hub/web-kit/client/reads` | the page's last data (0.12.0, ADR-2026-12-23-page-first-reads), a browser module like the outbox, served under `/kit/reads.js`. `createReads({ store, fetch, now, timeoutMs, storeMs })` gives `get(path)`, `last(path)` and `clear()`; `indexedDbReads(name)`, `memoryReads()`, `keepable(res)`, `ageText(at, { now, locale })`, `ReadError` |
| `@hub/web-kit/client/records` | the page's records (0.36.1, ADR-2026-12-25-kit-page-base, below), a browser module served under `/kit/records.js`: `createRecords({ lists, places })`, `artifactPlace({ own })`, `serverPlace(name)`, `localPlace(name)`, `memoryPlace(initial)`, `RecordRefused`, `MAX_RECORD_BYTES` |
| `@hub/web-kit/records` | their server side (0.36.1): `RECORDS_MIGRATION`, `recordsRoutes({ db, lists, ownerOf, check })` (`GET` and `POST /api/records`). No Node import (Workers) |
| `@hub/web-kit/vault` | an app's records sealed on the disk (0.59.0, ADR-2026-12-25-kit-vault, below): `createVault({ db, age, lists, recovery, inbox })`, `VAULT_MIGRATION`. Node only; the app installs `age-encryption` |
| `@hub/web-kit/client/vault` | the page's side (0.59.0), served under `/kit/vault.js`: `createVault()` (`create`, `open`, `close`, `changePhrase`, `subscribe`) and its `place()` for the records |
| `@hub/web-kit/files`, `/files/node`, `/files/immich` | the files of the records (0.43.0, ADR-2026-12-25-kit-files, below): `FILES_MIGRATION`, `filesRoutes({ db, places, defaults, general, immich, ownerOf, mayChoose })`; `folderPlace(dir)`, `commonFiles({ app })`; `immichPlace()` |
| `@hub/web-kit/client/files`, `/client/files-setting` | the page's side (0.43.0): `createFiles({ places })`, `appFiles()`, `artifactFiles()`, `memoryFiles()`, `refsIn`; `mountFilesSetting(el, { files })`, the setting « Où vont les fichiers » |
| `@hub/web-kit/client/saves` | since 0.69.0, a page's changes saved one after the other, a browser module served under `/kit/saves.js`: `createSaves()` gives `run(work)`, `track(promise)`, `waiting()`, `idle()`; the browser asks before a page with a change still waiting is closed (« A page on a slow server », below) |
| `@hub/web-kit/client/typed` | since 0.56.1, what someone has typed and not saved, kept when a part of the page is drawn again, a browser module served under `/kit/typed.js`. `createTyped()`, once, as the page starts, gives `redraw(el, draw)` (what is typed in `el` and the focus are found again after `draw`), `saving(form)` as a save starts, which answers what to call once it is done (what was typed since stays), and `clear()` when another record or screen takes the place. A field is found again by its id, its `data-key`, or its name inside a form or a row that says who it is (`id`, `data-id`, `data-key`); one that cannot be told from another is left out, and so is a password. A page built on `/ui/gestures.js` has `data-keep` for one field at a time |
| `@hub/web-kit/client/pictures` | a photo made small before it leaves the device (0.55.3), served under `/kit/pictures.js`: `smallPicture(file, { side, quality, most })` answers a JPEG file for `files.add`, 1600 pixels at most, upright, without the photo's position (its name is kept); `PictureError` (`unread`, `heavy`, `failed`), `fitted` |
| `@hub/web-kit/client/corps` | the 3D human body the apps share (0.70.0, ADR-2026-12-30-corps-common-body), `corps/v1`: `readBody(doc)` (the check of one layer's file, a `BodyError` when it is not one), `decode(doc)` (its pieces as the arrays three.js takes: positions int16 over `unit` in metres, then triangles uint16, all from one base64 string), `mirrorX(piece)` (the left half of a piece whose `r` is 1, each triangle turned the other way), `byId` (the parts of each id: a layer may hold one piece in more than one part), `bytesOf`, `piecesOf`; and the index beside the layers, `readIndex(doc)`, `layersOf`, `bodiesOf`, `found`, `creditsOf(index, loaded)`, `licencesOf`, `missingOf`: what a page must show of the layers it loaded, and what those layers are missing. A piece is named by `en`, its stable id, which two parts of one piece may share; `n` is the French name shown. x negative is the body's right, y is up, z is forward. A browser module served under `/kit/corps.js`, which Node runs too. **The layers' files are not in the kit**: they are given on a condition (CC BY-SA 4.0) and weigh 13 MB, so they stay their own source and an app serves the ones it draws |
| `@hub/web-kit/client/corps-view` | its 3D view (0.70.0): `createView(THREE, stage, options)` (`show(layers, look)`, `view(side)`, `zoom`, `render`, `orbit`, `dispose`; `null` where WebGL is missing, so the page shows what it has instead), `buildParts(THREE, layers, look)` (one mesh per piece, its id, group, key, depth and side in `userData`, a symmetrical piece drawn twice), `seenOf`, the orbit around the body and `SIDES` (face, dos, gauche, droite, haut). The app gives its own three.js |
| `@hub/web-kit/client/lieux` | Lieux (0.14.0, ADR-2026-12-25-lieux-place-format), the places the apps share, `lieux/v1`: `readPlace(doc)` (the check, a `PlaceError` when it is not one), `walls`, `wallOf`, `openingCenter`, `outline`, `placeBounds`, `buildModel(place)` (the 3D model as data), `wallBoxes`, `fromMaison(plan, home, { id, nom })`, `toMaison(place)` (`{ plan, home, lost }`). A browser module served under `/kit/lieux.js`, which Node runs too; beside it `client/lieux-polygon` (areas, inside, simple outlines) and `client/lieux-sun` (`sunAt`, `sunDirection`, the clock's solar time) |
| `@hub/web-kit/client/lieux-view` | its 3D view (0.14.0): `createView(THREE, stage, options)` (`update(place, { sun, dark, extra })`, `zoom`, `render`, `dispose`), `buildScene(THREE, model, colors)`, the orbit camera. The app gives its own three.js |
| `@hub/web-kit/client/lieux-quality` | how fine the image is (0.52.0, ADR-2026-12-27-lieux-quality-levels): `createQuality(THREE, { renderer, scene, camera, sun, even, effects })`, for an app that draws the scene itself; `createView` has it as `quality` |
| `@hub/web-kit/client/characters`, `/client/characters-core`, `/client/characters-look` | a character (0.71.0, below): `createCharacters(THREE)` (a body on 16 bones, dressed and posed at any second), `lookOf`, the ready-made `LOOKS`, the twelve `GESTURES`; `lookPanel({ allure, own, onChange, three, say })`, the panel that dresses it |
| `@hub/web-kit/client/person` | a person's body, of any age, build and face (0.73.0, below): `createPersons(THREE, { data, real, ready, lost })` answers what `createCharacters` does and falls back on it; `traitsOf`, `traitsFull`, `bodyOf`, `TRAITS`, `FACE` and `BUILD` are in `characters-core`; the shapes, `person/v1`, are the app's |
| `@hub/web-kit/client/avatar`, `/client/avatar-panel` | a person's avatar (0.71.0, below), `avatar/v0`: `readAvatar(doc)` (the check, an `AvatarError` when it is not one), `apart`, `allureOf`, `keepTenue`, `wearTenue`, `dropTenue`, `wornOf`, `eyesOf`; `avatarPanel({ avatar, own, onChange, three })`, the outfits one likes and the panel that dresses |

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
- Its state (0.9.0, ADR-084), what the kit's status chip (`ui/status.js`) shows: `await outbox.status()`
  answers `{ pending, flushing, error, refused, flushed }`, its count read from the store (an earlier page's events
  included); `outbox.subscribe(listener)` tells it at once, then at each event queued and each flush that starts,
  ends or fails, and answers the function that stops it. `error` is the last flush's failure, `{ status, message }`
  (status 0: no answer, else the server's HTTP status), kept until a flush reaches the server; `refused` counts the
  events the last flush saw refused; `flushed` is when a flush last reached the server (ISO). A listener that throws
  stops neither the queue nor the other listeners. `hubui.status.mount({ outbox })` reads it.

Whose writes (0.13.0, ADR-2026-12-24-outbox-owner). On a shared device one person's queued write must never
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
slot is named, not built: `@hub/web-kit/store/postgres`, for an app on a server that has PostgreSQL. It keeps the same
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

## A page on a slow server (0.69.0)

`probeApp({ …, slow: true })` looks for what is typed and never saved because the server had not answered yet. It
fills the fields one after the other, then, for each distinct button, fills them and clicks at once, and clicks and fills them at once, on
a server that takes half a second over a change (`slow: 1500` for another time). It loads the page again and looks for what was typed.
Where something is missing, it plays the same gestures calmly on a server that answers at once: only what the calm gestures keep and the
hurried ones lose, three times each, is a line. So the test says nothing of what the app saves by itself. A field that saves by itself and
lost what was typed once, by gestures that cannot be made again, is a line that says so; where that button ends the thing on purpose
(« Finish », « Delete »), name it in the page's `resets`, which this pass leaves alone too.

- `on a slow server, what is typed in #pot just before a click on "Water" is not saved`: a change was worked out from what the page held
  before the last answer, or arrived before the one it follows. Make the page's changes wait for each other: `createSaves()`, below.
- `… goes from the page`: a form's text that nothing saves yet went when the answer to something else came. `typed.saving(form)`
  (`client/typed`) forgets what was sent, and not what was typed since.
- `leaves: true` also closes the page as soon as its fields are filled. `createSaves()` has the browser ask first.

The server is slowed in the process that the app's entry starts, on `node:http`: one that answers from another process is refused.
It takes ten seconds or more a button, several times that on a busy Windows machine: give it a test of its own, on the pages where
several changes can follow one another. What the app keeps on the device alone is not seen, since each load is a first visit.

`startApp()`'s `slow(ms)` holds the server's changes back for a test that makes its own gestures.

```js
import { createSaves } from "/kit/saves.js";
const saves = createSaves();                                       // one for the page
saves.run(() => api.patch(id, { shape: larger(plan) }));           // sent, and worked out, once the last one is answered
```

`run(work)` answers what `work` answers, or rejects as it does; the changes behind it still go. While one waits, the browser asks before
it closes the page. `track(promise)` counts a change sent some other way, `waiting()` says how many are not over, `idle()` resolves once
none is. A change whose answer never comes holds the others back: give the calls a time limit. Never wait for a `run()` inside another
one. A phone that ends a page in the background asks nothing: what must outlive the page goes in the outbox or the records.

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
  it over what is there, with one undo. The copy is also what a page offers as a backup.
- **A whole copy at once** (0.43.0, ADR-2026-12-25-kit-second-lot): `const back = await records.replace(copy)` puts it in the
  place of everything, and nobody sees half of it: a failure or a closed page leaves what was there. `status().replacing`
  says how far it is (`{ done, total }`); the page's writes throw meanwhile; what another device writes during it is lost.
  `await back()` puts back what was there. In an artifact the new lists are written beside (`trips/<g>/records`) and the
  record `records-now/now` says which to read: **an artifact with its own `rules` gives `records-now` the strictest write
  level of its lists**. The artifact's database holds both copies for ten seconds, or until the next opening when the page is
  closed before (this browser remembers what is left, no other page erases it on the word of `records-now`). Whatever reads or writes the database beside the page reads `records-now/now` first: no such document, or an
  empty `g`, means the lists are at their own name.
- **Several steps back** (0.43.0): `records.undo()` and `records.redo()` take this page's last 50 writes one by one and answer
  `{ label, done, kept, saved }` (`done` 0: everything changed since, nothing was put back), or null; `history()` lists them.
  `undo({ list, id })`, or a function, limits it to the record on the screen. Name a write with
  `records.put(list, record, { label: "Prix changé" })`, or all of them with `createRecords({ nameOf })`; `{ typing: true }`
  makes one step of a text saved at each letter; `{ history: false }` keeps out what the page writes by itself.
  `hubui.undoKeys(records)` gives them Ctrl+Z and Ctrl+Maj+Z.
- **Without modules** (0.43.0): `node kit/web/scripts/page-bundle.mjs <folder>` writes `records.global.js` for a one-file page,
  and `records.local.global.js`, the browser and memory alone, for one that must hold no call to a shared database.
  An app serves the same bundles, `files.global.js` too, under `/kit/` (0.82.6): a page that became an app loads them there
  and gets the kit's updates. `page-bundle.mjs --kit` writes them again after a change of their sources.
- **`status()`**: `loading` (`slow` after 10 s), `saved`, `saving`, or `error`. A write that fails stays on the screen:
  offer `retry()` and `discard()`. `serverPlace` holds the page's offline writes in `server.outbox`: give it to the status
  chip (`hubui.status.mount({ outbox: server.outbox })`), which says how many wait and whether one was refused.
- **Records are frozen**: write a copy. 256 KiB each, ids of letters, digits and `_ . ~ -`: the artifact database's limits,
  held everywhere so that a page never finds them out by moving.
- **What the server took is on the device at once** (0.55.0): each write goes in the kept copy too (`reads.change`), so a server
  that stops before the next read does not bring the record of before back on the screen, nor over the new one.
- **A sign-out right after a write does not lose it** (0.56.2): `outbox.signOut()` sends it, or keeps it for its author. From
  0.55.0 to 0.56.1 a write waited for the browser's store before it went in the outbox, so the one made just before a
  sign-out was lost, or was sent as the next person when that store was slow.
- **A write refused as it is made is taken back out of the kept copy** (0.56.2), even when the server stops just after; the
  server is then asked again.
- **Two devices on one record, on the app's server and in the vault** (0.65.0): each write says which fields it
  changed, and the server puts those over the record it has. Different fields are both kept, offline ones too; of the same
  field, the last write that arrives wins. A list in a record is one field. A record removed on one device and changed on
  the other comes back when the change arrives last. What the page compares is the record it had at the write, so a form
  says what it was opened with, below.
- **A form gives `from`** (0.75.0): `const opened = records.get(list, id)` as it opens, then `records.put(list, { ...opened,
  ...typed }, { from: opened })`. Only what differs from `opened` is put, over the record as it is now. Without it, a form left
  open while the page reads the server again puts back the old value of every field it shows, over another device's change. A
  form that saves as it goes takes `records.get(list, id)` again as `opened` after each save. In `write([...])`, `from` goes beside
  `put`. It serves in an artifact and in the browser too. The page probe does not see this loss: try two browsers on one record.
- **What the merge does not save**: a record kept whole inside one field, and two devices that each make a new record with the
  same id because the page counts them (`I60`, `I61`). Leave the id to `put`, or end yours with a few random characters.
- **In an artifact and in the browser, the last write wins, whole record.** Keep small records, one per thing that changes.
- `write([...])` is one gesture with one undo, not a transaction: the place takes the writes one by one. `undo()` leaves
  alone a record changed since, and says how many (`kept`).
- **An app with a sign-in** gives `recordsRoutes` an `ownerOf(request)` (a person's id, a space's; `null` answers 401), and
  tells the page's side who is there before it creates its records: `server.outbox.setOwner(id)`, `server.reads.clear()`.
- **Not for sensitive data**: everything here is in clear, in the artifact, in the browser and in SQLite.
- Whole lists travel at each read: hundreds of records, not tens of thousands. An app that needs sums or joins in SQL keeps
  its own tables.
- Offline, put `/kit/records.js`, `/kit/outbox.js` and `/kit/reads.js` in the service worker's `SHELL`.

## The files (`@hub/web-kit/files`, ADR-2026-12-25-kit-files)

A scan, a plan, a sound beside a record. The record keeps what `add` answers, never where the file is: that is a setting.

```js
import { appFiles, artifactFiles, createFiles } from "/kit/files.js";
const files = createFiles({ places: [artifactFiles(), appFiles()], records });   // in memory when the records are
files.follow(records);                                     // a file no record names any more goes, an undo brings it back
const scan = await files.add(input.files[0]);              // { id, name, type, bytes }
records.put("papers", { ...paper, scan }, { label: "Scan ajouté" });
image.src = files.url(scan);                               // files.url(scan, { download: true }) for a link
const { mountFilesSetting } = await import("/kit/files-setting.js");
await mountFilesSetting("#files", { files });              // hidden where there is nothing to choose
```

```ts
import { filesRoutes } from "@hub/web-kit/files";            // its FILES_MIGRATION copied to migrations/
import { commonFiles, folderPlace } from "@hub/web-kit/files/node";
import { immichPlace } from "@hub/web-kit/files/immich";
import { hubRequestAllowed } from "@hub/web-kit/hub/node";
const common = commonFiles({ app: "garden" }), immich = immichPlace();
routes.route("/", filesRoutes({ db,
  places: { app: folderPlace(join(REPO, "data", "files")), common: common.place, immich: immich.place },   // the first one: the app's own
  defaults: common.defaults, general: common, immich,
  mayChoose: hubRequestAllowed }));                        // this PC's own page; on a host, the app's rule for its owner
```

- **Only the app's own place** (`places: { app }`, nothing else) for what must not leave it; the setting then hides itself.
  A file here is in clear on the disk: nothing sensitive, an identity paper or a health record (the kit has no encrypted store).
- **`mayChoose(request, write)` says who changes the setting** and sees the folder and Immich's address; left out, nobody
  (0.45.0): an app without a sign-in may be opened to other machines. An app with a sign-in also gives `ownerOf`, as for the
  records.
- `files.blob(scan)` reads it, to export or retouch it. `files.follow(records, { also: (lists) => [{ id }] })` follows the files
  the records name in another way (a bare id, from before the kit).
- **A photo from a phone goes through `smallPicture` first** (`/kit/pictures.js`, `HubFiles.smallPicture` in an artifact):
  `files.add(await smallPicture(file))`. A few hundred kilobytes in place of several megabytes, and the position where it was
  taken stays on the device. `most` is for a place with a limit of its own, in bytes. Not for a scan that must stay sharp, nor
  for a photo to print. A HEIC opens where the browser knows it (Safari); elsewhere `PictureError` says so in the person's words.
- **A page drawn before the files have an address** (`files.url` gives "" until `ready`) is drawn again by itself (0.55.0), when
  `createFiles` is given the `records` or `files.follow` is called: their listeners are told once more (`records.redraw()`).
- 32 MiB a file, sent whole, and online only: the outbox does not hold files. `add` throws a `FilesError` whose message is
  for the person. A place that is away refuses the file, never puts it elsewhere.
- Only images, sounds, videos, PDF and plain text are shown; anything else is a download, so that no file acts as the app.
- `hub.ps1 backup` copies `data/files` and the app's part of the common folder, each file once whatever the number of days
  kept. Immich has its own backup (`photos/`).
- **In an artifact**: the capability `assets`, images, PDF, videos and text, no sound nor HEIC. `files.follow` removes a file
  there only a day after no record names it. `page-bundle.mjs` writes `files.global.js` (`HubFiles`).
- `records.dump()` names the files without holding them: moving an artifact's files to the app is still to build.

## The vault (`@hub/web-kit/vault`, ADR-2026-12-25-kit-vault)

The same records, sealed on the disk and opened by a phrase, for what a stolen PC, a copied backup or another program must
not read. Install the library in the app (`pnpm add age-encryption`) and copy `VAULT_MIGRATION` to `migrations/`.

```ts
import * as age from "age-encryption";
import { createVault } from "@hub/web-kit/vault";

const vault = createVault({ db, age, lists: ["entries", "facts"], inbox: ["facts"], recovery: "age1..." }); // public half only
routes.route("/", vault.routes);
await vault.add("facts", { id: "f-8c1e", text });   // what the hub tells the app, the vault closed or not
```

```js
import { createRecords } from "/kit/records.js";
import { createVault } from "/kit/vault.js";
const vault = createVault();
let records = null;
vault.subscribe(() => {
  const { state } = vault.status();                       // loading, new, closed, open, away
  if (state !== "open") { records?.close(); records = null; return drawLock(state); }   // nothing of it left on the screen
  if (records) return;
  records = createRecords({ lists: ["entries", "facts"], places: [vault.place()] });
  records.subscribe(draw);
});
```

- **At the creation**, propose `await vault.draw()` (six words at random), have it typed again, and show the end of
  `status().recovery`, so the person sees which recovery key it is.
- **A change of phrase or of recovery key** draws a new key and seals every record again: what is written after it does not open
  with a former phrase or key, not even with an old copy of the file. The old copies still open what they hold.
  The file is then written again (`VACUUM`), so that SQLite keeps nothing sealed by the former key. When another program was
  reading it, that waits for the next opening of the vault; an app stopped in between keeps those traces until the next change.
- **An id says nothing**: ids, lists and days are in clear. No date of a journal, no name of a paper in an id.
- **`open(phrase)`** takes about a second. It rejects with a `VaultError` whose `why` is for the person.
- **Say `status().unreadable`** when it is not zero: records that did not open.
- **Test the way back before any real data**, on a copy your backup made, in your own terminal:
  `node vendor/hub-web-kit/src/vault/rescue.ts check <copy.db>`, then the same with `--recovery`. `phrase --recovery` gives a
  new phrase, `export --out <file>` writes everything in clear.
- **Never log a record, a phrase or a request's body** in an app that has a vault, and keep `/api/` out of its service worker.
- **What stays visible** to whoever has the file: the lists' names, the ids, how many records there are, their size and the day
  each was written.
- **What it does not do**: protect what is open from a program that reads the app's memory or the page; notice a record removed,
  or put back to an older version, by a program that writes the file; bring anything back once the phrase and the recovery key
  are both lost.

## Places (`@hub/web-kit/client/lieux`, ADR-2026-12-25-lieux-place-format)

A flat, a stage or a film set is one JSON document, `lieux/v1` (the brain's ADR of 2026-12-25): rooms, free walls,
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
- With a service worker, put `/kit/lieux.js` and the nine other `/kit/lieux-*.js` in its `SHELL`: `lieux-view.js` imports
  all of them but `lieux-sun.js`.

### Dressed (kit 0.41.0, ADR-2026-12-25-lieux-dressed-view)

The rendering of the kit's first app with a stage: boards or tiles, skirting and cornices, framed windows, doors ajar, furniture by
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
- The renderer is the app's: Theatre's colours need `ACESFilmicToneMapping` and an exposure of 1.12, as `createView` sets.

### How fine (kit 0.78.0, ADR-2026-12-27-lieux-quality-levels)

| Level | What it draws | For |
|---|---|---|
| `leger` (the default) | the image as before | a small device, a headset |
| `equilibre` | reflections of a room and a sky, relief on the boards and the walls, floors that shine a little, finer sun shadows | most screens |
| `beau` | the same, with shadows in the corners and under the furniture; at rest, 24 images are averaged: soft sun shadows, clean edges | a computer with a graphics card |

```js
const view = createView(THREE, el, { dressed: true, quality: "beau", effects: { GTAOPass } });
view.quality("equilibre"); // a setting of the app; view.quality() answers the level
```

- `effects` is three.js's own `GTAOPass`, of the same version as the app's three.js. The app serves
  `examples/jsm/postprocessing/GTAOPass.js` and the files it imports, their `from "three"` pointing at the app's copy, and
  can import them when « beau » is chosen only. Without it, `beau` is drawn as `equilibre`.
- The level is the app's setting, kept by the app, best per device: the kit neither stores it nor guesses it.
- `beau` asks for a frame only until its 24 images are done, then nothing runs. Anything that moves starts it again.
- An app with its own renderer calls `createQuality` once its lights are in the scene:

```js
const quality = createQuality(THREE, { renderer, scene, camera, sun: lighting.sun, even: lighting.hemi, effects });
quality.set("beau");
// after each `lighting.light(...)`, and after a `build` or new items
quality.light(); quality.matter();
quality.draw();                       // in the place of renderer.render(scene, camera)
while (quality.refine()) await frame(); // while nothing moves: one image more each time, false once done
```

- `userData.flat = true` on a mesh keeps its drawing without relief (a lawn, a poster). An overlay drawn after `draw` stays
  the app's; `again()` draws the last image once more, for a copy of the canvas.

## A character and an avatar (`@hub/web-kit/client/characters`, `/client/avatar`, 0.71.0)

A character is drawn with the app's own three.js, from a look: a height, a build, a skin, hair, clothes, what is worn, a
stick or a wheelchair. What a look does not say, or says in a word this kit does not know, reads as the default.

```js
import * as THREE from "/vendor/three/three.module.js"; // the app's own, pinned and served by it
import { createCharacters } from "/kit/characters.js";
import { avatarPanel } from "/kit/avatar-panel.js";
import { allureOf } from "/kit/avatar.js";

const all = createCharacters(THREE), one = all.character(null, "#2f6fb0", 0);
scene.add(one.group);
const panel = avatarPanel({
  avatar: await kept(), own: "#2f6fb0", three: () => import("/vendor/three/three.module.js"),
  onChange: (avatar) => { one.wear(allureOf(avatar)); save(avatar); },
});
document.querySelector("#dressing").append(panel.el);
one.poseAt({ x: 0, y: 0, dir: 180, step: 0, stride: 0 }, { t: seconds, gesture: { nom: "saluer", main: "droite", s: 0 } });
```

- The page links `/kit/characters.css`. The words are in French: `texts` replaces the dressing's, `say(key, values)` answers
  the look panel's, over the keys of `CHARACTER_TEXT`.
- **An avatar belongs to a person, and the kit stores none.** The server runs `readAvatar` before it keeps one, and shows it
  to nobody the person has not chosen: a height, a skin and a wheelchair can describe someone.
- An outfit is what is put on and taken off, a hat included. The body stays when it changes, and so do glasses and a beard.
- `avatar/v0` is a trial: the `v0` says that it may still change. `readAvatar` refuses another version.
- The body comes from BoneDry, under the MIT licence: `characters-LICENSE.txt` stays beside `characters-data.js`.
- With a service worker, put in its `SHELL` the files the page imports: `avatar.js`, `avatar-panel.js`, `characters.js`,
  `characters-core.js`, `characters-data.js` (340 KB), `characters-look.js`, `panel.js` and `characters.css`.

### A person's body (`@hub/web-kit/client/person`, 0.73.0)

The same look, on a human body one shapes: an age, a build, a face. It has the character's poses, gestures, stick and wheelchair.

```js
import { createPersons } from "/kit/person.js";

const data = async () => ({ info: await (await fetch("/person.json")).json(), bytes: await (await fetch("/person.bin")).arrayBuffer() });
const all = createPersons(THREE, { data, real: () => wanted, ready: draw, lost: () => say("…") }), one = all.character(look, "#2f6fb0", 0);
lookPanel({ allure: look, own: "#2f6fb0", onChange, three, person: { data, real: () => wanted } }); // the settings, too
```

- **The shapes are not in the kit** (`person/v1`: 2.1 MB, 1.3 MB on the wire): they are made from Anny, by Naver, under the Apache licence
  2.0. The app that serves them carries that licence, and says that they were changed. `data` is asked once a page, and only when a
  person is wanted; keep one function, since what it read is kept by it.
- Until they are read, or when they cannot be (`lost`), the drawn character is there. `real()` is asked at each image.
- `traits`, in a look and in an avatar's `corps`, all optional: `{ age, genre, muscle, gras, yeux, visage }`. `age` is in years, 10 to 80;
  `genre` goes from 0, a man's body, to 1, a woman's; `visage` holds the details of `FACE` and `BUILD`, from -1 to 1. What is not said
  is guessed from the look: a height under 1.50 m is a child's, white hair an old person's, hips from 0.35 on a woman's.
- **`avatar/v0` stays `v0`**, and an avatar without traits reads as before. But an app whose kit is older than 0.73.0 drops them when
  it writes the avatar back: where two apps share one avatar, update both.
- A body is made again when its look changes: 50 to 100 ms on a computer. About 40 000 triangles each.
- Not there: a child under 10, a face that moves, more than one cut of clothes.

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
  userOf: (req) => sessionUser(req),         // the app's session; the owner alone locally: () => "alice"
});
app.all("/api/ai/sample", (c) => ai.fetch(c.req.raw));
// an app route of its own (Plantes' identify): the same checks, a shape the server holds
const plant = await ai.json(prompt, { shape: IDENTIFY, images: [{ mediaType: "image/jpeg", data }] }, user);
```

- **The key is the host's secret.** `apiRunner` takes it from the app, which reads `ANTHROPIC_API_KEY` from the
  host's secrets (the vault, `.dev.vars`, `wrangler secret`); the kit never stores, logs or asks for it, and a page
  never sees it. The owner adds it himself. Without it, leave the runner out: `GET` says `ok: false` and the page hides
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
routes.route("/", switchRoutes());   // HUB_ROOT, HUB_MACHINE and HUB_CACHE, which the hub gives the apps it starts; without HUB_CACHE, its usual folder
```

- `GET /api/hub/hubs` is `hub.ps1 hubs -Json`, asked at most once in ten minutes (a minute after an error).
  `?state=1` answers `{ v: 1, states: { <id>: true|false }, says: { <id>: "À jour · 3 en attente" } }`, asked by this
  server in 1.5 s at most: `says` holds the hubs of this PC that serve a card (below).
- `POST /api/hub/open` with `{}` or `{"place": "machine/DESK-1"}` runs `hub.ps1 open`: `{ ok: true, window: "opened" |
  "focused" }`, else 400 (not a place), 502 or 503 with `why`. The places are Hub d'apps' routes (`HUB_PLACE`).
- On this PC, for the app's own page only, as `/api/hub/keep`. Hub d'apps' token is in no answer.

## A hub's card (`@hub/web-kit/hub/card`, ADR-2026-12-26-hub-card)

What a hub says of itself in the other hubs' menu, in place of « en ligne »: `GET /api/hub/card`, the document
`hub-card-1` (`contracts/schemas/hub-card-1.schema.json`), on this PC only.

```ts
import { cardRoutes } from "@hub/web-kit/hub/card";
routes.route("/", cardRoutes({ id: "garden", label: "Jardin", version, kitVersion, search: true,
  now: () => ({ state: { tone: "ok", text: "À jour" }, waiting: 3 }) }));
```

- `now` is asked at each read: it says what the hub keeps already, and never starts a read nor waits for one.
- `waiting` is the count of entries that wait for the owner in this hub. Leave it out when the hub does not know: the card
  then says `null`, never 0.
- Words and counts only: no title and no name of what waits.
- A tool without a card keeps « en ligne » or « ne répond pas ».

## A hub's reads (`@hub/web-kit/hub/reads`, ADR-2026-12-26-hub-reads)

For a hub that shows what other programs know. Its server never makes the page wait for one: it gives the last answer
with its date, and reads again behind it.

```ts
import { createHubReads, hubCommand, hubReadRoutes, rowsOf, textOf } from "@hub/web-kit/hub/reads";
const reads = createHubReads({ dir: "data/reads", reads: {
  tools: {
    program: "Hub d'apps", // as the page names it when it fails
    run: hubCommand(["status"]), // hub.ps1 status -Json, in the hub that started this app
    shape: (doc) => ({ names: rowsOf(doc, "hub.ps1 status").map((r) => textOf(r.name)) }), // all that is kept
  },
} });
routes.route("/", hubReadRoutes(reads));
```

```html
<section data-read="tools"><div class="state"></div><div class="content"></div></section>
```

```js
import { createList, mountPanels } from "/kit/hub-page.js";
mountPanels({ hub: "garden", draw: { tools: (data, content) => content.replaceChildren(/* … */) } });
```

- The reads are the hub's own list, with fixed arguments: the page sends the name of one, never a command.
- `shape` keeps only what the page shows, and throws on another form: the last good answer then stays, with the reason.
- One program runs at a time. A slow one rests at least four times as long as it took; « Relire » asks again at once.
- `draw` is called when a newer answer comes. Keep the list made by `createList` and call its `update`: what is typed,
  the filter and the lines opened stay.
- The kept answers are private: `data/` stays out of git (`privateData` closes the folder on a shared machine). The page
  keeps its last ones in the browser too, and opens on them when the server is off. Without `dir`, for data that should
  stay nowhere, the server says `no-store` and neither keeps any.

### Where a read comes from (0.67.0)

- **Hub d'apps**: `hubCommand(["status"])`, above.
- **The brain**: `brainCommand(["projects", "--json"], { app: "garden" })` runs `brain projects --json`, or the program that
  `GARDEN_BRAIN_CMD` names on a machine where `brain` is elsewhere.
- **A file of this machine**, no program run:

```ts
import { dataFile, dataFiles } from "@hub/web-kit/hub/files";
run: dataFile([{ setting: "GARDEN_DATA", file: "beds/list.json" }, { setting: "HUB_ROOT", file: "beds.json" }]),
run: dataFiles([{ setting: "GARDEN_DATA", file: "*/plan.json" }]), // [{ id, doc }], id: what stands at the star
```

A setting is an environment variable that holds a folder's whole path. The first place whose setting is there is the only
one read. A file missing from it is a failure the page says, and the next place is not tried: an old copy would pass for
the real one. A link below the folder is refused, and no message names the folder. At the star, an id is made of small
letters, digits and dashes: any other name, and a linked folder, is not taken as one of the documents.

## A hub's server and its demo (`@hub/web-kit/hub/serve`, `/hub/demo`, 0.67.0)

The part that every hub had as its own copy: the page, `/ui`, `/kit`, the health, the reads, the card, the menu of hubs and
« Laisser allumée ». A hub made from `kit/template-hub` keeps three short files:

```ts
// src/app.ts: who it is
export const hub: HubAbout = { id: "garden", label: "Jardin", root: appRoot(import.meta.url), search: true, routes: createApp() };
// src/node/server.ts
startHub(hub, reads(), { envVar: "GARDEN_PORT", fallback: 8990 });
// tools/demo.ts
await startDemo(hub, reads(), INVENTED, { envVar: "GARDEN_DEMO_PORT", fallback: 8991 });
```

- `routes` are the hub's own, taken before the common ones: its `/api/health` is there, else the kit's answers. As a
  function, `routes: (reads) => …`, they are given the hub's reads. One that gives private data asks
  `hubRequestAllowed(request, write)` (`hub/node`) first, as the common ones do.
- `waiting: (reads) => 3` puts on its card the count of what waits for its owner. Leave it out while the hub does not know.
- The demo runs none of the reads' programs and keeps nothing; the hub's own routes answer as they do in the hub. Its
  documents go through the hub's real `shape`, and a read without an invented document stops it. With `HUB_DEMO_READY=1`
  it listens once its lists are full, for `tests/pages.test.ts`.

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
- **A Discord channel and another service's webhook** (ADR-2026-12-26-kit-alerts-discord-webhook) are each person's:
  they paste the webhook's address of a channel of theirs, a six-digit code is sent there, and typing it back proves they
  read that place (the mail's limits). Discord is offered by `HUB_DISCORD=1`, and only Discord's own webhook addresses
  are taken. Another service (Slack, Mattermost, a home server) is offered on the hosts `HUB_WEBHOOK_HOSTS=a.example,
  b.example` names and on no other, over https, with no account and no port in the address: a person's address is called
  from this machine, so its owner says where it may call. It gets `{ title, body, text }`; Discord gets `content`, with no
  mention allowed. **A webhook's address is a key**: typed in a hidden field, kept in the app's own store beside the
  mail addresses, shown again only as « Discord …1234 » or its host, never in an answer, an error nor a log; a redirect
  is never followed; one that was deleted (401, 404, 410) is forgotten. An app that updates its kit offers neither by
  itself.
- **The store**: `ALERTS_MIGRATION`, the table `alert_ways`, the app's `migrations/0002_alerts.sql` in the template.
  `alerts.forget(user)` when a person leaves.
- **The page**: `mountAlerts("#alerts")` from `/kit/alerts.js`, with `/kit/panel.js` in the service worker's shell.
- Not on Workers yet: the mail needs node:tls. ntfy and Telegram alone would run there with ways read from its secrets.

**In an app already in service**: `kit-update <app> -Apply`; copy `ALERTS_MIGRATION` as the next migration; add the lines
above to the server, `<section id="alerts" hidden></section>` and `mountAlerts` to the page, and both files to the shell with
its version raised. An app with a table of its own (Theatre) keeps it, or copies its rows with its own migration.

## The sign-in rate limit (`@hub/web-kit/server/limit`, ADR-043)

`buildServer` mounts `rateLimit()` on `/auth/*`: 20 writes (POST, PUT, PATCH, DELETE) a minute per client, then
`429 { error: "too many requests", retryAfter }` with `Retry-After`; each counted answer carries `RateLimit-Limit`,
`RateLimit-Remaining` and `RateLimit-Reset`. A page reading its session (GET) is not counted. `authLimit: { max: 5 }`
changes it, `authLimit: false` removes it (an app that limits its sign-in itself).

Since 0.76.0 a client refused 30 times (401, 403) within an hour is stopped until that hour ends, so a patient guess at an
invitation code gets 30 tries an hour and no longer 1,200. `authLimit: { refusals: { max: 10 } }` changes it,
`refusals: false` removes it; a `rateLimit()` an app mounts itself has none unless it asks. `onBlocked` is called once a
window for a client that is stopped. To see it in the trace of sign-ins:

```ts
buildServer({ routes: app, port, webRoot, admit: opening.admit,
  authLimit: { onBlocked: () => opening.accounts.note("refused-too-many") } });
```

On routes of the app's own:

```ts
import { rateLimit } from "@hub/web-kit/server/limit";
routes.use("/api/invite/*", rateLimit({ max: 5, windowMs: 10 * 60_000, methods: "all" }));
```

The client is its address, loopback-aware: the server listens on 127.0.0.1 only, so a request whose peer is the
loopback came from this machine or through a local proxy or tunnel in front of it (Caddy, cloudflared); its client is
then the last `X-Forwarded-For` entry that is not the loopback, the one the proxy added (since 0.25.0
`CF-Connecting-IP` is not read there: a proxy that is not Cloudflare's passes on what the visitor wrote in it), else
the shared bucket `loopback`. A peer that is not the loopback is counted as it is, its headers ignored; on Workers,
`CF-Connecting-IP`. A header that is not an address is ignored. Since 0.66.0 an IPv6 address counts with its whole /64
(`clientBlock`), since one home or phone holds that many addresses; an app that gives its own `key` keeps it. The counts live in the process's memory (at most
`maxKeys` clients, 10 000), so a restart forgets them, or in the app's store with `db`.

**On Cloudflare** (0.77.0) `workerEntry` has the same limit, and no longer none: 20 writes a minute and 30 refusals an hour,
`authLimit` to change it. Cloudflare runs an app in many copies, so the counts are in D1: add `LIMITS_MIGRATION` to the app's
migrations. Until then each copy counts alone, which stops little, and its log says so. A client is there by a hash of its
address; the ended windows are erased as new ones come. On Node, `authLimit: { db }` does the same and a restart forgets nothing.

**Telling the owner** (0.77.0): the trace's `alarm` is called when an hour had 20 refusals, from one visitor or from many, or
when the limit stopped somebody and `onBlocked` noted it. Once, then not again for six hours. With the alerts below:

```ts
const opening = createOpening({ db, port, name, cookie, lib: webauthn, trace: true,
  alarm: { tell: (n) => alerts.tell("local", { title: "Essais de connexion inhabituels", body: `${n} refus en une heure.`, url: "/" }) } });
```

The owner gets it where they asked to be told (`@hub/web-kit/alerts`), and nowhere before they chose a way. `new
Accounts(db, { trace: true, alarm })` is the same for an app without the opening setting.

## Sign-in and access (`@hub/web-kit/accounts` and `/access`, ADR-2026-12-25-kit-access-piece)

Two pieces: `accounts` says who a person is, `access` what they may do in one space (a troupe, a household). An app may
take one without the other. Install the WebAuthn library in the app (`pnpm add @simplewebauthn/server`) and write the
app's migrations from `ACCOUNTS_MIGRATION` and `ACCESS_MIGRATION`.

```ts
import * as webauthn from "@simplewebauthn/server";
import { Accounts, passkeyAuth } from "@hub/web-kit/accounts";
import { callerOf, createAccess } from "@hub/web-kit/access";

const signIn = passkeyAuth(new Accounts(db), { origin, name: "Theatre", cookie: "theatre", lib: webauthn, invite });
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
- **What is kept of people** (0.81.0). Three pieces:
  - the trace lasts as long as the app says: `trace: { days: 30 }`, 1 to 365, 90 with `true`. Since 0.82.1 what is past its time goes
    even when nobody comes: `createOpening` sees to it every hour. **An app that builds `Accounts` itself calls `tidyHourly(accounts)`
    once as its Node server starts**, and on Cloudflare `accounts.tidy()` in its `scheduled()`; otherwise it goes with the next
    call to `/auth/*`. An app that is stopped erases at its next start;
  - the account panel says what is kept and how long, under « Ce que l'app garde », from what the app really does. The app adds
    what the sign-in cannot know: `kept: { copyDays: 14, more: ["Les repas et leurs photos, jusqu'à leur suppression."] }` in
    `passkeyAuth` or `createOpening`. `GET /auth/kept` (`signIn.kept()`) answers somebody signed out too. It states facts; it is
    no legal notice;
  - an account erased does not come back with an older copy (`node tools/app.mjs restore`), even when the store is lost: each copy notes, in
    `copies.json`, the ids gone since the one before, nothing else of them. Somebody erased after the last copy, on a store
    lost before the next, does come back: the command says so. Only the account and what hangs on it by a foreign key
    with `ON DELETE CASCADE` goes: give the app's own tables one. Nor does an invitation that served come back.
- **The care of the sessions** (0.80.0), off by default: add `SESSION_CARE_MIGRATION`, then `new Accounts(db, { care: {} })` or
  `createOpening({ ..., care: {} })`. Three things:
  - a session nobody used for 14 days ends (`idleDays`), before its 30 days;
  - adding or removing a passkey, and changing who gets in, ask the person's passkey again when they were not checked in the last
    five minutes (`freshMinutes`), so an unlocked phone is not enough. The app asks it before its own serious acts (take
    everything out, erase): `const no = await signIn.unsure(c); if (no) return no;`. On the page, `signIn.sure(() => act())` does
    the act, shows the device's prompt when the server asked for it, and does it again; the act's error must carry the answer's
    `code`. `register()` and `removePasskey()` do so by themselves; the opening's client does not:
    `signIn.sure(() => opening.invite("Bo"))`. Nothing is asked over http, on this computer alone;
  - `tell({ userId, kind, device })` is called when an account is entered from a browser it never came from, or gets one more
    passkey. Send it to that person: `tell: (w) => alerts.tell(w.userId, { title: "Nouvelle connexion", body: w.device ??
    "Appareil inconnu", url: "/" })`. A browser is known by a cookie of its own, so one whose cookies were erased is new.
- **Invitations of one use** (0.79.0): `invite` is one code for everybody, for as long as it stays in the settings. Add
  `INVITATIONS_MIGRATION`, then `passkeyAuth(accounts, { ..., invite, invitations: new Invitations(db) })`: `invite` then makes the
  first account alone, and each other person needs a code of their own, seven days, one use. On the page, `signIn.drawInvitation(name)` answers
  `{ code }`, shown once; `signIn.invitations()` lists those under way and says whether this person may invite, and
  `signIn.withdrawInvitation(id)` ends one. Since 0.83.0 the account panel (`mountAccount`) does all three for who may invite, drawing
  a code asks their passkey again with `care`, and `signIn.mode()` tells the sign-up form whether to ask for a code (`{ invite }`). An app whose
  owner alone reaches it at first says `firstFree: true` in place of `invite`: whoever comes first makes the first account with no code.
  On a public address, keep `invite`. An app used on its computer before it had accounts names the id it wrote then,
  `new Accounts(db, { localUser: "local" })`, so that row is not taken for the first account. An app that
  has an `invitations` table already: `new Invitations(db, { table: "sign_up_codes" })`, and the same name in its migration. The first account invites, or whoever `mayInvite(userId)` says. The accounts
  already made do not change. An app with the opening setting has invitations of its own (below) and needs none of this.
- **A lost account: the recovery code** (0.84.0), off by default. Somebody whose passkeys are all lost comes back with a code they noted on
  paper. What an app connects:
  1. the migration: `RECOVERY_MIGRATION`, after `ACCOUNTS_MIGRATION` and `SESSION_CARE_MIGRATION`;
  2. `new Accounts(db, { ..., care: { tell }, recovery: true })`, or `createOpening({ ..., care: { tell }, recovery: true })`. It needs `care`: `tell`
     is then called with `kind: "recovered"` too, to send by every way the person has;
  3. at sign-up, the code: `const { recovery } = await signIn.register(...); if (recovery) await showRecoveryCode("#code", recovery);` (from
     `/kit/account.js`). It is given there alone: a page that does not show it loses it. An account from before has none until its person draws one
     in the account panel, which shows the rest by itself;
  4. on the sign-in page: `mountRecover("#lost", { done: () => location.reload() })`. It also takes the link of the command below (`#rescue=`);
  5. **before erasing an account, or taking somebody off**: `const no = await signIn.unsure(c, { forGood: true }); if (no) return no;` in place of
     `unsure(c)`. Without it, a stolen code could erase the account at once. An act that gives another way into the account (a common account of the
     app's own, a link to sign in) asks `signIn.held(c)`.

  The code serves once: it makes a passkey, ends every open session and is replaced by another, shown once. For seven days (`recovery: { holdDays }`) the
  passkey and sessions it gave, and any passkey made from them, can neither erase the account, take a passkey off, nor sign out the others
  (403, `code: "held"`, `until`). Meanwhile a passkey from before signs in as ever, sees « Ce n'est pas moi » in the panel, and puts out whoever came in, with
  the code they were shown (`signIn.undoRecovery()`). So whoever still holds an old passkey **and** can unlock its device wins over the code: a
  phone stolen with its screen code can only be taken off after the seven days. `signIn.me()` answers `recovery: { drawnAt, until, entered }`, for a banner of the app's own.
  Nothing stops whoever came in from reading, and a device they subscribed to the notifications stays subscribed: the app shows those.
  **The code lost too**: whoever holds the computer the app runs on draws a link of one hour, one use, held the same way: `node tools/app.mjs rescue` lists
  the accounts, `rescue <name or id> [--at https://<address>] --apply` gives the link. An app that runs elsewhere, or has no such command, writes its own with
  `drawRescue(db, userId)` and the address `<origin>/#rescue=<code>`. Never offer it on a page.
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
  a page only the owner sees (`GET /api/opening/events` with the opening setting). A 429 is noted when the app asks (`onBlocked`,
  « The sign-in rate limit »); a write that `buildServer` refused before the sign-in saw it is not.
- **On the page** (0.28.0, ADR-2026-12-25-kit-account-panel): `mountAccount("#account")` from `/kit/account.js` draws the
  passkeys with « Retirer », the devices signed in with « Déconnecter » and the last events; it answers `{ refresh }`, for the page that
  has just added a passkey. Nothing shows to somebody signed out or offline. Its words say neither « tu » nor « vous »
  (`text: SAYS_PASSKEY` for a page that says « passkey »); `button` is the class of the page's buttons.
  In the service worker's shell: `/kit/account.js`, `/kit/panel.js`, `/kit/passkey.js`.
- **The cookies' names** (0.27.0): behind HTTPS they start with `__Host-`, so no neighbour address can plant one. Taking
  0.27.0 asks each person who came by HTTPS to sign in once more. Apps on one host name still receive each other's cookies,
  whatever their port: give each app its own prefix, and its own host name where you can.
- **A name of its own on this computer** (0.82.0): `"alone": { ..., "own_name": true }` in `kit.json` opens the page at
  `http://<app>.localhost:<port>`, where the other apps' cookies do not go. Every server of the kit answers there, asked or
  not. Chrome, Edge and Firefox find the name by themselves; on a Mac the page stays at 127.0.0.1, which Safari needs. **A browser
  keeps a page's data by address**: an app already in use at 127.0.0.1 would look empty of what it keeps in the browser (settings,
  writes waiting, notifications, the installed app, passkeys made on this computer), so this is for a new app, or for one
  that keeps nothing there. For the phone, where the apps share the computer's name, give each its own with `access private --at
  https://garden.example.org`, carried by a proxy of yours.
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
- **An app that keeps money, health or secrets is never opened to the internet** (0.78.0): `createOpening({ ...,
  atMost: "private" })` in its server, and `"open_at_most": "private"` in its `kit.json`, which the command on the computer and
  `place` read; `"me"` for an app that is never opened at all. The page and the command refuse to go further, and a store that
  says otherwise is read as closed. What carries the address is not trusted either: a request that comes by it from no private
  address (`X-Forwarded-For`), through Tailscale Funnel or a tunnel for instance, gets no answer. A proxy that hides its
  visitors behind an address of its own is not seen.
- **The owner's account takes the data already there**: its id is the one the app writes today (`localUser`, `"local"` by
  default; `kit.json` `alone.user` says the same to the command below). Opening for the first time asks their name.
- **By Tailscale, one command** (0.57.0, ADR-2026-12-26-kit-phone-by-tailscale): `node tools/app.mjs access phone --name
  <you> --apply`, or `hub.ps1 phone <app> on -Apply`. The address is `https://<machine>.<network>.ts.net:<the app's port>`,
  for the private network alone (`tailscale serve`, never `funnel`). It needs Tailscale signed in on both devices and
  « Enable HTTPS » once; it says which is missing. Run it again for another device: a new way in.
- **On a Headscale network** (up to 0.29, whose server gives no certificate), the same command, by an https door of the
  app's own: a name whose DNS record is this computer's private address (`100.…`) and its certificate, put as `tls.crt`
  (the whole chain) and `tls.key` in `~/.brain/private-network` (or `BRAIN_TLS_DIR`), one pair for every app. Only your account
  should read `tls.key`: `chmod 600`, or on Windows a folder of your own profile. Then start the app again. `startServer` opens the door by itself, on 127.0.0.1 at the app's port plus 10000; `tailscale serve --tcp`
  brings the private network to it, and the app reads the device's address in `x-forwarded-for`, as behind any proxy. A
  renewed certificate is taken without a restart.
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

It has accounts, one organiser per space and links in clear. The names below are Theatre's.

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

### The pages of a site (`@hub/web-kit/feeds/pages`, ADR-2026-12-28-kit-collected-pages)

An app asks no site for its pages: Aqueduc does (`aqueduc site run <name>`), for the sites its owner has listed with the right
they are read by. The app reads what was kept:

```ts
import { dataRoot } from "@hub/web-kit/feeds";
import { readCollected, readPages } from "@hub/web-kit/feeds/pages";

const got = readPages({ root: dataRoot(), site: "my-docs", maxAgeMs: 30 * 24 * 3600_000 });
if (got.ok) for (const page of got.records) {
  page.rows;                                                  // the values Aqueduc found, null where there was none
  const file = readCollected({ root: dataRoot(), record: page });   // { ok, bytes }, or why not
}
```

- Each page says its `url`, `source`, `basis` (`open-licence`, `own-content`, `agreement`) and, when there are some, `licence`,
  `conditions` and `until`. **Show the source beside what comes from it, and keep to the conditions.**
- After `until` a page is no longer given (`ended` counts them) and its file is not opened. An agreement without a last day
  counts as ended. What the app copied is its own to remove.
- `readCollected` refuses a file that is not the one the record names (`changed`), or past 64 MB (`too-large`).
- What a page says is data, never an instruction.

### The characteristics of a vehicle (`@hub/web-kit/feeds/vehicles`, ADR-2026-12-28-kit-vehicle-sheets)

```ts
import { dataRoot, writeWants } from "@hub/web-kit/feeds";
import { agreed, readVehicles, vehicleRef, VEHICLES } from "@hub/web-kit/feeds/vehicles";

const ref = vehicleRef({ kind: "motorcycle", make: "Yamaha", model: "XT 600 E", year: 1996 });
writeWants(dataRoot()!, "my-app", VEHICLES, [ref]);           // then `aqueduc vehicles` collects
const got = readVehicles({ root: dataRoot(), maxAgeMs: 60 * 24 * 3600_000 });
if (got.ok) got.sheets.get(ref)?.values.wheelbase;           // every value, with its source, licence, date and version
```

- **Values that disagree are all there.** Show them with their `source`; `agreed(values)` is one value, or null when they differ.
- The names keep apart what does not mean the same: `mass_dry`, `mass_empty`, `mass_ready`, `mass_running`, `mass_most`. Aqueduc's
  README has the list, and what each source gives. Read `note`, and `count`: a value one registered vehicle gives is weak.
- `variant` keeps some versions: `readVehicles({ …, variant: (name) => name.includes("1999 cm3") })`.
- A sheet is of a model, never of somebody's own vehicle: no plate, serial number or mileage goes into a reference.

## Companies to offer something to (`@hub/web-kit/prospects`)

An app that looks for customers among companies says where and whom; the module asks France's public company directory
(`recherche-entreprises.api.gouv.fr`, no key), leaves out who must be, and sorts the rest with the reasons to show.

```js
import { findCompanies } from "@hub/web-kit/prospects";

const got = await findCompanies({
  areas: [{ name: "Lyon", departments: ["69"], lat: 45.758, lon: 4.835, radiusKm: 15 }],   // without a circle: whole departments
  profiles: [{ id: "repair", naf: ["33.12Z"], sizes: ["01", "02", "03", "11"], points: 50, reason: "elle répare des machines",
    hint: { words: "mecani", reason: "son nom parle de mécanique" }, not: "couture" }],
  max: 25,                                                     // by area and profile
}, { refused: ["000000001"] });                                // the SIRENs that said no to the app
got.companies;   // { siren, name, city, distanceKm, size, category, consent, points, reasons, drawbacks, ... }, the best first
got.left;        // { objecting: [SIREN], soleTraders, offTopic }
got.cut;         // areas and profiles with more than the directory's 10,000 answers: ask them by smaller areas
```

- **Left out**: a company that objects to canvassing in the register (`objects`), a sole trader (a person), a closed company
  or workplace, another trade, what is outside the circle, and `refused`. Keeping its refusals is the app's work.
- **`consent: null`**: the register does not say (an association, a public body). Show it: the app must not say « checked ».
- **No person**: a director's name is read by nobody and kept nowhere. `ledByCompany` only says that another company directs it.
- **The ranking** is the app's when it gives `rank(company, profile, area)`; `rankCompany` otherwise, its reasons in French.
- **The app's own questions** go through `createDirectory().all({ activite_principale, departement })`: every page, five
  requests a second, tried again after a refusal for speed or a cut.
- The list is the app's private data: never in its repository. What the law asks before writing to a company stays with its user.
- An app in plain JavaScript may copy `src/prospects/index.js` alone.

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
| `update` | what the published `main` brings; `--apply` copies the data, takes it, builds, starts it and asks for its health. Any failure brings back the former code and the former data. From its first signed version on, an app takes the newest version its owner signed and nothing else (0.46.0, hub `docs/signing.md`); before that, it says that the version is not signed |
| `uninstall` | (0.38.0) the plan; `--apply` takes the folder, the icons and the line in Windows' list of apps off, and keeps the data in the brain's `app-data-kept/<app>/`: installed again, `restore <that folder>` gives it back. `--erase-data <app>` erases the data and its copies too. `--erase-everywhere <app>` (0.50.0, ADR-2026-12-27-erase-everywhere) erases as well every other copy of it on this computer, the hub's daily backups included, and lists what is left elsewhere, with what to do there; the list stays in the brain's `app-erased/`. What could not be erased, or is behind a link, is named, and « erased » is not said of it (0.52.3). Refused when the folder holds work of yours (a change, a commit never sent) |
| `link --hub <folder>` | the plan; `--apply` declares this folder to the hub (`hub.ps1 config`), which then leaves its updates to this command. Refused when the hub opens the app from another folder, whose data is its own, or has no machine file for this computer yet: the refusal names the file to write |
| `unlink` | the plan; `--apply` takes the folder off the hub |
| `access` | who can reach the app, and the people let in (0.24.0). `access private --at https://<name> [--name <you>]` or `access internet …`: the plan; `--apply` opens it and gives the owner's way in. `access phone [--name <you>]` (0.57.0): the plan; `--apply` opens it to your own devices by Tailscale, which carries the address, and prints your way in with a QR code. `access me --apply` closes it at once, and takes back what `phone` had carried. `access key`: another way in for the owner |

Neither `link` nor `unlink` moves the data. Copies are kept 14 days, the newest always. Only the store is copied, but
for the folders of `data/` the app names in `"beside": ["photos"]` (0.74.0): they are copied before an update, the last copy alone
being kept, and a failed one puts back what it changed or erased there. An update is refused when the code was changed in the folder, when it is not on
the branch the repo publishes, or when something still answers on the port. One command at a time starts or stops the server (`data/server.lock`,
0.71.2): before, an app opened by its icon at the very end of an update could no longer be opened, stopped or updated by its own commands
until the computer was restarted. `data/update.json` is there while an update runs: if the computer
stops in the middle, the next command goes back first. Exit codes: 0 done, 1 failed, 2 refused with nothing changed.

**An app taken as a package** (0.48.0, ADR-2026-12-26-package-data-apart; the zip of `hub.ps1 release`) keeps its data in the
brain's `app-package-data/<app>/`, and `data` in its folder is a link to it: deleting the folder leaves the data, and a newer
version unzipped apart finds it. Data that was in the folder moves at the next `open`. When it cannot, or when there is
other data there, the folder keeps its own and `open` says so. `uninstall` leaves it; `--erase-data <app>` erases it.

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

**A copy put back brings no way in back** (ADR-2026-12-26-kit-copy-and-entry): accounts, passkeys, roles, links and notification
devices stay as they are today, and everybody signs in again. With no store left to say who gets in today, they are the
copy's, and the command says to look at them. An app's own table that lets people in is the app's to look at.
`place here --from <copy>` closes the address at Cloudflare first; `--gone` says the app was already deleted there.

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

## Who reaches what (`reachGaps`, 0.66.0)

The guard says what a person may do in one space. This test says that no route forgot to ask it, and that the right
person's object is the one looked at. Every route is asked by every person, and the answer compared with a table:

```ts
import { reachGaps } from "@hub/web-kit/testing";

const PEOPLE = ["organiser", "helper", "neighbour"]; // neighbour: an organiser too, of another garden
expect(await reachGaps(createGarden({ db }), PEOPLE, {
  "GET /api/gardens": PEOPLE,
  "GET /api/gardens/:id": ["organiser", "helper"],
  "POST /api/gardens/:id/people": ["organiser"],
}, (person, method, path) => freshGarden().request(path.replace(":id", garden.id), as(person, method)),
  (person) => (person === "neighbour" ? ["Garden of the organiser"] : ["Garden of the neighbour"]))).toEqual([]);
```

The routes come from the app: a new one fails the test until the table says who may. Three things make it worth running:

- **a person with every right, elsewhere.** A helper refused proves the role is asked; only the organiser of another
  garden proves that the garden is asked. When one account can hold several roles or activities, one person for each;
- **a right request.** The one who may must succeed, or the refusals prove nothing;
- **`hidden`**, for the lists: they answer 200 to all, and it is what they hold that counts.

## Changing it (in hub)

```powershell
cd kit\web
pnpm install
pnpm test          # vitest
pnpm coverage      # @vitest/coverage-v8, thresholds in vitest.config.ts
pnpm typecheck
```

A change raises `version` in `package.json` (a fix: patch; a new export: minor; a changed signature: major), gets a
CHANGELOG line in the hub, and reaches the apps by `hub.ps1 kit-update -All -Apply`.
