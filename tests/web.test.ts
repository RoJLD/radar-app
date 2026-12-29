import { describe, expect, it } from "vitest";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { blips, digestView, esc, feedView, fmtClock, followLine, kindsFor, offerLabel, offersLinks, progressAt, replacePlan, resumeLabel, sourceBody, unitFor, sourceLine, storedDigestView, unseen } from "../web/logic.js";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { ApiError, createApi } from "../web/api.js";

const follows = [
  { id: "a", name: "An anime", category: "oeuvre", kind: "Anime", progress: { done: 8, total: 12, unit: "épisodes" } },
  { id: "t", name: "A topic", category: "theme", kind: null, progress: null },
];
const item = (id: string, followId: string, priority: string, seen = false) => ({ id, followId, priority, seen, title: id, detail: "" });
const items = [item("1", "a", "now"), item("2", "t", "later"), item("3", "a", "week", true), item("4", "gone", "now")];

describe("the page's logic", () => {
  it("counts the unseen items of existing follows only", () => {
    expect(unseen(items, follows).map((i: { id: string }) => i.id)).toEqual(["1", "2"]);
  });

  it("groups the feed by priority, then the seen ones, for a filter", () => {
    const v = feedView(items, follows, "all");
    expect(v.groups.map((g: { priority: string }) => g.priority)).toEqual(["now", "later"]);
    expect(v.seen.map((i: { id: string }) => i.id)).toEqual(["3"]);
    expect(feedView(items, follows, "theme").groups).toHaveLength(1);
    expect(feedView(items, follows, "lieu").empty).toBe(true);
    expect(feedView([item("3", "a", "week", true)], follows, "all").allSeen).toBe(true);
  });

  it("says how far behind a follow is, or that its alerts are on", () => {
    expect(followLine(follows[0])).toEqual({ text: "4 épisodes de retard · 8/12", percent: 67, behind: 4 });
    expect(followLine({ ...follows[0], progress: { done: 12, total: 12, unit: "épisodes" } }).text).toBe("À jour · 12/12");
    expect(followLine(follows[1]).text).toBe("Thèmes · alertes actives");
  });

  it("sums up the digest", () => {
    const d = digestView(items, follows);
    expect(d.counts).toEqual({ now: 1, week: 0, later: 1 });
    expect(d.title).toBe("2 nouveautés pour toi");
    expect(d.top.map((i: { id: string }) => i.id)).toEqual(["1"]);
    expect(digestView([], []).title).toBe("Rien de neuf cette semaine");
    expect(digestView(items, follows).sub).toBe("Suivi de 2 éléments · résumé du lundi");
    expect(digestView(items, follows, "off").sub).toBe("Suivi de 2 éléments · digest désactivé");
  });

  it("shows the stored digest: its counts as stored, its items as they are now, the « now » ones on top", () => {
    const answer = {
      frequency: "weekly",
      nextAt: "2026-12-13T23:00:00.000Z",
      digest: { periodStart: "2026-11-29T23:00:00.000Z", periodEnd: "2026-12-06T23:00:00.000Z", counts: { now: 2, week: 1, later: 0 }, itemIds: ["1", "4", "3"] },
    };
    const d = storedDigestView(answer, items, follows);
    expect(d.title).toBe("3 nouveautés la semaine dernière");
    expect(d.heading).toBe("Ton digest de la semaine");
    expect(d.sub).toBe("Du lundi 30 novembre au dimanche 6 décembre · le prochain lundi 14 décembre");
    expect(d.counts).toEqual({ now: 2, week: 1, later: 0 });
    expect(d.list.map((i: { id: string }) => i.id)).toEqual(["1", "3"]); // "4"'s follow is gone
    expect(d.top.map((i: { id: string }) => i.id)).toEqual(["1"]);
    const daily = storedDigestView({ ...answer, frequency: "daily", digest: { ...answer.digest, periodStart: "2026-12-05T23:00:00.000Z", counts: { now: 0, week: 0, later: 0 }, itemIds: [] } }, items, follows);
    expect(daily).toMatchObject({ heading: "Ton digest du jour", title: "Rien de neuf hier", listTitle: "Toute la journée" });
    expect(daily.sub).toMatch(/^Le dimanche 6 décembre/);
    expect(storedDigestView({ frequency: "off", digest: null, nextAt: null }, items, follows)).toBeNull();
    expect(storedDigestView(undefined, items, follows)).toBeNull();
  });

  it("places one blip per unseen item inside the radar", () => {
    const b = blips(items, follows);
    expect(b).toHaveLength(2);
    for (const p of b) expect(Math.hypot(p.x - 84, p.y - 84)).toBeLessThanOrEqual(80);
  });

  it("escapes text and formats the clock", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(fmtClock(1500)).toBe("25:00");
    expect(fmtClock(61)).toBe("01:01");
  });

  it("offers the source kinds suited to a follow first, and builds the body of a source", () => {
    const kinds = [
      { id: "rss", families: ["oeuvre", "theme"], fields: [] },
      { id: "anilist", families: ["oeuvre"], fields: [] },
      { id: "venue", families: ["lieu"], fields: [{ key: "selector", required: true }, { key: "note" }] },
    ];
    expect(kindsFor(kinds, "lieu").map((k: { id: string }) => k.id)).toEqual(["venue", "rss", "anilist"]);
    expect(kindsFor(kinds, "oeuvre").map((k: { id: string }) => k.id)).toEqual(["rss", "anilist", "venue"]);
    expect(sourceBody(kinds[2], " https://venue.example/ ", { selector: " .show ", note: "  " })).toEqual({
      source: "venue",
      ref: "https://venue.example/",
      settings: { selector: ".show" },
    });
    expect(sourceBody(kinds[1], "424242", {})).toEqual({ source: "anilist", ref: "424242", settings: {} });
  });
});

