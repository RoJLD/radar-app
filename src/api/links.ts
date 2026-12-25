// The links the user sends themselves: POST /api/links {url, title?} (core/links.ts).
import { Hono, type Context } from "hono";
import { LINKS_FOLLOW, LINK_SOURCE, linkIn, titleFor } from "../core/links.ts";
import { InputError } from "../core/model.ts";
import type { Store } from "../store/store.ts";

export function linkRoutes({ signedIn, store, fetch: fetchFn }: { signedIn: (c: Context) => Promise<string>; store: Store; fetch: typeof fetch }): Hono {
  const app = new Hono();
  app.post("/api/links", async (c) => {
    const userId = await signedIn(c);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
    const url = linkIn(b.url);
    const known = (await store.listItems(userId)).find((i) => i.source === LINK_SOURCE && i.url === url);
    if (known) return c.json({ item: known, added: false });
    const title = await titleFor(url, b.title, fetchFn);
    const follow =
      (await store.listFollows(userId)).find((f) => f.category === "theme" && f.name === LINKS_FOLLOW) ??
      (await store.createFollow(userId, { name: LINKS_FOLLOW, category: "theme", kind: null, progress: null }));
    const item = await store.addItem(userId, { followId: follow.id, source: LINK_SOURCE, externalId: url.slice(0, 500), title, detail: new URL(url).hostname.replace(/^www\./, ""), url, priority: "week" });
    // Kept at once, and still to read.
    return c.json({ item: item && (await store.updateItem(userId, item.id, { saved: true })), follow, added: Boolean(item) }, item ? 201 : 200);
  });
  return app;
}
