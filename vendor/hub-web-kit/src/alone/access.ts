// Who can reach the app, from the computer that runs it (hub-apps ADR-2026-12-25-kit-opening-setting): the setting the
// app's page changes (../opening), read and written in the store itself. So it works while the app runs or not, and the
// computer's holder can always close it, or come back in after a lost passkey.
import { existsSync } from "node:fs";
import { openSqlite, sqliteDb } from "../store/sqlite-node.ts";
import { openingStore, type OpeningStore } from "../opening/state.ts";
import { Refused, type AloneConfig } from "./config.ts";

/** Runs `work` on the opening's rows; null when the store has none (no store yet, or an app without the setting). */
async function withOpening<T>(cfg: AloneConfig, work: (store: OpeningStore) => Promise<T>): Promise<T | null> {
  if (!existsSync(cfg.store)) return null;
  const db = openSqlite(cfg.store);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'opening'").get()) return null;
    return await work(openingStore(sqliteDb(db), { localUser: cfg.localUser }));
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
  /** `me`, `private`, `internet`, `key`, or nothing to read it. */
  what: string | undefined;
  origin: string | undefined;
  name: string | undefined;
  apply: boolean;
}

export async function access(cfg: AloneConfig, ask: AccessAsk, say: (line: string) => void): Promise<void> {
  const { what, apply } = ask;
  const done = await withOpening(cfg, async (s) => {
    const before = await s.read();
    if (what === undefined) {
      say((await accessLine(cfg))!);
      for (const p of await s.people()) say(`  ${p.name}${p.owner ? " (you)" : ""}${p.ready ? "" : ", no passkey yet"}`);
    } else if (what === "me") {
      if (before.level === "me") say("already this computer alone");
      else if (!apply) say(`would close ${before.origin} at once; accounts and data stay. --apply does it`);
      else {
        await s.close();
        say("closed: this computer alone. Accounts and data stay");
      }
    } else if (what === "key") {
      if (before.level === "me") throw new Refused("the app asks nobody to sign in: no key is needed");
      const key = await s.ownerKey();
      say(`your way in, for ten minutes and one use, at one or the other: http://127.0.0.1:${cfg.port}/#key=${key} or ${before.origin}/#key=${key}`);
    } else if (what === "private" || what === "internet") {
      const plan = await s.plan(ask.origin, ask.name);
      if (!apply) return say(`would open (${what}) at ${plan}: everybody signs in, on this computer too. --apply does it`);
      const { origin } = await s.open(what, ask.origin, ask.name);
      say(`opened (${what}) at ${origin}. The proxy that carries this address to http://127.0.0.1:${cfg.port} is yours to set up`);
      say(`your way in, for ten minutes and one use: ${origin}/#key=${await s.ownerKey()}`);
    } else throw new Refused(`unknown access: ${what} (me | private | internet | key)`);
  });
  if (done === null) throw new Refused("this app has no access setting, or has never been opened: open it once, up to date");
}