describe("the passkey helpers", () => {
  // @ts-expect-error the page's modules are plain JavaScript, served as they are
  const pk = () => import("../web/passkey.js");

  it("turn base64url into bytes and back", async () => {
    const { b64urlToBuf, bufToB64url } = await pk();
    const bytes = new Uint8Array([0, 251, 255, 62, 63, 1]);
    const s = bufToB64url(bytes.buffer);
    expect(s).not.toMatch(/[+/=]/);
    expect([...new Uint8Array(b64urlToBuf(s))]).toEqual([...bytes]);
  });

  it("prepare the server's options for navigator.credentials", async () => {
    const { creationOptions, requestOptions, bufToB64url } = await pk();
    const id = bufToB64url(new Uint8Array([7, 8]).buffer);
    const c = creationOptions({ challenge: id, user: { id, name: "x" }, rp: { id: "localhost" }, excludeCredentials: [{ id, type: "public-key" }] });
    expect(c.challenge).toBeInstanceOf(ArrayBuffer);
    expect(c.user.id).toBeInstanceOf(ArrayBuffer);
    expect(c.excludeCredentials[0].id).toBeInstanceOf(ArrayBuffer);
    expect(requestOptions({ challenge: id }).allowCredentials).toEqual([]);
  });

  it("turn a credential into the JSON the server checks", async () => {
    const { registrationJSON, authenticationJSON } = await pk();
    const buf = (...b: number[]) => new Uint8Array(b).buffer;
    const reg = registrationJSON({ id: "AQI", rawId: buf(1, 2), type: "public-key", response: { clientDataJSON: buf(3), attestationObject: buf(4), getTransports: () => ["internal"] } });
    expect(reg).toMatchObject({ id: "AQI", rawId: "AQI", response: { clientDataJSON: "Aw", attestationObject: "BA", transports: ["internal"] } });
    const auth = authenticationJSON({ id: "AQI", rawId: buf(1, 2), type: "public-key", response: { clientDataJSON: buf(3), authenticatorData: buf(5), signature: buf(6), userHandle: null } });
    expect(auth.response).toEqual({ clientDataJSON: "Aw", authenticatorData: "BQ", signature: "Bg", userHandle: undefined });
  });

  it("name the device from the browser", async () => {
    const { deviceLabel } = await pk();
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15)")).toBe("Android");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("PC Windows");
  });
});

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const routes = (fn: (path: string) => Response | Promise<Response>) => async (url: string) => fn(url);
const DIGEST = { frequency: "weekly", digest: null, nextAt: "2026-12-13T23:00:00.000Z" };
const okRoutes = routes((p) => json(200, p === "/api/settings" ? { filter: "all", reward: false } : p === "/api/digest" ? DIGEST : []));

