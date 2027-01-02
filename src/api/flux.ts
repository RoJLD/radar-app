// What a reader elsewhere may ask, with an address the user gave them and nothing else: a recipe's feed, a
// channel, a project's news or the user's own publications, as JSON Feed, RSS, a page, or the reading API for our tools. Reads only. No account, no cookie: the token is the
// right, limited to the one thing it opens. A wrong or a cut one answers 404, as an unknown path does.
import { Hono, type Context } from "hono";
import { InputError } from "../core/model.ts";
import { jsonFeed, publicationOfItem, publicationOfReport, rssFeed, sharedReport, type Feed, type Publication } from "../core/publication.ts";
import { DEFAULT_ALGORITHM, rank } from "../core/ranking.ts";
import { REPORT_CSP, channelHtml, reportHtml } from "../core/report-html.ts";
import { touching } from "../core/actions.ts";
import { publicationOfCreation } from "../core/creations.ts";
import { bytesOf } from "../core/photo.ts";
import { PHOTO_HEADERS } from "./creations.ts";
import type { ActionStore } from "../store/actions.ts";
import type { CreationStore } from "../store/creations.ts";
import type { SharingStore } from "../store/sharing.ts";
import type { Store } from "../store/store.ts";

export const FLUX = "/api/flux";
const FEED_LENGTH = 50;
const MAX_LENGTH = 200;

/** A publication and when it reached its reader: when Radar found it, when the user shared it, or when they last wrote it. */
type Entry = { publication: Publication; at: string };
type Opened = { name: string; kind: "recipe" | "channel" | "project" | "creations"; entries: Entry[]; removed?: { id: string; deleted_at: string }[] };

export interface FluxDeps {
  store: Store;
  sharing: SharingStore;
  actions: ActionStore;
  /** None: an address of the user's own publications opens nothing. */
  creations?: CreationStore;
  /** The origin the readers use, when it is not the request's (RADAR_SHARE_ORIGIN). */
  origin?: string;
  now?: () => Date;
}

