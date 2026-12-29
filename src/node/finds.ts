// A listing or a deal at the price waited for does not wait: a notification on the user's devices, by day; what came
// by night is told in the morning. One for all that a turn found.
import type { PushMessage, PushReport } from "@hub/web-kit/push";
import type { SqlDb } from "@hub/web-kit/store";
import { ALERT_SITES_SQL } from "../core/inbox.ts";

const FROM_HOUR = 8;
const TO_HOUR = 22;

export function findsTeller({ db, notify, log, now = () => new Date() }: { db: SqlDb; notify: ((userId: string, m: PushMessage) => Promise<PushReport>) | null; log: (line: string) => void; now?: () => Date }): () => Promise<void> {
  let from = now().toISOString();
  return async () => {
    const at = now();
    if (!notify || at.getHours() < FROM_HOUR || at.getHours() >= TO_HOUR) return;
    const rows = await db.all<{ user_id: string; title: string }>(
      `SELECT i.user_id, i.title FROM items i JOIN follows f ON f.id = i.follow_id
        WHERE i.source IN (${ALERT_SITES_SQL}) AND i.priority = 'now' AND i.seen = 0 AND f.status = 'active' AND i.created_at >= ? AND i.created_at < ?
        ORDER BY i.created_at DESC, i.rowid DESC`,
      [from, at.toISOString()],
    );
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
