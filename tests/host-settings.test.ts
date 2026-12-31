// What the owner plugs in from the page (src/node/host-settings.ts, src/api/host-settings.ts) and the AI they choose
// (src/node/ai.ts): kept for the next start, never shown again, from this computer's page alone. No network.
import type { AiRunner } from "@hub/web-kit/ai";
import { memoryVault } from "@hub/web-kit/ai";
import { fileSecrets } from "@hub/web-kit/secrets/node";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiChoiceFor, answerer } from "../src/node/ai.ts";
import { hostSettingsIn, SECRET } from "../src/node/host-settings.ts";
import { buildServer } from "../src/node/server.ts";
import { servicesIn } from "../src/node/services.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { hubState, plugState } from "../web/host.js";

const KEY = "invented-youtube-key-000000"; // gitleaks:allow
const MAIL = { user: "radar@gmail.com", password: "abcd efgh ijkl mnop", to: "me@work.example" };
const HUB = { HUB_BUS_URL: "mqtt://127.0.0.1:1883", HUB_BUS_PASSWORD_RADAR: "invented", HUB_DATA: "/hub/data" };

function world(root = "/radar") {
  const home = mkdtempSync(join(tmpdir(), "radar-host-"));
  const secrets = fileSecrets({ env: {}, home });
  const said: string[] = [];
  const changed: string[] = [];
  const start = (env: Record<string, string | undefined> = {}, folder = root) => hostSettingsIn({ env, root: folder, secrets, changed: (p) => changed.push(p), log: (l) => said.push(l) });
  return { secrets, said, changed, start };
}

describe("the settings typed in the page", () => {
  it("serve at once and at the next start, in a file of this user alone, and forgetting gives the host's own back", () => {
    const { secrets, changed, start } = world();
    const s = start({ RADAR_YOUTUBE_KEY: "the host's" });
    s.save("youtube", { key: ` ${KEY} ` });
    expect([s.env().RADAR_YOUTUBE_KEY, start().env().RADAR_YOUTUBE_KEY, changed]).toEqual([KEY, KEY, ["youtube"]]);
    if (process.platform !== "win32") expect(statSync(secrets.file(SECRET)).mode & 0o777).toBe(0o600);
    s.forget("youtube");
    expect([s.env().RADAR_YOUTUBE_KEY, s.read().youtube]).toEqual(["the host's", { on: true, kept: false }]);
    expect(start().env().RADAR_YOUTUBE_KEY).toBeUndefined();
  });

  it("give a mailbox its server, and never send a password to another server than its own", () => {
    const s = world().start({ RADAR_SMTP_HOST: "smtp.old.example", RADAR_SMTP_PORT: "587", RADAR_SMTP_USER: "old@old.example", RADAR_SMTP_PASSWORD: "old" });
    expect(() => s.save("mail", { ...MAIL, password: "" })).toThrow(/mot de passe/);
    s.save("mail", MAIL);
    expect(s.env()).toMatchObject({ RADAR_SMTP_HOST: "smtp.gmail.com", RADAR_SMTP_PASSWORD: "abcdefghijklmnop", RADAR_MAIL_TO: "me@work.example" });
    expect(s.env().RADAR_SMTP_PORT).toBeUndefined(); // the host's other box is replaced whole
    s.save("mail", { ...MAIL, password: "", to: "" });
    expect([s.env().RADAR_SMTP_PASSWORD, s.env().RADAR_MAIL_TO]).toEqual(["abcdefghijklmnop", undefined]);
    expect(() => s.save("mail", { ...MAIL, password: "", host: "smtp.elsewhere.example" })).toThrow(/mot de passe/);
  });

  it.each([
    ["mail", { ...MAIL, user: "not an address" }, "user"],
    ["mail", { ...MAIL, to: "a@x.example, b@x.example" }, "to"],
    ["mail", { user: "me@work.example", password: "x" }, "host"],
    ["mail", { ...MAIL, host: "http://smtp.example" }, "host"],
    ["mail", { ...MAIL, port: "99999" }, "port"],
    ["inbox", { ...MAIL, folder: "a\r\nb" }, "folder"],
    ["youtube", { key: "two words here, and long" }, "key"],
    ["hub", {}, "hub"],
  ] as const)("refuse a bad %s: %j", (part, body, field) => {
    const { start, changed } = world();
    expect(() => start().save(part, body)).toThrow(expect.objectContaining({ field }) as Error);
    expect(changed).toEqual([]);
  });

  it("start without them, and say so, when the file is damaged", () => {
    const { start, secrets, said } = world();
    start().save("youtube", { key: KEY });
    writeFileSync(secrets.file(SECRET), "{half");
    expect(start({ RADAR_YOUTUBE_KEY: "the host's" }).env().RADAR_YOUTUBE_KEY).toBe("the host's");
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain(KEY);
  });
});

