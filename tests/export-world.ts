// The data `fixtures/export/` was exported from: an invented user's follows (an anime followed with its progress, link
// and source, a film « À voir » with a source and a seen trailer, a theme with a feed's settings), seen and unseen
// items. tests/restore.test.ts checks that the export still writes the fixture, then restores it.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";

export async function exportWorld(userId = ALICE) {
  const db = sqliteDb(memoryDb());
  let n = 0;
  const store = new Store(db, () => new Date("2026-12-07T10:00:00Z"), () => `id-${++n}`);
  const sources = new SourceStore(db, () => new Date("2026-12-07T10:00:00Z"), () => `src-${++n}`);
  await store.ensureUser(userId, "Alice");
  const anime = await store.createFollow(userId, { name: "An | anime", category: "oeuvre", kind: "Anime", progress: { done: 1, total: 12, unit: "épisodes" }, link: "https://watch.example/anime/1" });
  const film = await store.createFollow(userId, { name: "A film to see", category: "oeuvre", kind: "Film", progress: null, status: "watchlist" });
  const theme = await store.createFollow(userId, { name: "Night skies", category: "theme", kind: null, progress: null });
  await sources.add(userId, anime.id, { source: "anilist", ref: "101", settings: {} });
  await sources.add(userId, film.id, { source: "youtube", ref: "UC-example-trailers", settings: {} });
  await sources.add(userId, theme.id, { source: "rss", ref: "https://feeds.example/night-skies.xml", settings: { keywords: ["comet", "eclipse"] } });
  const e1 = await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep1", title: "Episode 1", priority: "now", publishedAt: "2026-11-01T10:00:00Z", url: "https://anime.example/101/1" });
  const e2 = await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep2", title: "Episode 2", priority: "now", publishedAt: "2026-11-08T10:00:00Z" });
  await store.addItem(userId, { followId: anime.id, source: "anilist", externalId: "anilist:101:ep3", title: "Episode 3", priority: "now", publishedAt: "2026-11-15T10:00:00Z" });
  const trailer = await store.addItem(userId, { followId: film.id, source: "youtube", externalId: "yt:trailer-1", title: "The trailer", detail: "2 min", priority: "later", publishedAt: null, url: "https://video.example/watch/trailer-1" });
  const comet = await store.addItem(userId, { followId: theme.id, source: "rss", externalId: "https://feeds.example/comet", title: "A comet in December", detail: "visible at dawn", priority: "week", publishedAt: "2026-12-01T06:00:00Z" });
  for (const i of [e1, e2, trailer, comet]) await store.setSeen(userId, i!.id, true);
  return { db, store, sources, anime, film, theme };
}
