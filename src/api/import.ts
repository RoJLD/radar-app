// « Reprendre des données »: the account's own export or another reader's OPML, shown first ({text}), then written
// ({text, apply: true}). A merge: nothing of the user's is deleted.
import type { SqlDb } from "@hub/web-kit/store";
import { Hono, type Context } from "hono";
import { InputError } from "../core/model.ts";
import type { Adapter } from "../core/sources.ts";
import { parseAccount, planAccount, type AccountPlan } from "../export/account.ts";
import { parseOpml, writeOpml } from "../export/opml.ts";
import { RestoreError, applyRestore, planRestore, type RestorePlan } from "../export/restore.ts";
import type { SourceStore } from "../store/sources.ts";
import type { Store } from "../store/store.ts";

export function importRoutes({ signedIn, jsonBody, db, store, sources, adapters }: { signedIn: (c: Context) => Promise<string>; jsonBody: (c: Context) => Promise<Record<string, unknown>>; db: SqlDb; store: Store; sources: SourceStore; adapters: Record<string, Adapter> }): Hono {
  const app = new Hono();

  /** The feeds alone, for another reader. */
  app.get("/api/account/opml", async (c) => {
    const userId = await signedIn(c);
    const follows = await Promise.all((await store.listFollows(userId)).map(async (f) => ({ ...f, sources: await sources.list(userId, f.id) })));
    c.header("Content-Disposition", 'attachment; filename="radar.opml"');
    return c.body(writeOpml(follows), 200, { "Content-Type": "text/x-opml; charset=utf-8" });
  });

  app.post("/api/account/import", async (c) => {
    const userId = await signedIn(c);
    const { text, apply } = await jsonBody(c);
    if (typeof text !== "string" || !text.trim()) throw new InputError("text", "ce fichier est vide");
    const opml = text.replace(/^\uFEFF/, "").trimStart().startsWith("<");
    try {
      const account = opml ? null : parseAccount(text.replace(/^\uFEFF/, ""));
      const data = account ?? parseOpml(text, adapters);
      const plan: RestorePlan & Partial<Pick<AccountPlan, "more" | "settings">> = account ? await planAccount(db, userId, account) : await planRestore(db, userId, data);
      if (apply === true) await applyRestore(db, plan);
      const { follows, sources: feeds, seen, more, settings } = plan;
      return c.json({
        kind: opml ? "opml" : "radar",
        applied: apply === true,
        nothing: plan.statements.length === 0,
        follows: { added: follows.added, updated: follows.updated.map((u) => u.name), kept: follows.kept },
        sources: feeds,
        items: { added: seen.added, marked: seen.marked },
        ...(more && { more }),
        settings: settings ?? false,
        refused: data.refused,
      });
    } catch (e) {
      if (e instanceof RestoreError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });
  return app;
}