export function fluxRoutes({ store, sharing, actions, creations, origin, now = () => new Date() }: FluxDeps): Hono {
  const app = new Hono();
  const baseOf = (c: Context, token: string) => `${origin ?? new URL(c.req.url).origin}${FLUX}/${token}`;

  app.use(`${FLUX}/*`, async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer"); // the address holds the token: never told to a page it links to
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Robots-Tag", "noindex, nofollow");
  });

  /** What the token opens; null when it opens nothing, or that is gone. */
  async function open(token: string, base?: string): Promise<Opened | null> {
    const access = await sharing.resolve(token);
    if (!access) return null;
    const { userId, target } = access;
    if ("creations" in target) {
      if (!creations) return null;
      const author = await creations.author(userId);
      return {
        name: "Mes publications",
        kind: "creations",
        entries: (await creations.list(userId)).map((x) => ({ at: x.updatedAt ?? x.createdAt, publication: publicationOfCreation(x, author, base ? (place) => `${base}/photos/${x.id}${place ? `.${place + 1}` : ""}.jpg` : undefined) })),
        removed: await creations.removed(userId),
      };
    }
    if ("channelId" in target) {
      const channel = await sharing.shared(target.channelId);
      return (
        channel && {
          name: channel.name,
          kind: "channel",
          entries: channel.publications.map((p) => ({ at: p.sharedAt, publication: publicationOfReport(p.report, { id: p.id, channel: target.channelId, visibility: p.visibility, ...(base && { url: `${base}/${p.id}` }) }) })),
        }
      );
    }
    if ("projectId" in target) {
      const project = (await actions.projects(userId)).find((p) => p.id === target.projectId);
      if (!project) return null;
      const byId = new Map((await store.listFollows(userId)).map((f) => [f.id, f]));
      const dateOf = (i: { publishedAt: string | null; createdAt: string }) => i.publishedAt ?? i.createdAt;
      return {
        name: project.name,
        kind: "project",
        // Read or not: another app shows what came, newest first. What the user refused stays out.
        entries: (await store.listItemsWithSummary(userId))
          .filter((i) => i.feedback !== "not" && touching(i, [project]).length > 0)
          .sort((a, b) => dateOf(b).localeCompare(dateOf(a)))
          .flatMap((i) => {
            const publication = publicationOfItem(i, byId.get(i.followId)!);
            return publication ? [{ publication, at: i.createdAt }] : [];
          }),
      };
    }
    const algorithm = (await store.getSettings(userId)).algorithm ?? DEFAULT_ALGORITHM;
    if (!algorithm.profiles.some((p) => p.name === target.recipe)) return null;
    const follows = await store.listFollows(userId);
    const byId = new Map(follows.map((f) => [f.id, f]));
    const ranked = rank(await store.listItemsWithSummary(userId), follows, { ...algorithm, active: target.recipe }, now().getTime());
    return {
      name: `Radar : ${target.recipe}`,
      kind: "recipe",
      entries: ranked.flatMap(({ item }) => {
        const publication = publicationOfItem(item, byId.get(item.followId)!);
        return publication ? [{ publication, at: item.createdAt }] : [];
      }),
    };
  }

  const gone = (c: Context) => c.json({ error: "no such feed" }, 404);

  // The reading API: what came since a date, in the feed's order.
  app.get(`${FLUX}/publications`, async (c) => {
    const token = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
    const opened = await open(token, baseOf(c, token));
    if (!opened) return c.json({ error: "a valid token is needed: Authorization: Bearer <token>" }, 401);
    const since = c.req.query("since");
    if (since !== undefined && Number.isNaN(Date.parse(since))) throw new InputError("since", "since must be an ISO date");
    const limit = Number(c.req.query("limit") ?? FEED_LENGTH);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LENGTH) throw new InputError("limit", `limit must be an integer from 1 to ${MAX_LENGTH}`);
    const from = since === undefined ? -Infinity : Date.parse(since);
    const entries = opened.entries.filter((e) => Date.parse(e.at) > from);
    const removed = opened.removed?.filter((r) => Date.parse(r.deleted_at) > from);
    return c.json({ v: 1, name: opened.name, kind: opened.kind, total: entries.length, publications: entries.slice(0, limit).map((e) => e.publication), ...(removed && { removed }) });
  });

  const feedOf = (o: Opened, base: string, file: string): Feed => ({
    title: o.name,
    description: o.kind === "creations" ? "Ce que j’ai publié moi-même." : o.kind === "channel" ? `Les rapports partagés de « ${o.name} ».` : o.kind === "project" ? `Ce que Radar a trouvé pour « ${o.name} ».` : "Les nouveautés de Radar, dans l’ordre de cette recette.",
    ...(o.kind === "channel" && { page: base }),
    self: `${base}/${file}`,
    publications: o.entries.slice(0, FEED_LENGTH).map((e) => e.publication),
  });

  app.get(`${FLUX}/:token/feed.json`, async (c) => {
    const base = baseOf(c, c.req.param("token"));
    const opened = await open(c.req.param("token"), base);
    return opened ? c.body(JSON.stringify(jsonFeed(feedOf(opened, base, "feed.json"))), 200, { "Content-Type": "application/feed+json; charset=utf-8" }) : gone(c);
  });

  app.get(`${FLUX}/:token/feed.xml`, async (c) => {
    const base = baseOf(c, c.req.param("token"));
    const opened = await open(c.req.param("token"), base);
    return opened ? c.body(rssFeed(feedOf(opened, base, "feed.xml")), 200, { "Content-Type": "application/rss+xml; charset=utf-8" }) : gone(c);
  });

  // A photo among the user's own publications: « <id>.jpg », and « <id>.2.jpg » for the second of an album.
  app.get(`${FLUX}/:token/photos/:file`, async (c) => {
    const access = await sharing.resolve(c.req.param("token"));
    const [, id, nth] = /^([\w-]+)(?:\.([2-9]|\d\d))?\.jpg$/.exec(c.req.param("file")) ?? [];
    const photo = access && "creations" in access.target && id ? await creations?.photo(access.userId, id, { place: nth ? Number(nth) - 1 : 0 }) : null;
    return photo ? c.body(bytesOf(photo.data), 200, PHOTO_HEADERS) : gone(c);
  });

  // A channel's page, and each report shared in it.
  const channelOf = async (token: string) => {
    const access = await sharing.resolve(token);
    return access && "channelId" in access.target ? sharing.shared(access.target.channelId) : null;
  };

  app.get(`${FLUX}/:token`, async (c) => {
    const channel = await channelOf(c.req.param("token"));
    if (!channel) return gone(c);
    c.header("Content-Security-Policy", REPORT_CSP);
    return c.html(channelHtml(channel.name, channel.publications.map((p) => ({ report: p.report, href: `${FLUX}/${c.req.param("token")}/${p.id}` })), `${FLUX}/${c.req.param("token")}`));
  });

  app.get(`${FLUX}/:token/:publication`, async (c) => {
    const p = (await channelOf(c.req.param("token")))?.publications.find((x) => x.id === c.req.param("publication"));
    if (!p) return gone(c);
    c.header("Content-Security-Policy", REPORT_CSP);
    return c.html(reportHtml(sharedReport(p.report)));
  });

  return app;
}

/**
 * The door for readers outside the PC (RADAR_SHARE_PORT): these reads alone, on a port of their own, so a tunnel that
 * points to it opens nothing else of Radar, whatever host a request names.
 */
export function shareDoor(deps: FluxDeps): Hono {
  const app = new Hono();
  app.route("/", fluxRoutes(deps));
  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
