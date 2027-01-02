// Where the app lives (ADR-2026-12-26-kit-place): this computer, one's own network, Cloudflare, or a server.
//
//   node tools/app.mjs place                                                  the choices, and the one in force
//   node tools/app.mjs place network    --at <https address> [--name <you>] [--apply]
//   node tools/app.mjs place cloudflare --at <https address> [--name <you>] [--apply | --rehearse]
//   node tools/app.mjs place server     --at <https address> [--name <you>] [--apply]
//   node tools/app.mjs place here [--from <copy>] [--gone] [--apply]          the data back on this computer; --gone: the app
//                                                                             was already deleted at Cloudflare
//   node tools/app.mjs place key                                              another way in for the owner, on Cloudflare
//
// The data goes as a checked copy of the store, comes back as one, and lives in one place at a time.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Exec } from "../ai/node.ts";
import { openingStore, publicOrigin, type Level, type OpeningState } from "../opening/state.ts";
import { openSqlite, sqliteDb } from "../store/sqlite-node.ts";
import { Cloudflare, type Database } from "./cloudflare.ts";
import { Refused, type AloneConfig } from "./config.ts";
import { copiesOf, copyStore, goneSince, putBack, samePeople } from "./copies.ts";
import { keptData } from "./uninstall.ts";
import { contentOfFile, differences, readStore } from "./dump.ts";
import { asToday } from "./entry.ts";
import { answering, startServer, stopServer } from "./server.ts";
import { layServer } from "./server-place.ts";

export type Place = "here" | "cloudflare" | "server";
export interface Placed {
  place: Place;
  /** The https address people come to. */
  origin?: string;
  /** Cloudflare: the database in service, and the one before the last restore. */
  database?: { name: string; id: string };
  former?: { name: string; id: string };
}

const placeFile = (cfg: AloneConfig) => join(cfg.root, "data", "place.json");

export function readPlace(cfg: AloneConfig): Placed {
  if (!existsSync(placeFile(cfg))) return { place: "here" };
  const said = JSON.parse(readFileSync(placeFile(cfg), "utf8")) as Placed;
  if (said.place !== "cloudflare" && said.place !== "server") throw new Refused(`${placeFile(cfg)} names a place this version does not know: ${String(said.place)}`);
  return { ...said, origin: publicOrigin(said.origin) };
}
export function writePlace(cfg: AloneConfig, placed: Placed): void {
  if (placed.place === "here") return rmSync(placeFile(cfg), { force: true });
  writeFileSync(placeFile(cfg), JSON.stringify(placed, null, 2) + "\n", "utf8");
}

export interface PlaceContext {
  cfg: AloneConfig;
  exec: Exec;
  platform: string;
  say: (line: string) => void;
  waitMs: number | undefined;
  addressWaitMs: number | undefined;
  apply: boolean;
  linked: boolean;
  /** Stops the app however it was started here. */
  stop: () => Promise<unknown>;
}
export interface PlaceAsk {
  what: string | undefined;
  at: string | undefined;
  name: string | undefined;
  from: string | undefined;
  /** here: the app is no longer at Cloudflare, there is nothing to close. */
  gone: boolean;
  rehearse: boolean;
}

/** Work on a store's opening (../opening); null when the store has no such setting. */
async function withOpening<T>(file: string, localUser: string, work: (s: ReturnType<typeof openingStore>) => Promise<T>): Promise<T | null> {
  const db = openSqlite(file);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'opening'").get()) return null;
    return await work(openingStore(sqliteDb(db), { localUser }));
  } finally {
    db.close();
  }
}

/** What the kit itself keeps under data/, which stays on this computer. */
const OURS = new Set(["alone.json", "backups", "bucket", "kit-replaced", "kit.json", "place", "place.json", "pnpm-lock.before", "server.json", "server.lock", "server.log", "server.log.1", "update-asked.json", "update.json", "update.log"]);

/** An app installed a moment ago has no store yet: its first start makes it. */
export async function firstStart({ cfg, waitMs, exec, platform }: PlaceContext): Promise<void> {
  if (existsSync(cfg.store)) return;
  if ((await answering(cfg)) !== "none") throw new Refused(`another program uses port ${cfg.port}`);
  await startServer(cfg, waitMs);
  await stopServer(cfg, exec, platform);
}

