// The actions prepared from an item and the user's projects (core/actions.ts). A draft proposed is not kept; one
// the user saves is. No route here sends anything anywhere.
import { Hono, type Context } from "hono";
import { draftOf, icsOf, parseAction, parseProject, touched, wordsIn } from "../core/actions.ts";
import { rereader, type BrainProject, type ToReread } from "../core/brain.ts";
import { InputError } from "../core/model.ts";
import type { ActionStore } from "../store/actions.ts";
import type { Store } from "../store/store.ts";

async function body(c: Context): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
  return b as Record<string, unknown>;
}

const web = (url: string | null): string | null => (url && /^https?:\/\//i.test(url) ? url : null);

export function actionRoutes({ signedIn, store, actions, brain, now = () => new Date() }: { signedIn: (c: Context) => Promise<string>; store: Store; actions: ActionStore; brain: (userId: string) => BrainProject[]; now?: () => Date }): Hono {
  const app = new Hono();
  const itemOf = async (userId: string, id: unknown) => (await store.listItemsWithSummary(userId)).find((i) => i.id === id);
  const none = (c: Context, what: string) => c.json({ error: `no such ${what}` }, 404);

  /**
   * The projects, the feed's items that touch one, and the decisions of the user's brain to read again with them:
   * {projects, touches: {itemId: [projectId]}, decisions: {itemId: [{project, word, date, title, line}]}}.
   */
  app.get("/api/projects", async (c) => {
    const userId = await signedIn(c);
    const projects = await actions.projects(userId);
    const touches: Record<string, string[]> = {};
    const decisions: Record<string, ToReread[]> = {};
    if (projects.length) {
      const reread = rereader(brain(userId));
      for (const i of await store.listItems(userId)) {
        const on = touched(i.title, projects);
        if (!on.length) continue;
        touches[i.id] = on.map((p) => p.id);
        const list = on.flatMap((p) => reread(p.name, wordsIn(i.title, p)));
        if (list.length) decisions[i.id] = list;
      }
    }
    return c.json({ projects, touches, decisions });
  });
  /** The brain's projects, to pick a name from: [{id, title, decisions}], how many decisions; none without a brain. */
  app.get("/api/brain", async (c) => c.json(brain(await signedIn(c)).map((p) => ({ id: p.id, title: p.title, decisions: p.decisions.length }))));
  app.post("/api/projects", async (c) => {
    const userId = await signedIn(c);
    return c.json(await actions.saveProject(userId, parseProject(await body(c))), 201);
  });
  app.delete("/api/projects/:id", async (c) => ((await actions.deleteProject(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : none(c, "project")));

  app.get("/api/items/:id/draft", async (c) => {
    const userId = await signedIn(c);
    const item = await itemOf(userId, c.req.param("id"));
    return item ? c.json(draftOf(item, await actions.projects(userId), now())) : none(c, "item");
  });

  app.get("/api/actions", async (c) => c.json(await actions.list(await signedIn(c))));
  /** {itemId, kind, title, note, day, time, projectId}. The address is the item's own. */
  app.post("/api/actions", async (c) => {
    const userId = await signedIn(c);
    const b = await body(c);
    const item = await itemOf(userId, b.itemId);
    if (!item) return none(c, "item");
    return c.json(await actions.add(userId, { id: item.id, url: web(item.url) }, parseAction(b)), 201);
  });
  /** {done} alone, or every field of the form. */
  app.patch("/api/actions/:id", async (c) => {
    const userId = await signedIn(c);
    const b = await body(c);
    if ("done" in b && typeof b.done !== "boolean") throw new InputError("done", "done must be true or false");
    const id = c.req.param("id");
    const a = "done" in b ? await actions.setDone(userId, id, b.done as boolean) : await actions.edit(userId, id, parseAction(b));
    return a ? c.json(a) : none(c, "action");
  });
  app.delete("/api/actions/:id", async (c) => ((await actions.remove(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : none(c, "action")));

  /** The action as a file the user's calendar opens. */
  app.get("/api/actions/:id/event.ics", async (c) => {
    const userId = await signedIn(c);
    const a = await actions.get(userId, c.req.param("id"));
    if (!a) return none(c, "action");
    const project = (await actions.projects(userId)).find((p) => p.id === a.projectId)?.name ?? null;
    c.header("Content-Type", "text/calendar; charset=utf-8");
    c.header("Content-Disposition", 'attachment; filename="radar.ics"');
    return c.body(icsOf(a, project));
  });
  return app;
}
