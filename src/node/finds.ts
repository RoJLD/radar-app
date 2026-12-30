// A listing or a deal at the price waited for does not wait: a notification on the user's devices, by day; what came
// by night is told in the morning. One for all that a turn found. The hub's notification centre is told too, on its
// bus, at once: it has quiet hours of its own.
import type { PushMessage, PushReport } from "@hub/web-kit/push";
import type { SqlDb } from "@hub/web-kit/store";
import type { KitBus } from "../bus/hub.ts";
import { ALERT_SITES_SQL } from "../core/inbox.ts";

const FROM_HOUR = 8;
const TO_HOUR = 22;
export const FIND = "trouvaille";

interface Find {
  user_id: string;
  follow_id: string;
  follow: string;
  title: string;
}

/** What the alerts brought at the price waited for, not seen yet, newest first. */
const findsBetween = (db: SqlDb, from: string, to: string) =>
  db.all<Find>(
    `SELECT i.user_id, i.follow_id, f.name AS follow, i.title FROM items i JOIN follows f ON f.id = i.follow_id
      WHERE i.source IN (${ALERT_SITES_SQL}) AND i.priority = 'now' AND i.seen = 0 AND f.status = 'active' AND i.created_at >= ? AND i.created_at < ?
      ORDER BY i.created_at DESC, i.rowid DESC`,
    [from, to],
  );

export function findsTeller({ db, notify, log, now = () => new Date() }: { db: SqlDb; notify: ((userId: string, m: PushMessage) => Promise<PushReport>) | null; log: (line: string) => void; now?: () => Date }): () => Promise<void> {
  let from = now().toISOString();
  return async () => {
    const at = now();
    if (!notify || at.getHours() < FROM_HOUR || at.getHours() >= TO_HOUR) return;
    const rows = await findsBetween(db, from, at.toISOString());
    from = at.toISOString(); // before they are sent: a crash never tells twice
    for (const userId of new Set(rows.map((r) => r.user_id))) {
      const titles = rows.filter((r) => r.user_id === userId);
      const n = titles.length;
      try {
        await notify(userId, { title: n === 1 ? "Une trouvaille pour toi" : `${n} trouvailles pour toi`, body: titles[0]!.title + (n > 1 ? ` et ${n - 1} autre${n > 2 ? "s" : ""}` : ""), url: "/?v=fil", tag: "finds" });
      } catch (e) {
        log(`radar: the notification of a find failed: ${(e as Error).message}`);
      }
    }
  };
}

/**
 * Tells the hub's bus how much each followed product brought (hub/radar/trouvaille), for the account whose agenda is
 * published. Never a title, a price or a link, and always « check »: Radar verified nothing. Kept for the next turn
 * while the broker is away.
 */
export function findsPublisher({ db, bus, account, log, now = () => new Date() }: { db: SqlDb; bus: KitBus; account: { userId: string } | { why: string }; log: (line: string) => void; now?: () => Date }): () => Promise<void> {
  let from = now().toISOString();
  return async () => {
    if (!bus.enabled || !bus.connected || "why" in account) return;
    const to = now().toISOString();
    const counts = new Map<string, { id: string; product: string; count: number; level: "check" }>();
    for (const r of await findsBetween(db, from, to)) {
      if (r.user_id !== account.userId) continue;
      const c = counts.get(r.follow_id) ?? { id: r.follow_id, product: r.follow, count: 0, level: "check" as const };
      counts.set(r.follow_id, { ...c, count: c.count + 1 });
    }
    from = to;
    for (const data of counts.values()) {
      try {
        await bus.publish(FIND, data);
      } catch (e) {
        log(`radar: a find is not told to the hub: ${(e as Error).message}`);
      }
    }
  };
}