/** Refuses an app whose data would not travel whole, or that would let anybody in. Makes the store of a new app. */
async function movable(c: PlaceContext): Promise<void> {
  const { cfg } = c;
  if (c.linked) throw new Refused("the hub opens this app here and would go on doing so: node tools/app.mjs unlink --apply first");
  if (cfg.python) throw new Refused("this app has a Python part, which only runs on this computer for now");
  if (cfg.folder) throw new Refused(`this app keeps data in ${cfg.folder}, which would stay behind`);
  await firstStart(c);
  const store = relative(join(cfg.root, "data"), cfg.store);
  const left = readdirSync(join(cfg.root, "data")).filter((n) => !OURS.has(n) && n !== store && n !== `${store}-wal` && n !== `${store}-shm`);
  if (left.length) throw new Refused(`only the store travels, and this app also keeps ${left.join(", ")} in data/, which would stay behind`);
  if ((await withOpening(cfg.store, cfg.localUser, (s) => s.read())) === null) throw new Refused("this app has no sign-in (@hub/web-kit/opening): whoever has the address would read everything");
}

/**
 * A copy made ready for its new home: opened there, with the owner's way in, for who gets in as `today` says (./entry.ts).
 * The copy itself is not changed.
 */
async function seedFrom(cfg: AloneConfig, copy: string, today: string, origin: string, name: string | undefined, level: Level = "internet"): Promise<{ seed: string; key: string }> {
  const seed = join(cfg.root, "data", "place", "seed.db");
  mkdirSync(join(cfg.root, "data", "place"), { recursive: true, mode: 0o700 });
  dropSeed(cfg);
  copyFileSync(copy, seed);
  try {
    asToday(seed, today, goneSince(cfg, copy));
    const key = await withOpening(seed, cfg.localUser, async (s) => {
      await s.open("internet", origin, name);
      const key = await s.ownerKey();
      if (level === "me") await s.close(); // its owner had closed it: it stays so
      return key;
    });
    if (key === null) throw new Refused("this copy is from before the app had a sign-in: it cannot be put at an address");
    return { seed, key };
  } catch (e) {
    dropSeed(cfg);
    throw e;
  }
}
function dropSeed(cfg: AloneConfig): void {
  for (const end of ["", "-wal", "-shm"]) rmSync(join(cfg.root, "data", "place", `seed.db${end}`), { force: true });
}

const cloudOf = (c: PlaceContext, { origin, database }: Placed, rehearse = false) => new Cloudflare(c.cfg, { exec: c.exec, platform: c.platform, origin: origin!, rehearse, database });

/** After a failure: what can still be set right is, and the first error is the one told, with how that went. */
async function afterFailure(e: unknown, work: () => Promise<unknown>, done: string, not: string): Promise<never> {
  const said = await work().then(() => done, (again: unknown) => `${not} (${(again as Error).message})`);
  throw new Error(`${(e as Error).message}. ${said}`, { cause: e });
}

const CHOICES = [
  "network     this computer keeps the app and the data; your own devices reach it by an https address of your private network",
  "cloudflare  the app and the data on your Cloudflare account; it answers with this computer off",
  "server      the app and the data on a Linux server of yours; it answers with this computer off",
  "here        this computer alone",
];

export async function place(c: PlaceContext, ask: PlaceAsk): Promise<void> {
  const { cfg, say, apply } = c;
  const now = readPlace(cfg);
  if (ask.rehearse && ask.what !== "cloudflare") throw new Refused("--rehearse is for cloudflare alone");
  if (ask.gone && (ask.what !== "here" || !ask.from || now.place !== "cloudflare")) throw new Refused("--gone goes with place here --from <copy>, for an app already deleted at Cloudflare");
  if ((ask.what === "cloudflare" || ask.what === "server") && cfg.atMost !== "internet") throw new Refused(`this app is never opened to the internet, for what it keeps (kit.json open_at_most: ${cfg.atMost})`);
  switch (ask.what) {
    case undefined:
      say(now.place === "here" ? "lives on this computer (access says who reaches it)" : `lives on ${now.place === "server" ? "your server" : "Cloudflare"}, at ${now.origin}`);
      for (const line of CHOICES) say(`  ${line}`);
      return say("place <one of them> --at https://<a name of its own> says what it would do; --apply does it");
    case "cloudflare":
      return toCloudflare(c, ask, now);
    case "server":
      return toServer(c, ask, now);
    case "here":
      return home(c, ask, now);
    case "key": {
      if (now.place !== "cloudflare") throw new Refused(now.place === "server" ? "ask the server: sudo sh install.sh key" : "node tools/app.mjs access key gives it on this computer");
      return say(`your way in, for ten minutes and one use: ${now.origin}/#key=${await cloudOf(c, now).ownerKey(cfg.localUser)}`);
    }
    default:
      throw new Refused(`unknown place: ${ask.what} (here | network | cloudflare | server | key)${apply ? ": nothing was changed" : ""}`);
  }
}