describe("the API client", () => {
  it("loads online and keeps a snapshot, then opens offline on it", async () => {
    const storage = memoryStorage();
    const online = await createApi({ fetch: okRoutes, storage, now: () => new Date("2026-12-07T10:00:00Z") }).load();
    expect(online).toMatchObject({ offline: false, follows: [], digest: DIGEST, savedAt: "2026-12-07T10:00:00.000Z" });
    const down = routes(() => {
      throw new TypeError("failed to fetch");
    });
    const offline = await createApi({ fetch: down, storage }).load();
    expect(offline).toMatchObject({ offline: true, digest: DIGEST, savedAt: "2026-12-07T10:00:00.000Z" });
  });

  it("opens offline on a 5xx, but throws a 401 and an offline start with no snapshot", async () => {
    const storage = memoryStorage();
    await createApi({ fetch: okRoutes, storage }).load();
    expect((await createApi({ fetch: routes(() => json(502, {})), storage }).load()).offline).toBe(true);
    await expect(createApi({ fetch: routes(() => json(401, { error: "sign in first" })), storage }).load()).rejects.toMatchObject({ status: 401 });
    const down = routes(() => {
      throw new TypeError("failed to fetch");
    });
    await expect(createApi({ fetch: down, storage: memoryStorage() }).load()).rejects.toBeInstanceOf(ApiError);
  });

  it("sends writes as JSON and throws the server's refusal with its field", async () => {
    const seen: { method?: string; body?: string; url: string; keepalive?: boolean }[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string }) => {
      seen.push({ url, ...init });
      return url.includes("follows") && init.method === "POST" ? json(400, { error: "name must be a non-empty string", field: "name" }) : new Response(null, { status: 204 });
    };
    const api = createApi({ fetch, storage: memoryStorage() });
    await expect(api.addFollow({ name: " " })).rejects.toMatchObject({ status: 400, field: "name" });
    expect(await api.deleteFollow("a/b")).toBeNull();
    expect(seen[1]).toMatchObject({ method: "DELETE", url: "/api/follows/a%2Fb" });
    expect(seen[1]!.keepalive).toBeUndefined();
    await api.deleteFollow("a", true); // the page is closing: the request must outlive it
    expect(seen[2]!.keepalive).toBe(true);
    expect(JSON.parse(seen[0]!.body!)).toEqual({ name: " " });
  });

  it("lists a follow's sources and removes one (the « Sources » dialog)", async () => {
    const seen: { method?: string; url: string }[] = [];
    const fetch = async (url: string, init: { method?: string }) => {
      seen.push({ url, ...init });
      return init.method === "GET" ? json(200, [{ id: "s1", source: "rss", ref: "https://x.test/rss" }]) : new Response(null, { status: 204 });
    };
    const api = createApi({ fetch, storage: memoryStorage() });
    expect(await api.listSources("f/1")).toEqual([{ id: "s1", source: "rss", ref: "https://x.test/rss" }]);
    expect(await api.removeSource("s/1")).toBeNull();
    expect(seen).toMatchObject([
      { method: "GET", url: "/api/follows/f%2F1/sources" },
      { method: "DELETE", url: "/api/sources/s%2F1" },
    ]);
  });
});

