// One checked copy of Radar's data a day, outside its folder (~/.brain/app-copies/radar), kept 14 days (the kit's,
// @hub/web-kit/alone). The server makes it itself: it can run for weeks without being opened again. The first one comes
// before the migrations. Every 28 days the newest is restored apart, to see that it would bring the data back.
import { resolve } from "node:path";
import { readConfig } from "../../vendor/hub-web-kit/src/alone/config.ts";
import { dailyCopy, proveCopy } from "../../vendor/hub-web-kit/src/alone/copies.ts";

const HOUR = 3_600_000;

/** Copies now if the day has no copy yet, then looks every hour; answers the stop. Another store than the app's own is left alone. */
export function startCopies({ root, dbPath, log, everyMs = HOUR }: { root: string; dbPath: string; log: (line: string) => void; everyMs?: number }): () => void {
  const cfg = readConfig(root);
  if (resolve(cfg.store) !== resolve(dbPath)) return () => {};
  const turn = () => {
    try {
      const copy = dailyCopy(cfg);
      if (copy) log(`radar: the day's copy of the data: ${copy}`);
    } catch (e) {
      log(`radar: NO COPY of the data today: ${(e as Error).message}`);
      return;
    }
    try {
      const proven = proveCopy(cfg);
      if (proven) log(`radar: the copy ${proven} was restored apart, and is whole`);
    } catch (e) {
      log(`radar: ${(e as Error).message}`);
    }
  };
  turn();
  const timer = setInterval(turn, everyMs).unref();
  return () => clearInterval(timer);
}