describe("the hub's link", () => {
  it("is kept on ask, holds without the hub's variables, and follows the hub when it changes", () => {
    const { start } = world();
    expect(start(HUB).read().hub).toEqual({ on: true, kept: false, seen: true });
    expect(start().read().hub).toEqual({ on: false, kept: false, seen: false });
    start(HUB).save("hub", {});
    const alone = start();
    expect([alone.env(), alone.read().hub]).toEqual([HUB, { on: true, kept: true, seen: false }]);
    start({ HUB_BUS_URL: "mqtt://127.0.0.1:1999" });
    expect(start().env()).toEqual({ HUB_BUS_URL: "mqtt://127.0.0.1:1999" });
    alone.forget("hub");
    expect(start().env()).toEqual({});
  });

  it("is never taken by a copy of Radar in another folder", () => {
    const { start } = world();
    start(HUB).save("hub", {});
    expect(start({}, "/trial").env()).toEqual({});
    expect(start().env()).toEqual(HUB);
  });
});

describe("their API", () => {
  const PAGE = { host: "127.0.0.1:8790", origin: "http://127.0.0.1:8790", "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const serve = async (runner: AiRunner | null = null) => {
    const { start } = world();
    const db = sqliteDb(memoryDb());
    await new Store(db).ensureUser(ALICE, "Alice");
    const vault = memoryVault();
    const ai = aiChoiceFor(db, runner, vault);
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: 8790, host: start(), aiChoice: ai.routes, ai: () => Boolean(ai.runner()), answer: answerer(db, ai.runner, ai.caps) });
    const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await app.request(`http://127.0.0.1:8790${path}`, { method, headers: { ...PAGE, ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      const text = await r.text();
      return { status: r.status, text, json: (text ? JSON.parse(text) : null) as never };
    };
    return { ask, db, ai, vault };
  };

  it("never answers with a key or a password", async () => {
    const { ask } = await serve();
    const saved = [await ask("PUT", "/api/host-settings/youtube", { key: KEY }), await ask("PUT", "/api/host-settings/mail", MAIL), await ask("GET", "/api/host-settings")];
    for (const r of saved) {
      expect(r.status).toBe(200);
      expect(r.text).not.toMatch(/invented-youtube|abcd|password/i);
    }
    expect(saved[2]!.json).toMatchObject({ youtube: { on: true, kept: true }, mail: { on: true, kept: true, user: "radar@gmail.com", host: "smtp.gmail.com" }, inbox: { on: false } });
    expect(((await ask("DELETE", "/api/host-settings/mail")).json as { mail: object }).mail).toMatchObject({ on: false, kept: false, user: "" });
    expect((await ask("PUT", "/api/host-settings/other", {})).status).toBe(404);
  });

  it("shows and changes nothing for a request a proxy carries from another device", async () => {
    const { ask } = await serve();
    const phone = { "x-forwarded-for": "100.64.0.2" };
    expect(await ask("GET", "/api/host-settings", undefined, phone)).toMatchObject({ status: 200, json: null });
    for (const [method, path] of [["PUT", "youtube"], ["DELETE", "youtube"], ["POST", "inbox/test"]] as const) expect((await ask(method, `/api/host-settings/${path}`, method === "DELETE" ? undefined : { key: KEY }, phone)).status, path).toBe(403);
    expect((await ask("POST", "/api/ai/choice/save", { provider: "ollama", model: "m" }, phone)).status).toBe(403);
  });

  it("has the chosen AI answer from the next question on, with one limit for all its uses", async () => {
    const { ask, ai, db, vault } = await serve();
    expect((await ask("GET", "/api/ai")).json).toEqual({ available: false });
    expect((await ask("GET", "/api/recall?q=feedback")).json).toMatchObject({ ai: false });
    expect((await ask("POST", "/api/ai/choice/save", { provider: "ollama", model: "invented:1b", limit: 1 })).status).toBe(200);
    expect((await ask("GET", "/api/ai")).json).toEqual({ available: true });
    expect((await ask("GET", "/api/recall?q=feedback")).json).toMatchObject({ ai: true });
    expect(vault.read()).toMatchObject({ provider: "ollama", model: "invented:1b" });
    expect([ai.caps(20).limit, ai.caps(20, "_ai_questions").limit]).toEqual([1, 1]);
    expect([await ai.caps(20).take(ALICE, "2026-12-30"), await ai.caps(20, "_ai_questions").take(ALICE, "2026-12-30")]).toEqual([true, false]);
    await ask("POST", "/api/ai/choice/off", {});
    expect((await ask("GET", "/api/ai")).json).toEqual({ available: false });
    expect(ai.caps(20, "_ai_questions").limit).toBe(20);
    expect(await db.first("SELECT 1 AS one")).toEqual({ one: 1 });
  });

  it("keeps the AI set on the host outside the page, until another is chosen", async () => {
    const { ask, ai } = await serve({ name: "host", run: async () => ({ text: "ok", truncated: false, modelTierApplied: "default" }) });
    expect([ai.runner()?.name, (await ask("GET", "/api/ai")).json]).toEqual(["host", { available: true }]);
    await ask("POST", "/api/ai/choice/save", { provider: "ollama", model: "invented:1b" });
    expect(ai.runner()?.name).toBe("ollama");
  });
});

