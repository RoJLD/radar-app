// Somebody lost their passkeys and their recovery code: whoever holds the computer the app runs on lets them back in, by a link of
// one hour and one use (../accounts/recovery.ts). No page offers it: being at this computer is the proof. What the link lets in is
// held for some days as with the person's own code, so a link given to the wrong person erases nothing.
import { existsSync } from "node:fs";
import { drawRescue } from "../accounts/recovery.ts";
import { publicOrigin } from "../opening/state.ts";
import { openSqlite, sqliteDb } from "../store/sqlite-node.ts";
import { Refused, type AloneConfig } from "./config.ts";
import { qrLines } from "./qr.ts";

export interface RescueAsk {
  /** A name or the start of an id; nothing to list the accounts. */
  who: string | undefined;
  /** The address the person comes to, when the app does not keep it itself. */
  at: string | undefined;
  apply: boolean;
  /** The app's page on this computer. */
  here: string;
}

export async function rescue(cfg: AloneConfig, ask: RescueAsk, say: (line: string) => void): Promise<void> {
  const none = "this app has no recovery of accounts, or has never been opened: open it once, up to date";
  if (!existsSync(cfg.store)) throw new Refused(none);
  const raw = openSqlite(cfg.store);
  try {
    const has = (table: string) => raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
    if (!has("auth_recovery")) throw new Refused(none);
    const db = sqliteDb(raw);
    const open = has("opening") ? await db.first<{ level: string; origin: string | null }>("SELECT level, origin FROM opening WHERE id = 1") : { level: "", origin: null };
    if (!open || open.level === "me") throw new Refused("the app asks nobody to sign in: nothing is lost");
    const all = await db.all<{ id: string; name: string; keys: number; code: number }>(
      `SELECT u.id, u.display_name AS name, (SELECT COUNT(*) FROM credentials k WHERE k.user_id = u.id) AS keys,
       EXISTS (SELECT 1 FROM auth_recovery r WHERE r.user_id = u.id AND r.expires_at IS NULL) AS code FROM users u ORDER BY u.created_at, u.rowid`,
    );
    const line = (p: (typeof all)[number]) => `  ${p.name} (${p.id}), ${p.keys} passkey${p.keys === 1 ? "" : "s"}${p.code ? ", a recovery code" : ""}`;
    if (ask.who === undefined) {
      say(all.length ? "rescue <name or id> lets one of them back in:" : "nobody has an account here");
      return all.forEach((p) => say(line(p)));
    }
    const who = ask.who.trim();
    const byId = all.filter((p) => p.id === who);
    const found = byId.length ? byId : all.filter((p) => p.name.toLowerCase() === who.toLowerCase());
    if (found.length !== 1) throw new Refused(found.length ? `${found.length} people are called ${who}: give the id, which « rescue » lists` : `nobody here is called ${who}: « rescue » lists the accounts`);
    const person = found[0]!;
    const at = ask.at === undefined ? (open.origin ?? ask.here) : publicOrigin(ask.at);
    if (!ask.apply) return say(`would draw a link that lets ${person.name} (${person.id}) make a new passkey at ${at}, for one hour and one use. Be sure of who asks. --apply does it`);
    const link = `${at}/#rescue=${(await drawRescue(db, person.id))!}`;
    say(`${person.name}'s way back, for one hour and one use. Give it to them alone:`);
    say(link);
    for (const row of qrLines(link)) say(row);
  } finally {
    raw.close();
  }
}
