// What rises in what the user follows (core/signals.ts), for the page: the items by their ids, which it has.
import { Hono, type Context } from "hono";
import { signalsOf, type SignalSettings } from "../core/signals.ts";
import type { Store } from "../store/store.ts";

export interface SignalDeps {
  signedIn: (c: Context) => Promise<string>;
  store: Store;
  settings: () => SignalSettings;
  now?: () => Date;
}

export function signalRoutes({ signedIn, store, settings, now = () => new Date() }: SignalDeps): Hono {
  const app = new Hono();

  app.get("/api/signals", async (c) => {
    const userId = await signedIn(c);
    const s = settings();
    const { enough, rising } = signalsOf(await store.listItems(userId), await store.listFollows(userId), now(), s);
    return c.json({ recentDays: s.recentDays, beforeDays: s.beforeDays, enough, rising: rising.map(({ items, ...r }) => ({ ...r, ids: items.map((i) => i.id) })) });
  });

  return app;
}
