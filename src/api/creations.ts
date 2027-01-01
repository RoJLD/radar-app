// The user's own channel: what they publish, correct and take back (core/creations.ts).
import { Hono, type Context } from "hono";
import { parseCreation } from "../core/creations.ts";
import { bytesOf } from "../core/photo.ts";
import type { CreationStore } from "../store/creations.ts";

/** A JPEG and nothing else, whatever its bytes say. */
export const PHOTO_HEADERS = { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" };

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
    const id = c.req.param("id");
    const corrected = await creations.correct(userId, id, parseCreation(await jsonBody(c), Boolean((await creations.get(userId, id))?.photo)));
    return corrected ? c.json(corrected) : missing(c);
  });

  app.get("/api/creations/:id/photo", async (c) => {
    const photo = await creations.photo(await signedIn(c), c.req.param("id"));
    return photo ? c.body(bytesOf(photo.data), 200, { ...PHOTO_HEADERS, "Cache-Control": "private, no-cache" }) : missing(c);
  });

  app.delete("/api/creations/:id", async (c) => ((await creations.remove(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : missing(c)));

  return app;
}
