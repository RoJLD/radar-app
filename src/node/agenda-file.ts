// The releases to come as a file in the hub's common folder (HUB_DATA), for the household's calendar: read with no
// broker, and with Radar stopped. The same items as on the bus (src/bus/agenda.ts), which keeps its own message for
// Envies; here the message is the hub's contract 2. Without HUB_DATA, or with no account to publish, nothing is written.
import { dataRoot } from "@hub/web-kit/feeds";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGENDA_STATE, type AgendaItem } from "../core/agenda.ts";

export const agendaPath = (root: string) => join(root, "radar", "shared", `${AGENDA_STATE}.json`);

/** The message the file holds: the envelope says whose it is, so that a file in the wrong place is not read as an agenda. */
export function agendaMessage(items: AgendaItem[], now: Date) {
  const ts = now.toISOString();
  return { event_id: randomUUID(), type: `etat/${AGENDA_STATE}`, source: "radar", ts, schema_version: "1.0.0", ledger_bucket: "perso", data: { items, updatedAt: ts } };
}

/** Writes the items when they are not the ones written last; whether it did. It never fails: the log says why. */
export function sharedAgenda({ env, read, log, now = () => new Date() }: { env: Record<string, string | undefined>; read: (() => Promise<AgendaItem[]>) | null; log: (line: string) => void; now?: () => Date }): { publish(): Promise<boolean> } {
  let root: string | null = null;
  try {
    root = dataRoot(env);
  } catch (e) {
    log(`radar: the agenda is not shared: ${(e as Error).message}`);
  }
  let last: string | null = null;
  let writing: Promise<unknown> = Promise.resolve(); // one at a time, so that an older list never lands over a newer one
  const write = async (): Promise<boolean> => {
    if (!root || !read) return false;
    const path = agendaPath(root);
    const draft = `${path}.${randomUUID()}.tmp`;
    try {
      const items = await read();
      const text = JSON.stringify(items);
      if (text === last) return false;
      // The common folder itself is never made here: its disk may be away.
      if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${root} is not there`);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(draft, JSON.stringify(agendaMessage(items, now())) + "\n", { mode: 0o600 });
      renameSync(draft, path);
      last = text;
      return true;
    } catch (e) {
      rmSync(draft, { force: true });
      log(`radar: the agenda is not written: ${(e as Error).message}`);
      return false;
    }
  };
  return {
    publish() {
      const done = writing.then(write);
      writing = done;
      return done;
    },
  };
}