it("offers the AI's switch while an AI is there, without a restart", () => {
  let there = false;
  const s = servicesIn(mkdtempSync(join(tmpdir(), "radar-offer-")), () => ["sources", ...(there ? (["ai"] as const) : [])], () => {});
  expect([s.read(), s.on("ai")]).toEqual([{ sources: true }, false]);
  there = true;
  expect([s.read(), s.on("ai")]).toEqual([{ sources: true, ai: true }, true]);
});

it("reads again at once the sources that waited for what was plugged in, and no other", async () => {
  const db = sqliteDb(memoryDb());
  const follow = await new Store(db).ensureUser(ALICE, "Alice").then(() => new Store(db).createFollow(ALICE, { name: "F", category: "theme", kind: null, progress: null }));
  const sources = new SourceStore(db);
  for (const source of ["youtube", "rss"]) await sources.add(ALICE, follow.id, { source, ref: source, settings: {} });
  await db.run("UPDATE follow_sources SET next_due_at = '2999-01-01T00:00:00.000Z', error_count = 3");
  await sources.retry(["youtube"]);
  expect((await sources.list(ALICE, follow.id)).map((s) => [s.source, s.nextDueAt! < "2999"])).toEqual([["youtube", true], ["rss", false]]);
});

it("says in the page what is plugged in, and where it was set", () => {
  expect(plugState("mail", { on: true, kept: false, user: "a@x.example", to: "" })).toBe("a@x.example vers a@x.example, réglé en dehors de cette page.");
  expect(plugState("youtube", { on: false, kept: false })).toBe("Pas branché.");
  expect(hubState({ on: false, kept: false, seen: false })).toMatchObject({ checked: false, can: false });
  expect(hubState({ on: true, kept: true, seen: false })).toMatchObject({ checked: true, can: true });
  expect(readFileSync(join(import.meta.dirname, "..", "web", "host.js"), "utf8")).not.toContain("innerHTML");
});
