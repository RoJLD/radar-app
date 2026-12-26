// Radar's user API (Hono): the same app on Node and on Cloudflare Workers. Who the caller is comes from `auth`
// (passkey sessions with wi-radar-accounts; a single local user in development, src/node/server.ts).
import { Hono, type Context } from "hono";
import {
  CATEGORIES,
  InputError,
  parseFollowPatch,
  parseItemPatch,
  parseNewFollow,
  parseSettingsPatch,
  type Category,
} from "../core/model.ts";
import type { BridgeStatus } from "../core/reward.ts";
import { xlsx } from "../core/xlsx.ts";
import type { Store } from "../store/store.ts";

/** Resolves the caller's user id, or null when nobody is signed in. */
export type Auth = (c: Context) => Promise<string | null>;

export interface AppDeps {
  store: Store;
  auth: Auth;
  /** The bridge with App Focus on this host (src/bus/focus.ts on Node); none on Workers. */
  bridge?: () => BridgeStatus;
}

type Env = { Variables: { userId: string } };

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

export function createApp({ store, auth, bridge }: AppDeps): Hono<Env> {
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  app.get("/api/health", (c) => c.json({ ok: true, app: "radar" }));

  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health") return next();
    const userId = await auth(c);
    if (!userId) return c.json({ error: "sign in first" }, 401);
    c.set("userId", userId);
    return next();
  });

  // --- follows ---

  app.get("/api/follows", async (c) => c.json(await store.listFollows(c.get("userId"))));

  app.post("/api/follows", async (c) => {
    const follow = await store.createFollow(c.get("userId"), parseNewFollow(await jsonBody(c)));
    return c.json(follow, 201);
  });

  app.patch("/api/follows/:id", async (c) => {
    const follow = await store.updateFollow(c.get("userId"), c.req.param("id"), parseFollowPatch(await jsonBody(c)));
    return follow ? c.json(follow) : c.json({ error: "no such follow" }, 404);
  });

  app.delete("/api/follows/:id", async (c) =>
    (await store.deleteFollow(c.get("userId"), c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "no such follow" }, 404),
  );

  // --- items ---

  app.get("/api/items", async (c) => {
    const category = c.req.query("category");
    if (category !== undefined && !CATEGORIES.includes(category as Category)) {
      throw new InputError("category", `category must be one of ${CATEGORIES.join(", ")}`);
    }
    return c.json(await store.listItems(c.get("userId"), category as Category | undefined));
  });

  app.patch("/api/items/:id", async (c) => {
    const item = await store.updateItem(c.get("userId"), c.req.param("id"), parseItemPatch(await jsonBody(c)));
    return item ? c.json(item) : c.json({ error: "no such item" }, 404);
  });

  // Every « utile » and « pas pour moi » forgotten.
  app.delete("/api/feedback", async (c) => {
    await store.forgetFeedback(c.get("userId"));
    return c.body(null, 204);
  });

  // The library, the items kept, as an Excel workbook.
  app.get("/api/library.xlsx", async (c) => {
    const rows = await store.library(c.get("userId"));
    const date = (iso: string | null) => (iso ? new Date(iso) : null);
    const file = xlsx(
      "À garder",
      [{ title: "Titre", width: 70 }, { title: "Source", width: 34 }, { title: "Suivi", width: 24 }, { title: "Publié le", width: 12 }, { title: "Gardé le", width: 12 }, { title: "Pertinence", width: 11 }, { title: "Lien", width: 50 }, { title: "Écouter", width: 50 }, { title: "Résumé", width: 80 }],
      rows.map((i) => [i.title, i.detail, i.follow, date(i.publishedAt), date(i.savedAt), i.score, i.url, i.audioUrl, i.summary]),
    );
    c.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    c.header("Content-Disposition", 'attachment; filename="radar-a-garder.xlsx"');
    return c.body(file);
  });

  // --- the digest (SPEC §7) ---

  app.get("/api/digest", async (c) => c.json(await store.digestFor(c.get("userId"))));

  // --- settings ---

  app.get("/api/settings", async (c) => c.json(await store.getSettings(c.get("userId"))));

  app.patch("/api/settings", async (c) =>
    c.json(await store.updateSettings(c.get("userId"), parseSettingsPatch(await jsonBody(c)))),
  );

  // --- the reward mode (SPEC §5.5): unlocked by a completed App Focus session when the bridge is on ---

  app.get("/api/reward", async (c) => c.json(await store.rewardFor(c.get("userId"), bridge?.())));

  app.all("/api/*", (c) => c.json({ error: "no such route" }, 404));

  return app;
}