/** The address asked, of its own: passkeys belong to a name, so moving to another one means making them again. */
async function addressFor(c: PlaceContext, at: string | undefined): Promise<string> {
  const before = await withOpening(c.cfg.store, c.cfg.localUser, (s) => s.read());
  const origin = publicOrigin(at ?? before?.origin);
  if (before?.origin && before.origin !== origin) c.say(`the address changes, from ${before.origin}: each person makes a new passkey, and you invite them again`);
  return origin;
}

async function toCloudflare(c: PlaceContext, ask: PlaceAsk, now: Placed): Promise<void> {
  const { cfg, say, apply } = c;
  if (now.place === "server") throw new Refused("the app lives on your server: bring it back first (place here --from <copy>)");
  if (now.place === "cloudflare") {
    if (ask.rehearse) throw new Refused("the app already lives on Cloudflare");
    if (ask.at && publicOrigin(ask.at) !== now.origin) throw new Refused(`the app lives at ${now.origin}: place here --apply, then place cloudflare --at the new address`);
    if (!apply) return say(`would send this version of the code to ${now.origin}, after a copy of the data and the new migrations. --apply does it`);
    const cloud = cloudOf(c, now);
    say(`the data from before: ${await cloud.pull()}`);
    await cloud.publish(now.database!);
    return say(`this version is on Cloudflare, at ${now.origin}`);
  }
  await movable(c);
  const origin = await addressFor(c, ask.at);
  const cloud = cloudOf(c, { place: "cloudflare", origin }, ask.rehearse);
  cloud.ready();
  await withOpening(cfg.store, cfg.localUser, (s) => s.plan(origin, ask.name));
  if (!apply && !ask.rehearse) {
    say(`would move the app and its data to your Cloudflare account, open to the internet at ${origin}, everybody signing in:`);
    for (const line of ["this app stopped, and its data copied", "a new D1 database made there, filled, read back and compared with the copy", "the app published at the address", "this computer keeps the copy, and opens the address from now on"]) say(`  ${line}`);
    return say("it uses the account of `wrangler login`. --rehearse tries it all here, without an account; --apply does it");
  }
  if (!ask.rehearse) await c.stop();
  const copy = copyStore(cfg)!;
  const { seed, key } = await seedFrom(cfg, copy, copy, origin, ask.name);
  try {
    const database = await cloud.fill(seed);
    say(`${database.name}: filled, read back, the same as the copy`);
    if (ask.rehearse) {
      say(`rehearsed on this computer; nothing left it, and the app here was not touched. To look at it: ${cloud.serveLine()}`);
      return say(`the way in there: ${origin}/#key=${key}`);
    }
    try {
      await cloud.publish(database);
    } catch (e) {
      // It may have been published all the same: then it answers nobody, since the app is still here.
      await afterFailure(e, () => cloud.close(), `The app stays here; nobody gets in at ${origin}. The database ${database.name} is yours to delete there`, `The app stays here, and ${origin} could not be closed: delete the app ${cfg.app} and the database ${database.name} there`);
    }
    writePlace(cfg, { place: "cloudflare", origin, database });
  } finally {
    dropSeed(cfg);
  }
  say(`lives on Cloudflare, at ${origin}${(await cloud.answers(c.addressWaitMs)) ? "" : " (it does not answer yet: a new name can take some minutes)"}`);
  say(`your way in, for ten minutes and one use: ${origin}/#key=${key} (another: place key)`);
  say(`the data it left with: ${copy}`);
}

