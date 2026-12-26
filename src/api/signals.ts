// What rises in what the user follows (core/signals.ts), and where their sources do not agree (core/debates.ts), for the page: the items by their ids, which it has.
import { Hono, type Context } from "hono";
import { debatesOf, figuresLine } from "../core/debates.ts";
import { isContested, storiesOf } from "../core/stories.ts";
import { signalsOf, within, type SignalSettings } from "../core/signals.ts";
import { isHidden } from "../core/ranking.ts";
import type { Item } from "../core/model.ts";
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
    const [items, follows, at] = [await store.listItems(userId), await store.listFollows(userId), now()];
    const { algorithm } = await store.getSettings(userId);
    const { enough, rising } = signalsOf(items, follows, at, s, (key) => isHidden(algorithm, key));
    const ids = (list: Item[]) => list.map((i) => i.id);
    const contested = storiesOf(within(items, at.getTime(), s.recentDays)).filter(isContested).slice(0, s.shown);
    const debates = debatesOf(within(items, at.getTime(), s.viewDays), follows.flatMap((f) => f.relevance?.topics ?? []), rising).slice(0, s.shown);
    return c.json({
      recentDays: s.recentDays,
      beforeDays: s.beforeDays,
      viewDays: s.viewDays,
      enough,
      rising: rising.map(({ items: of, ...r }) => ({ ...r, ids: ids(of) })),
      contested: contested.map((t) => ({ title: t.items[0]!.title, ids: ids(t.items), publishers: t.publishers, disputed: t.disputed, figures: t.figures.map(figuresLine) })),
      debates: debates.map((d) => ({ subject: d.subject, for: ids(d.for), against: ids(d.against) })),
    });
  });

  return app;
}
