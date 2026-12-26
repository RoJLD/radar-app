// The things to try taken from the reports, and the balance (core/trials.ts).
import { Hono, type Context } from "hono";
import { InputError } from "../core/model.ts";
import { parseTrial, parseTrialPatch } from "../core/trials.ts";
import type { ReportStore } from "../store/reports.ts";
import type { TrialStore } from "../store/trials.ts";

async function body(c: Context): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
  return b as Record<string, unknown>;
}

export function trialRoutes({ signedIn, reports, trials, now = () => new Date() }: { signedIn: (c: Context) => Promise<string>; reports: ReportStore; trials: TrialStore; now?: () => Date }): Hono {
  const app = new Hono();
  app.get("/api/trials", async (c) => c.json(await trials.list(await signedIn(c))));
  app.get("/api/balance", async (c) => c.json(await trials.balance(await signedIn(c))));

  /** {reportId, title, askOn}: the article and its address are the report's. */
  app.post("/api/trials", async (c) => {
    const userId = await signedIn(c);
    const b = await body(c);
    const idea = typeof b.reportId === "string" ? (await reports.get(userId, b.reportId))?.content.trial : null;
    if (!idea) return c.json({ error: "no such report, or it proposes nothing to try" }, 404);
    const url = idea.url && /^https?:\/\//i.test(idea.url) ? idea.url : null;
    return c.json(await trials.add(userId, { reportId: b.reportId as string, article: idea.title, url, ...parseTrial(b, now()) }), 201);
  });
  app.patch("/api/trials/:id", async (c) => {
    const userId = await signedIn(c);
    const t = await trials.patch(userId, c.req.param("id"), parseTrialPatch(await body(c), now()));
    return t ? c.json(t) : c.json({ error: "no such trial" }, 404);
  });
  app.delete("/api/trials/:id", async (c) => ((await trials.remove(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such trial" }, 404)));
  return app;
}