async function toServer(c: PlaceContext, ask: PlaceAsk, now: Placed): Promise<void> {
  const { cfg, say, apply } = c;
  if (now.place === "cloudflare") throw new Refused("the app lives on Cloudflare: place here --apply first");
  const again = now.place === "server";
  if (again && ask.at && publicOrigin(ask.at) !== now.origin) throw new Refused(`the app lives at ${now.origin}: bring it back first (place here --from <copy>)`);
  if (!again) await movable(c);
  const origin = again ? now.origin! : await addressFor(c, ask.at);
  if (!again) await withOpening(cfg.store, cfg.localUser, (s) => s.plan(origin, ask.name));
  if (!apply) {
    say(again ? `would prepare this version of the code for your server; its data there is not touched. --apply does it` : `would stop the app here and prepare a folder to carry to your server, with the app and its data, for ${origin}. Nothing is sent: you carry it. --apply does it`);
    return;
  }
  let copy: string | null = null, seed: string | null = null;
  if (!again) {
    await c.stop();
    copy = copyStore(cfg)!;
    seed = (await seedFrom(cfg, copy, copy, origin, ask.name)).seed;
  }
  try {
    const folder = layServer(cfg, origin, seed);
    writePlace(cfg, { place: "server", origin });
    say(`ready to carry: ${folder}${seed ? " (it holds the data: delete it once it is there)" : " (the code alone)"}`);
    say(`there, in the folder: sudo sh install.sh, the plan; sudo sh install.sh --apply; then sudo sh install.sh key, your way in`);
    if (copy) say(`the data it left with: ${copy}. To give up: place here --from ${copy} --apply`);
  } finally {
    dropSeed(cfg);
  }
}

/** The data back on this computer, closed to the others until `access` or `place` opens it again. */
async function home(c: PlaceContext, ask: PlaceAsk, now: Placed): Promise<void> {
  const { cfg, say, apply } = c;
  if (now.place === "here") throw new Refused("the app already lives here (access me closes it to other devices; restore puts a copy back)");
  if (now.place === "server" && !ask.from) throw new Refused("bring its last copy from the server first (sudo sh install.sh copy says where it is), then: place here --from <that file> --apply");
  const cloud = now.place === "cloudflare" && !ask.gone ? cloudOf(c, now) : null;
  const from = ask.from ? findCopy(cfg, ask.from) : null;
  if (!apply) return say(`would ${cloud ? `close ${now.origin}, bring its data here` : ""}${cloud && from ? " as a copy, " : ""}${from ? `put ${from} back here` : ""}, for this computer alone. --apply does it`);
  let copy = from;
  // The copy never vouches for itself: with nothing else to say who gets in today, that is said.
  if (!cloud) await putStore(c, from!, { level: "me", origin: now.origin! }, null);
  else {
    const level = await cloud.level();
    // Closed first, whichever copy is taken: nobody writes there what this computer would miss, and nobody is left there.
    await cloud.close();
    try {
      const there = await cloud.pull().catch((e: unknown) => {
        if (!from) throw e;
        say(`what is at ${now.origin} could not be copied here (${(e as Error).message}): its database ${now.database!.name} still has it`);
        return null;
      });
      if (there && from) say(`what was at ${now.origin}, copied here: ${there}`);
      copy = from ?? there!;
      await putStore(c, copy, { level: "me", origin: now.origin! }, there);
    } catch (e) {
      await afterFailure(e, () => cloud.putBack(level), `${now.origin} is as it was`, `${now.origin} is still closed: the same command again puts it right, or brings the app here`);
    }
  }
  writePlace(cfg, { place: "here" });
  say(`lives on this computer again, for it alone; its data: ${copy}`);
  if (cloud) say(`Cloudflare still holds the app, closed, and its database ${now.database!.name}: yours to delete there once all is well here`);
  else if (ask.gone) say(`nothing was asked of Cloudflare: if the app is still at ${now.origin}, it is still open. Delete it there`);
  else say("the server still runs it if you did not stop it: sudo systemctl disable --now " + cfg.app);
}

/** A copy by its path, or by its name in data/backups; the newest when none is asked. */
export function findCopy(cfg: AloneConfig, asked: string | undefined): string {
  const newest = copiesOf(cfg)[0];
  if (!asked && !newest) throw new Refused(`there is no copy yet${keptData(cfg.app).map((k) => `; data kept when the app was taken off: restore "${k}"`).join("")}`);
  const file = !asked ? join(cfg.copies, newest!) : [resolve(asked), join(cfg.copies, asked), join(cfg.olderCopies, asked)].find((f) => existsSync(f));
  if (!file) throw new Refused(`no such copy: ${asked}`);
  checkCopy(cfg, file);
  return file;
}

