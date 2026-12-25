// The guided recipes and the dates not to miss (core/recipes.ts, core/deadlines.ts): POST /api/recipes adds what a
// recipe follows, GET /api/deadlines gives the limits read on the pages the user watches, soonest first.
import { Hono, type Context } from "hono";
import { InputError, type Follow } from "../core/model.ts";
import { planRecipe } from "../core/recipes.ts";
import type { Adapter } from "../core/sources.ts";
import { dayOf } from "../core/deadlines.ts";
import { DEADLINE_ID } from "../sources/page.ts";
import type { SourceStore } from "../store/sources.ts";
import type { Store } from "../store/store.ts";

const MAX_DEADLINES = 50;

export interface RecipeDeps {
  signedIn: (c: Context) => Promise<string>;
  store: Store;
  sources: SourceStore;
  adapters: Record<string, Adapter>;
  now?: () => Date;
}

export function recipeRoutes({ signedIn, store, sources, adapters, now = () => new Date() }: RecipeDeps): Hono {
  const app = new Hono();

  // Added again, a recipe completes its follows: only the missing sources are added, the user's keywords stay.
  app.post("/api/recipes", async (c) => {
    const userId = await signedIn(c);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("body", "the body must be a JSON object");
    // Every address is checked before anything is written.
    const plan = planRecipe(body as Record<string, unknown>).map((p) => ({
      ...p,
      sources: p.sources.map((s) => {
        const adapter = adapters[s.source];
        if (!adapter) throw new InputError("recipe", `this server does not read the source ${s.source}`);
        return { source: adapter.id, ...adapter.normalise(s.ref, {}) };
      }),
    }));
    const known = await store.listFollows(userId);
    const follows: Follow[] = [];
    let added = 0;
    for (const p of plan) {
      const follow =
        known.find((f) => f.category === "theme" && f.name === p.name) ??
        (await store.createFollow(userId, { name: p.name, category: "theme", kind: null, progress: null, relevance: p.relevance, report: p.report }));
      const have = new Set((await sources.list(userId, follow.id)).map((s) => s.ref));
      for (const s of p.sources) {
        if (have.has(s.ref)) continue;
        await sources.add(userId, follow.id, s);
        added++;
      }
      follows.push(follow);
    }
    return c.json({ follows, added }, 201);
  });

  app.get("/api/deadlines", async (c) => {
    const userId = await signedIn(c);
    const today = dayOf(now());
    const all = await sources.upcoming(userId, now().toISOString(), 500);
    return c.json(
      all
        .flatMap((u) => {
          const date = DEADLINE_ID.exec(u.externalId)?.[1];
          return date && date >= today ? [{ id: u.externalId, date, title: u.title, detail: u.detail, url: u.url, followId: u.followId, followName: u.followName }] : [];
        })
        .slice(0, MAX_DEADLINES),
    );
  });

  return app;
}
