// Who can reach the app, from the computer that runs it (ADR-2026-12-25-kit-opening-setting): the setting the
// app's page changes (../opening), read and written in the store itself. So it works while the app runs or not, and the
// computer's holder can always close it, or come back in after a lost passkey.
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { openSqlite, sqliteDb } from "../store/sqlite-node.ts";
import { openingStore, type OpeningStore } from "../opening/state.ts";
import { certificateFolder, doorPort, keyOpenToOthers } from "./certificate.ts";
import { hereOf, Refused, type AloneConfig } from "./config.ts";
import { qrLines } from "./qr.ts";
import { answering } from "./server.ts";
import type { Tailscale } from "./tailscale.ts";

/** Runs `work` on the opening's rows; null when the store has none (no store yet, or an app without the setting). */
async function withOpening<T>(cfg: AloneConfig, work: (store: OpeningStore) => Promise<T>): Promise<T | null> {
  if (!existsSync(cfg.store)) return null;
  const db = openSqlite(cfg.store);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'opening'").get()) return null;
    return await work(openingStore(sqliteDb(db), { localUser: cfg.localUser, atMost: cfg.atMost }));
  } finally {
    db.close();
  }
}

/** The owner's way in, once, when the app is opened to others; null when it asks nobody to sign in. */
export const ownerKeyOf = (cfg: AloneConfig): Promise<string | null> => withOpening(cfg, async (s) => ((await s.read()).level === "me" ? null : s.ownerKey()));

/** One line for `status`; null for an app without the setting. */
export const accessLine = (cfg: AloneConfig): Promise<string | null> =>
  withOpening(cfg, async (s) => {
    const { level, origin } = await s.read();
    if (level === "me") return "opened to this computer alone";
    const others = (await s.people()).filter((p) => !p.owner);
    return `opened (${level}) at ${origin}, to you and ${others.length} other${others.length === 1 ? "" : "s"}`;
  });

export interface AccessAsk {
  /** `me`, `phone`, `private`, `internet`, `key`, or nothing to read it. */
  what: string | undefined;
  origin: string | undefined;
  name: string | undefined;
  apply: boolean;
}

/** One link, and its code for the phone's camera. */
function sayLink(link: string, say: (line: string) => void): void {
  say(link);
  for (const line of qrLines(link)) say(line);
}

const listens = (port: number) =>
  new Promise<boolean>((done) => {
    const s = connect(port, "127.0.0.1", () => { s.destroy(); done(true); });
    s.on("error", () => done(false));
  });

const CARRIED = {
  nothing: "Tailscale does not carry this address here: another device gets no answer, unless something else carries it",
  private: "Tailscale carries it to your private network alone",
  internet: "WARNING: Tailscale Funnel gives the app to the whole internet",
  other: "Tailscale serves something else on this port",
  unknown: "Tailscale does not say whether it carries this address (tailscale serve status)",
};

/** Takes back the address Tailscale carries to the app, so that no other program gets it with the port; nothing else is touched. */
export async function withdraw(tailscale: Tailscale, say: (line: string) => void): Promise<void> {
  const done = await tailscale.withdraw().catch(() => null);
  if (!done) return say("Tailscale does not say whether it still carries the address: tailscale serve status shows it");
  if (done.gone) say("Tailscale no longer carries the address");
  if (done.kept) say(`Tailscale kept the address, which the app refuses. By hand: ${done.kept}`);
  if (done.funnel) say(`WARNING: Tailscale Funnel still leads from the whole internet to this app's port, for whatever answers there. Close it: ${done.funnel}`);
}

/** `access phone`: the app on its owner's own devices, by Tailscale: the address, then the setting, then the way in. */
async function phone(s: OpeningStore, cfg: AloneConfig, ask: AccessAsk, tailscale: Tailscale, say: (line: string) => void): Promise<void> {
  s.allowed("private");
  const { at, way, until } = await tailscale.address();
  const before = await s.read();
  await s.plan(at, ask.name);
  const carried = await tailscale.free();
  const moved = before.origin !== null && before.origin !== at;
  if (moved) say(`the address changes, from ${before.origin}: the passkeys made there no longer open the app`);
  if (!ask.apply) {
    return say(`would open to your own devices at ${at}${carried === "private" ? "" : ", carried by Tailscale to your private network, never to the internet"}: everybody signs in, on this computer too. --apply does it`);
  }
  // Carried first: until the setting changes, the app refuses what comes by this address.
  await tailscale.carry(way);
  if (before.level !== "private" || moved) await s.open("private", at, ask.name);
  say(`opened to your own devices at ${at}, by Tailscale, never to the internet. Closing it: access me --apply`);
  if (way === "tcp" && keyOpenToOthers(certificateFolder())) say(`other accounts of this computer can read the certificate's key: chmod 600 ${join(certificateFolder(), "tls.key")}`);
  if (until) say(`its certificate ends on ${until.toISOString().slice(0, 10)}: the app takes the renewed one by itself`);
  say("with Tailscale on in the phone, point its camera here: your way in, for ten minutes and one use");
  sayLink(`${at}/#key=${await s.ownerKey()}`, say);
  // An app started before the certificate came, or whose door found its port taken, has none.
  if (way === "tcp" && (await answering(cfg)) === "app" && !(await listens(doorPort(cfg.port)))) say("the app runs without its https door: stop it and open it again (node tools/app.mjs stop, then open), then use the link; data/server.log says why if it stays so");
}

export async function access(cfg: AloneConfig, ask: AccessAsk, tailscale: Tailscale, say: (line: string) => void): Promise<void> {
  const { what, apply } = ask;
  const done = await withOpening(cfg, async (s) => {
    const before = await s.read();
    if (what === undefined) {
      say((await accessLine(cfg))!);
      for (const p of await s.people()) say(`  ${p.name}${p.owner ? " (you)" : ""}${p.ready ? "" : ", no passkey yet"}`);
      if (before.level === "private") say(CARRIED[await tailscale.carried().catch(() => "unknown" as const)]);
    } else if (what === "phone") {
      await phone(s, cfg, ask, tailscale, say);
    } else if (what === "me") {
      if (before.level === "me") say("already this computer alone");
      else if (!apply) say(`would close ${before.origin} at once; accounts and data stay. --apply does it`);
      else {
        await s.close();
        say("closed: this computer alone. Accounts and data stay");
      }
      // Tailscale's own entry goes too, when it is the app's: closed from the app's page, or opened otherwise since, it stayed.
      if (apply) await withdraw(tailscale, say);
    } else if (what === "key") {
      if (before.level === "me") throw new Refused("the app asks nobody to sign in: no key is needed");
      const key = await s.ownerKey();
      say(`your way in, for ten minutes and one use, at one or the other: ${hereOf(cfg)}/#key=${key} or ${before.origin}/#key=${key}`);
    } else if (what === "private" || what === "internet") {
      s.allowed(what);
      const plan = await s.plan(ask.origin, ask.name);
      if (!apply) return say(`would open (${what}) at ${plan}: everybody signs in, on this computer too. --apply does it`);
      const { origin } = await s.open(what, ask.origin, ask.name);
      say(`opened (${what}) at ${origin}. The proxy that carries this address to http://127.0.0.1:${cfg.port} is yours to set up`);
      say(`your way in, for ten minutes and one use: ${origin}/#key=${await s.ownerKey()}`);
    } else throw new Refused(`unknown access: ${what} (me | phone | private | internet | key)`);
  });
  if (done === null) throw new Refused("this app has no access setting, or has never been opened: open it once, up to date");
}