/** Refuses a file that is not a whole store of this version of the app, or an older one. */
function checkCopy(cfg: AloneConfig, file: string): void {
  let applied: string[];
  try {
    applied = readStore(file, (db) => {
      if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") throw new Error("damaged");
      if (!db.prepare("SELECT 1 FROM sqlite_schema").get()) throw new Error("empty");
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = '_migrations'").get()) return []; // an app with a list of its own
      return (db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((m) => m.name);
    });
  } catch (e) {
    throw new Refused(`${file} is not a whole copy of an app's data (${(e as Error).message})`);
  }
  const dir = join(cfg.root, "migrations");
  // migrate()'s own rule (../store/sqlite-node.ts): one the app lacks, but earlier in the order, is a file it renamed.
  const last = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".sql")).sort().at(-1);
  const newer = applied.filter((m) => last === undefined || m > last);
  if (newer.length) throw new Refused(`${file} comes from another app or a newer version (${newer.join(", ")}): update first`);
}

/** Who reaches the app here now; null when no store can say it. */
const openingOf = (cfg: AloneConfig): Promise<OpeningState | null> => (existsSync(cfg.store) && !isDamaged(cfg.store) ? withOpening(cfg.store, cfg.localUser, (s) => s.read()) : Promise.resolve(null));

/**
 * Puts a copy in the store's place, proves the app starts on it, and goes back to what was there otherwise. Who reaches
 * the app is not in the copy's hands: `opening` is kept as it was, when there is one to keep, and who gets in is as
 * `today` says, the store it replaces when it is not given (./entry.ts).
 */
async function putStore(c: PlaceContext, copy: string, opening: OpeningState | null, today?: string | null): Promise<string | null> {
  const { cfg } = c;
  await c.stop();
  if ((await answering(cfg)) !== "none") throw new Refused(`something still answers on port ${cfg.port}: stop it first, nothing was changed`);
  // The store of today is the one it goes back to, were it a damaged one.
  const broken = existsSync(cfg.store) && isDamaged(cfg.store);
  const aside = existsSync(cfg.store) ? await copyAside(c) : null;
  try {
    putBack(cfg, copy);
    const lost = differences(contentOfFile(copy), contentOfFile(cfg.store));
    if (lost.length) throw new Error(`the store is not the copy: ${lost.join(", ")}`);
    if (!asToday(cfg.store, today !== undefined ? today : broken ? null : aside, goneSince(cfg, copy)) && hasWaysIn(copy)) {
      c.say("nothing here says who gets in today: whoever could when this copy was made can again, a device taken off since included, and a person too if no copy was made after they left. Look at the people and their devices");
    }
    if (opening) {
      await withOpening(cfg.store, cfg.localUser, async (s) => {
        if (opening.level === "me") return s.close();
        const owner = (await s.people()).some((p) => p.owner);
        if (owner) return s.open(opening.level, opening.origin);
        c.say("this copy is from before the app was opened: it is closed to other devices, open it again with access");
        return s.close();
      });
    }
    await startServer(cfg, c.waitMs);
    await stopServer(cfg, c.exec, c.platform);
    samePeople(cfg);
  } catch (e) {
    await stopServer(cfg, c.exec, c.platform);
    putBack(cfg, aside);
    if (aside) for (const end of STORE_FILES) if (existsSync(aside + end)) copyFileSync(aside + end, cfg.store + end);
    throw new Error(`the copy was not taken, the data from before is back: ${(e as Error).message}`, { cause: e });
  }
  return aside;
}