describe("where the user stands (« Où tu en es », « Reprendre »)", () => {
  const f = { id: "a", name: "An anime", category: "oeuvre", progress: null as null | { done: number; total: number; unit: string } };
  const eps = [1, 2, 12].map((n) => ({ id: `i${n}`, followId: "a", externalId: `anilist:1:ep${n}` }));
  const other = { id: "x", followId: "b", externalId: "anilist:2:ep40" };

  it("sets done where typed and the total at least what was released, in that unit", () => {
    expect(progressAt(f, [...eps, other], 5, "épisodes")).toEqual({ done: 5, total: 12, unit: "épisodes" });
    expect(progressAt(f, eps, 15, "épisodes")).toEqual({ done: 15, total: 15, unit: "épisodes" });
    expect(progressAt(f, eps, 3, "chapitres")).toEqual({ done: 3, total: 3, unit: "chapitres" });
    expect(progressAt({ ...f, progress: { done: 2, total: 20, unit: "épisodes" } }, eps, 4, "épisodes").total).toBe(20);
    expect(progressAt(f, [], 0, "épisodes")).toEqual({ done: 0, total: 1, unit: "épisodes" });
  });

  it("offers the follow's unit, else its items' step, and names the next one to resume", () => {
    expect(unitFor(f, eps)).toBe("épisodes");
    expect(unitFor(f, [{ id: "c", followId: "a", externalId: "mangaupdates:9:ch7" }])).toBe("chapitres");
    expect(unitFor({ ...f, progress: { done: 1, total: 3, unit: "tomes" } }, eps)).toBe("tomes");
    expect(resumeLabel(f)).toBe("Ouvrir");
    expect(resumeLabel({ ...f, progress: { done: 8, total: 12, unit: "épisodes" } })).toBe("Reprendre · ép. 9");
    expect(resumeLabel({ ...f, progress: { done: 57, total: 61, unit: "chapitres" } })).toBe("Reprendre · ch. 58");
    expect(resumeLabel({ ...f, progress: { done: 1, total: 3, unit: "tomes" } })).toBe("Reprendre");
  });
});

describe("a follow's sources in the dialog", () => {
  const kinds = [{ id: "rss", label: "Flux RSS ou Atom" }, { id: "anilist", label: "Anime (AniList)" }];
  const now = Date.parse("2026-12-07T22:00:00Z");
  const src = { id: "s", source: "rss", ref: "https://x.test/rss", lastCheckedAt: null, lastError: null, errorCount: 0 };

  it("names the kind, the reference and how its checks go", () => {
    expect(sourceLine(src, kinds, now)).toEqual({ label: "Flux RSS ou Atom", ref: "https://x.test/rss", status: "Pas encore vérifiée", failing: false });
    expect(sourceLine({ ...src, lastCheckedAt: "2026-12-07T21:55:00Z" }, kinds, now).status).toBe("Vérifiée il y a 5 min");
    expect(sourceLine({ ...src, lastCheckedAt: "2026-12-07T19:00:00Z" }, kinds, now).status).toBe("Vérifiée il y a 3 h");
    expect(sourceLine({ ...src, lastCheckedAt: "2026-12-05T22:00:00Z" }, kinds, now).status).toBe("Vérifiée il y a 2 j");
  });

  it("shows a failing source with its error, and an unknown kind by its id", () => {
    const failing = sourceLine({ ...src, lastCheckedAt: "2026-12-07T21:00:00Z", lastError: "the feed answered HTTP 403", errorCount: 2 }, kinds, now);
    expect(failing).toMatchObject({ status: "En échec (2) : the feed answered HTTP 403", failing: true });
    expect(sourceLine({ ...src, source: "tmdb" }, kinds, now).label).toBe("tmdb");
  });

  it("offers « Proposer depuis les sources » only when a source can say where to watch, and labels each offer", () => {
    const withLinks = [...kinds.filter((k: { id: string }) => k.id !== "anilist"), { id: "anilist", label: "Anime (AniList)", families: ["oeuvre"], links: true }];
    expect(offersLinks([src], withLinks)).toBe(false);
    expect(offersLinks([src, { ...src, id: "a", source: "anilist" }], withLinks)).toBe(true);
    expect(offersLinks([], withLinks)).toBe(false);
    expect(offerLabel({ url: "https://adn.test/1", site: "ADN", language: "French" })).toBe("ADN (français)");
    expect(offerLabel({ url: "https://cr.test/1", site: "Crunchyroll", language: null })).toBe("Crunchyroll");
    expect(offerLabel({ url: "https://x.test/1", site: "Bilibili", language: "Thai" })).toBe("Bilibili (Thai)");
  });

  it("replaces a source by adding the new one first, unless kind and address stay (the store would refuse it)", () => {
    expect(replacePlan(src, { source: "rss", ref: "https://y.test/rss", settings: {} })).toBe("add-first");
    expect(replacePlan(src, { source: "anilist", ref: "https://x.test/rss", settings: {} })).toBe("add-first");
    expect(replacePlan({ ...src, source: "venue" }, { source: "venue", ref: "https://x.test/rss", settings: { selector: ".show" } })).toBe("remove-first");
  });
});
