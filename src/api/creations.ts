// The user's own channel: what they publish, correct and take back (core/creations.ts).
import { Hono, type Context } from "hono";
import { parseCreation, parseDraft } from "../core/creations.ts";
import { InputError } from "../core/model.ts";
import { bytesOf } from "../core/photo.ts";
import { SourceError } from "../core/sources.ts";
import { type AppProposals, appProposals } from "../sources/app-creations.ts";
import type { CreationStore } from "../store/creations.ts";

/** A JPEG and nothing else, whatever its bytes say. */
export const PHOTO_HEADERS = { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" };

interface Deps {
  signedIn: (c: Context) => Promise<string>;
  jsonBody: (c: Context) => Promise<Record<string, unknown>>;
  creations: CreationStore;
  /** The address of the hub's journal for this user; null: none here, or the journal of someone else's household. */
  journal: (userId: string) => string | null;
  fetch: typeof fetch;
  now?: () => Date;
}

/** `draft: true` keeps what is sent without publishing it. */
const isDraft = (b: Record<string, unknown>): boolean => {
  if (b.draft !== undefined && typeof b.draft !== "boolean") throw new InputError("draft", "draft must be a boolean");
  return b.draft === true;
};

const MAX_REF = 300;
const refOf = (v: unknown): string => {
  if (typeof v !== "string" || !v || v.length > MAX_REF) throw new InputError("ref", "ref must be the reference of a proposal");
  return v;
};

export function creationRoutes({ signedIn, jsonBody, creations, journal, fetch: fetchFn, now = () => new Date() }: Deps): Hono {
  const app = new Hono();
  const missing = (c: Context) => c.json({ error: "no such publication" }, 404);

  app.get("/api/creations", async (c) => c.json(await creations.list(await signedIn(c))));

  app.get("/api/creations/drafts", async (c) => c.json(await creations.drafts(await signedIn(c))));

  app.post("/api/creations", async (c) => {
    const userId = await signedIn(c);
    const b = await jsonBody(c);
    const draft = isDraft(b);
    return c.json(await creations.add(userId, draft ? parseDraft(b) : parseCreation(b), b.proposal === undefined ? undefined : refOf(b.proposal), draft), 201);
  });

  // What the user's apps propose to publish, read in the journal at each call and never kept:
  // {available, apps: [{id, name, allowed}], proposals, problem}. Nothing is published without POST /api/creations.
  app.get("/api/creations/proposals", async (c) => {
    const userId = await signedIn(c);
    const url = journal(userId);
    if (url === null) return c.json({ available: false, apps: [], proposals: [], problem: null });
    const [allowed, answered] = [await creations.allowedApps(userId), await creations.answered(userId)];
    let problem: string | null = null;
    let read: AppProposals;
    try {
      read = await appProposals({ url, fetch: fetchFn, now: now(), allowed });
    } catch (e) {
      if (!(e instanceof SourceError)) throw e;
      problem = e.message;
      read = await appProposals({ url: null, fetch: fetchFn, now: now(), allowed });
    }
    return c.json({ available: true, apps: read.apps, proposals: read.proposals.filter((p) => !answered.has(p.ref)), problem });
  });

  // {ref, dismissed}: not proposed again, or proposed again.
  app.post("/api/creations/proposals", async (c) => {
    const userId = await signedIn(c);
    const b = await jsonBody(c);
    if (typeof b.dismissed !== "boolean") throw new InputError("dismissed", "dismissed must be a boolean");
    await creations.dismiss(userId, refOf(b.ref), b.dismissed);
    return c.body(null, 204);
  });

  // {allowed}: whether this app's journal may be read for proposals.
  app.put("/api/creations/apps/:app", async (c) => {
    const userId = await signedIn(c);
    const id = c.req.param("app");
    const { allowed } = await jsonBody(c);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || id === "radar") throw new InputError("app", "app must be the id of another app");
    if (typeof allowed !== "boolean") throw new InputError("allowed", "allowed must be a boolean");
    await creations.allowApp(userId, id, allowed);
    return c.body(null, 204);
  });

  // A publication is corrected; a draft is kept as one ({draft: true}), else published.
  app.put("/api/creations/:id", async (c) => {
    const userId = await signedIn(c);
    const id = c.req.param("id");
    const b = await jsonBody(c);
    const was = await creations.get(userId, id);
    if (!was) return missing(c);
    const [wasDraft, draft] = [await creations.isDraft(userId, id), isDraft(b)];
    if (draft && !wasDraft) throw new InputError("draft", "it is published already");
    const corrected = await creations.correct(userId, id, (draft ? parseDraft : parseCreation)(b, was.photos.length), wasDraft && !draft);
    return corrected ? c.json(corrected) : missing(c);
  });

  // ?place=2: the third of an album.
  app.get("/api/creations/:id/photo", async (c) => {
    const photo = await creations.photo(await signedIn(c), c.req.param("id"), { drafts: true, place: Number(c.req.query("place")) || 0 });
    return photo ? c.body(bytesOf(photo.data), 200, { ...PHOTO_HEADERS, "Cache-Control": "private, no-cache" }) : missing(c);
  });

  app.delete("/api/creations/:id", async (c) => ((await creations.remove(await signedIn(c), c.req.param("id"))) ? c.body(null, 204) : missing(c)));

  return app;
}