/** What is here, kept before another store takes its place. Whole, it is copied or nothing goes on; damaged, its files are kept. */
async function copyAside(c: PlaceContext): Promise<string> {
  for (let again = 3; ; again--) {
    try {
      return copyStore(c.cfg)!;
    } catch (e) {
      if (isDamaged(c.cfg.store)) break;
      if (!again) throw e;
      // A disk that does not answer now is not a damaged store.
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const file = join(c.cfg.copies, `damaged-${new Date().toISOString().replace(/[:.]/g, "")}.db`);
  mkdirSync(c.cfg.copies, { recursive: true, mode: 0o700 });
  for (const end of STORE_FILES) if (existsSync(c.cfg.store + end)) copyFileSync(c.cfg.store + end, file + end);
  c.say(`the data here is damaged; kept as it is in ${file}`);
  return file;
}
const STORE_FILES = ["-wal", "-shm", ""];
const hasWaysIn = (file: string) =>
  readStore(file, (db) => ["credentials", "push_subscriptions", "alert_ways"].some((t) => db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(t) !== undefined && db.prepare(`SELECT 1 FROM ${t}`).get() !== undefined));

/** Whether SQLite itself says the store is no whole database (SQLITE_CORRUPT, SQLITE_NOTADB, or its own check). */
function isDamaged(file: string): boolean {
  try {
    return readStore(file, (db) => db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok");
  } catch (e) {
    return [11, 26].includes(((e as { errcode?: number }).errcode ?? 0) % 256);
  }
}

/** `restore`: a copy back in the place where the app lives. */
export async function restore(c: PlaceContext, asked: string | undefined): Promise<{ done: boolean }> {
  const { cfg, say, apply } = c;
  if (cfg.folder) throw new Refused(`this app keeps data in ${cfg.folder} too: the hub's backup puts both back`);
  const now = readPlace(cfg);
  if (now.place === "server") throw new Refused("the app lives on your server: there, sudo sh install.sh restore <copy> --apply");
  const kept = asked && existsSync(join(asked, "kept.json")) ? readKept(cfg, asked) : null;
  const copy = findCopy(cfg, kept ? join(kept.folder, "store.db") : asked);
  const rows = (content: Record<string, string>) => Object.entries(content).filter(([, v]) => /^\d+ [0-9a-f]{64}$/.test(v)).map(([k, v]) => `${k} ${v.split(" ")[0]}`).join(", ");
  say(`the copy ${copy} is whole: ${rows(contentOfFile(copy))}`);
  if (!apply) {
    say(`would put it ${now.place === "cloudflare" ? `at ${now.origin}, in a new database` : "here"}, what is there kept aside. --apply does it`);
    return { done: false };
  }
  if (kept?.files.length && now.place !== "here") throw new Refused("this data has files beside the store, which go nowhere but here");
  if (now.place === "here") {
    // The files first: one that is already here is never written over.
    if (kept) say(`${putFiles(cfg, kept)} of ${kept.files.length} files put back beside the store`);
    const aside = await putStore(c, copy, await openingOf(cfg));
    say(`restored, and the app starts on it; the data from before: ${aside ?? "there was none"}`);
    return { done: true };
  }
  const cloud = cloudOf(c, now);
  // Closed meanwhile: what is written, and who is taken off, would otherwise be missed.
  const level = await cloud.level();
  await cloud.close();
  let database: Database | null = null;
  try {
    const before = await cloud.pull();
    say(`the data from before: ${before}`);
    const { seed } = await seedFrom(cfg, copy, before, now.origin!, undefined, level);
    database = await cloud.fill(seed);
    await cloud.publish(database);
  } catch (e) {
    const made = database;
    await afterFailure(e, async () => {
      if (made) {
        cloud.use(made);
        await cloud.close();
      }
      cloud.use(now.database!);
      await cloud.putBack(level);
      if (made) await cloud.publish(now.database!);
    }, `${now.origin} is on its former database again`, `${now.origin} may answer nobody: place cloudflare --apply publishes it again on its former database`);
  }
  try {
    writePlace(cfg, { ...now, database: database!, former: now.database! });
    say(`restored at ${now.origin}: ${database!.name} filled, read back, the same as the copy. The former database, ${now.database!.name}, is yours to delete there; everybody signs in again${level === "me" ? ". The address was closed, and still is" : ""}`);
  } finally {
    dropSeed(cfg);
  }
  return { done: true };
}

/** The data an uninstallation kept (./uninstall.ts). */
function readKept(cfg: AloneConfig, folder: string): { folder: string; files: string[] } {
  const said = JSON.parse(readFileSync(join(folder, "kept.json"), "utf8")) as { app?: unknown; files?: Record<string, string> };
  if (said.app !== cfg.app) throw new Refused(`${folder} holds the data of ${String(said.app)}, not of ${cfg.app}`);
  return { folder: resolve(folder), files: Object.keys(said.files ?? {}) };
}
function putFiles(cfg: AloneConfig, kept: { folder: string; files: string[] }): number {
  const data = join(cfg.root, "data");
  let n = 0;
  for (const rel of kept.files) {
    const to = resolve(data, rel);
    if (!to.startsWith(data + sep)) throw new Refused(`${rel} is not a file of data/`);
    if (existsSync(to)) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(kept.folder, "data", rel), to);
    n++;
  }
  return n;
}

/** `copy`, for an app that lives elsewhere: null when it lives here. */
export async function copyFromPlace(c: PlaceContext): Promise<string | null> {
  const now = readPlace(c.cfg);
  if (now.place === "server") throw new Refused("the app lives on your server, which copies its data each day: sudo sh install.sh copy says where");
  return now.place === "cloudflare" ? cloudOf(c, now).pull() : null;
}
