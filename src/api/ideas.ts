// The ideas proposed for the user's projects (core/ideas.ts), and the user's answer to each.
import { Hono, type Context } from "hono";
import { parseIdeaAnswer } from "../core/ideas.ts";
import { InputError } from "../core/model.ts";
import type { IdeaStore } from "../store/ideas.ts";

export function ideaRoutes({ signedIn, ideas }: { signedIn: (c: Context) => Promise<string>; ideas: IdeaStore }): Hono {
  const app = new Hono();
  app.get("/api/ideas", async (c) => c.json(await ideas.list(await signedIn(c))));
  /** {answer: taken | refused}; one taken is added to what the user has to do. */
  app.post("/api/ideas/:id", async (c) => {
    const userId = await signedIn(c);
    const b: unknown = await c.req.json().catch(() => null);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
    const idea = await ideas.answer(userId, c.req.param("id"), parseIdeaAnswer(b as Record<string, unknown>));
    return idea ? c.json(idea) : c.json({ error: "no such idea waiting" }, 404);
  });
  return app;
}
