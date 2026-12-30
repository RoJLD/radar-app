// The links the user sends themselves: POST /api/links {url, title?, note?, followId?} (core/links.ts). With a
// followId, the link is a post of that person or theme: the way in for the networks Radar does not read by itself.
import { Hono, type Context } from "hono";
import { LINKS_FOLLOW, LINK_SOURCE, aboutLink, linkIn, noteOf, titleFor } from "../core/links.ts";
import { InputError } from "../core/model.ts";
import type { Adapter } from "../core/sources.ts";
import type { Store } from "../store/store.ts";

export function linkRoutes({ signedIn, store, adapters, fetch: fetchFn }: { signedIn: (c: Context) => Promise<string>; store: Store; adapters: Record<string, Adapter>; fetch: typeof fetch }): Hono {
  const app = new Hono();
  app.post("/api/links", async (c) => {
    const userId = await signedIn(c);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
    const url = linkIn(b.url);
    const note = noteOf(b.note);
    const chosen = typeof b.followId === "string" && b.followId ? await store.getFollow(userId, b.followId) : null;
    if (b.followId && !chosen) return c.json({ error: "no such follow" }, 404);
    const known = (await store.listItems(userId)).find((i) => i.source === LINK_SOURCE && i.url === url);
    if (known) return c.json({ item: known, added: false });
    const about = await aboutLink(url, Object.values(adapters), fetchFn);
    const title = about?.title ?? (await titleFor(url, b.title || note.split("\n")[0], fetchFn));
    const follow =
      chosen ??
      (await store.listFollows(userId)).find((f) => f.category === "theme" && f.name === LINKS_FOLLOW) ??
      (await store.createFollow(userId, { name: LINKS_FOLLOW, category: "theme", kind: null, progress: null }));
    const item = await store.addItem(userId, { followId: follow.id, source: LINK_SOURCE, externalId: url.slice(0, 500), title, summary: note, detail: about?.detail || new URL(url).hostname.replace(/^www\./, ""), url, minutes: about?.minutes ?? null, priority: "week" });
    // Kept at once, and still to read.
    return c.json({ item: item && (await store.updateItem(userId, item.id, { saved: true })), follow, added: Boolean(item) }, item ? 201 : 200);
  });
  return app;
}
