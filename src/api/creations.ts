// The user's own channel: what they publish, correct and take back (core/creations.ts).
import { Hono, type Context } from "hono";
import { parseCreation } from "../core/creations.ts";
import type { CreationStore } from "../store/creations.ts";

interface Deps {
  signedIn: (c: Context) => Promise<string>;
  jsonBody: (c: Context) => Promise<Record<string, unknown>>;
  creations: CreationStore;
}

export function creationRoutes({ signedIn, jsonBody, creations }: Deps): Hono {
  const app = new Hono();
  const missing = (c: Context) => c.json({ error: "no such publication" }, 404);

  app.get("/api/creations", async (c) => c.json(await creations.list(await signedIn(c))));

  app.post("/api/creations", async (c) => {
    const userId = await signedIn(c);
    return c.json(await creations.add(userId, parseCreation(await jsonBody(c))), 201);
  });

  app.put("/api/creations/:id", async (c) => {
    const userId = await signedIn(c);
    const corrected = await creations.correct(userId, c.req.param("id"), parseCreation(await jsonBody(c)));
    return corrected ? c.json(corrected) : missing(c);
  });

  app.delete("/api/creations/:id", async (c) => ((await creations.remove(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : missing(c)));

  return app;
}
