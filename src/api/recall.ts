// Asking one's own watch (core/recall.ts): GET /api/recall finds the sources, POST /api/recall/answer has the host's AI
// answer from them. The search works without an AI, and nothing is sent to one without the user's own ask.
import { AiError } from "@hub/web-kit/ai";
import { Hono, type Context } from "hono";
import { InputError } from "../core/model.ts";
import { ANSWER_SOURCES, answerPrompt, parseQuestion, readAnswer, recall, type Answer } from "../core/recall.ts";
import type { Store } from "../store/store.ts";

export function recallRoutes({ signedIn, store, answer, can = () => true, now = () => new Date() }: { signedIn: (c: Context) => Promise<string>; store: Store; answer?: Answer; can?: () => boolean; now?: () => Date }): Hono {
  const app = new Hono();

  /** ?q=, &scope=mine|saved|all: a Recall, and whether an AI can answer from it. */
  app.get("/api/recall", async (c) => {
    const userId = await signedIn(c);
    const q = parseQuestion(c.req.query("q"), c.req.query("scope"), now());
    return c.json({ ...recall(await store.everything(userId), q), ai: Boolean(answer) && can() });
  });

  /** {q, scope}: {text, cited, ...the Recall whose sources the numbers are}. */
  app.post("/api/recall/answer", async (c) => {
    const userId = await signedIn(c);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError("body", "the body must be a JSON object");
    const q = parseQuestion(b.q, b.scope, now());
    if (!answer || !can()) return c.json({ error: "aucune IA n’est réglée sur ce Radar" }, 409);
    const found = recall(await store.everything(userId), q);
    const read = found.sources.slice(0, ANSWER_SOURCES);
    if (!read.length) return c.json({ error: "rien à lire pour répondre" }, 409);
    try {
      return c.json({ ...found, ai: true, ...readAnswer(await answer(userId, answerPrompt(String(b.q).trim(), read)), read.length) });
    } catch (e) {
      if (e instanceof AiError && e.reason === "daily_cap") return c.json({ error: "le nombre de questions du jour est atteint" }, 429);
      console.error(e);
      return c.json({ error: "l’IA n’a pas répondu ; les sources restent là" }, 502);
    }
  });
  return app;
}
