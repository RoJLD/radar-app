// The reports' way out: the e-mail through a fake SMTP server on 127.0.0.1, its retries, the notification, the text to
// paste, and the server's push keys. Invented addresses; nothing leaves the machine.
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRadar, mayMail, type AuthMode } from "../src/api/radar.ts";
import { MAIL_TRIES, NO_MAILER, type MailMessage, type Mailer } from "../src/core/delivery.ts";
import { reportText } from "../src/core/report-html.ts";
import type { Report, ReportEntry } from "../src/core/report.ts";
import { mailerFrom } from "../src/mail/mail.ts";
import { buildAndDeliver } from "../src/node/deliver.ts";
import { pushSetup } from "../src/node/push-keys.ts";
import { buildServer } from "../src/node/server.ts";
import { ReportStore } from "../src/store/reports.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript, served as they are
import { mailView, reportLine } from "../web/logic.js";

const ENV = { RADAR_SMTP_HOST: "smtp.example.org", RADAR_SMTP_USER: "radar@example.org", RADAR_SMTP_PASSWORD: "x".repeat(8) };
const open: Server[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** An SMTP server that takes one e-mail at a time and keeps what it was told. */
async function fakeSmtp(): Promise<{ port: number; lines: string[] }> {
  const lines: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    let rest = "";
    socket.write("220 fake\r\n");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      const all = (rest + chunk.toString("utf8")).split("\r\n");
      rest = all.pop()!;
      for (const line of all) {
        lines.push(line);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 kept\r\n");
          }
        } else if (/^EHLO/.test(line)) socket.write("250-fake\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH/.test(line)) socket.write("235 ok\r\n");
        else if (line === "DATA") {
          data = true;
          socket.write("354 go\r\n");
        } else if (line === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  open.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, lines };
}

describe("the e-mail's configuration", () => {
  it("says what is missing, takes one address only, and sends to the mailbox itself by default", () => {
    expect(mailerFrom({})).toMatchObject({ send: null, missing: ["RADAR_SMTP_HOST", "RADAR_SMTP_USER", "RADAR_SMTP_PASSWORD"] });
    expect(mailerFrom(ENV)).toMatchObject({ to: "radar@example.org", missing: [] });
    expect(mailerFrom({ ...ENV, RADAR_MAIL_TO: "me@work.example" }).to).toBe("me@work.example");
    expect(mailerFrom({ ...ENV, RADAR_MAIL_TO: "a@x.example, b@x.example" }).missing).toEqual(["RADAR_MAIL_TO (one address)"]);
    expect(mailerFrom({ ...ENV, RADAR_SMTP_PORT: "x" }).send).toBeNull();
  });

  it("sends through the mailbox, to the address and no other", async () => {
    const { port, lines } = await fakeSmtp();
    const m = mailerFrom({ ...ENV, RADAR_SMTP_HOST: "127.0.0.1", RADAR_SMTP_PORT: String(port), RADAR_MAIL_TO: "me@work.example" });
    await m.send!({ subject: "Teams", text: "plain", html: "<p>page</p>" });
    expect(lines.filter((l) => /^(MAIL|RCPT)/.test(l))).toEqual([expect.stringMatching(/^MAIL FROM:<radar@example.org>/), "RCPT TO:<me@work.example>"]);
    expect(lines).toContain("Subject: Teams");
    expect(lines).toContain("<p>page</p>");
  });

  it("is shown to its account only, and never the password", async () => {
    const db = sqliteDb(memoryDb());
    const sent: MailMessage[] = [];
    const mailer: Mailer = { to: "me@work.example", account: "someone-else", missing: [], send: async (m) => void sent.push(m) };
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, mailer });
    expect(await (await app.request("/api/mail")).json()).toEqual({ to: "me@work.example", missing: [], allowed: true });
    expect((await app.request("/api/mail/test", { method: "POST" })).status).toBe(200);
    expect(sent).toHaveLength(1);
    const off = createRadar({ db, auth: { mode: "local", userId: ALICE } });
    expect((await off.request("/api/mail/test", { method: "POST" })).status).toBe(409);
    const refused = createRadar({ db, auth: { mode: "local", userId: ALICE }, mailer: { ...mailer, send: () => Promise.reject(new Error("535 bad login")) } });
    expect((await refused.request("/api/mail/test", { method: "POST" })).status).toBe(502);
    const mode = "passkey" as AuthMode["mode"];
    expect([mayMail(mode, mailer, ALICE), mayMail(mode, mailer, "someone-else"), mayMail(mode, NO_MAILER, ALICE)]).toEqual([false, true, false]);
  });
});

async function world(email = true) {
  let t = Date.parse("2026-12-10T10:00:00Z");
  const now = () => new Date(t);
  const db = sqliteDb(memoryDb());
  const store = new Store(db, now);
  const reports = new ReportStore(db, now);
  await store.ensureUser(ALICE, "Alice");
  const follow = await store.createFollow(ALICE, { name: "Teams", category: "theme", kind: null, progress: null, report: { every: "monthly", email, notify: true, summary: false } });
  await store.addItem(ALICE, { followId: follow.id, source: "rss", externalId: "1", title: "Un titre", priority: "later", publishedAt: "2026-12-12T00:00:00.000Z" });
  t = Date.parse("2027-01-01T06:00:00Z");
  return { reports, follow, hours: (h: number) => (t += h * 3_600_000) };
}

describe("a report's delivery", () => {
  it("notifies once and sends once", async () => {
    const { reports } = await world();
    const send = vi.fn(async () => {});
    const notify = vi.fn(async () => ({ sent: 1, gone: 0, failed: [] }));
    const tell = vi.fn(() => Promise.reject(new Error("no bus"))); // the hub away stops nothing
    const deps = { reports, mailer: { ...NO_MAILER, send }, mayMail: () => true, notify, tell, log: () => {} };
    expect(await buildAndDeliver(deps)).toBe(1);
    expect(await buildAndDeliver(deps)).toBe(0);
    expect(tell).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls).toEqual([[ALICE, expect.objectContaining({ title: "Teams : décembre 2026", body: "Ton rapport est prêt : 1 contenu retenu.", url: "/?v=rapports" })]]);
    expect(send.mock.calls).toEqual([[expect.objectContaining({ subject: "Teams : décembre 2026", html: expect.stringContaining("Un titre") })]]);
    expect((await reports.list(ALICE))[0]!.mail).toEqual({ sentAt: "2027-01-01T06:00:00.000Z", error: null });
  });

  it("tries a refused e-mail again, later each time, then gives up; a failed notification stops nothing", async () => {
    const { reports, hours } = await world();
    const send = vi.fn(() => Promise.reject(new Error("535 bad login")));
    const deps = { reports, mailer: { ...NO_MAILER, send }, mayMail: () => true, notify: () => Promise.reject(new Error("down")), log: () => {} };
    await buildAndDeliver(deps);
    await buildAndDeliver(deps);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await reports.list(ALICE))[0]!.mail).toEqual({ sentAt: null, error: "535 bad login" });
    hours(1);
    await buildAndDeliver(deps);
    expect(send).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 20; i++) {
      hours(24);
      await buildAndDeliver(deps);
    }
    expect(send).toHaveBeenCalledTimes(MAIL_TRIES);
  });

  it("sends nothing that was not asked, nor another account's", async () => {
    const send = vi.fn(async () => {});
    const base = { mailer: { ...NO_MAILER, send }, notify: null, log: () => {} };
    await buildAndDeliver({ ...base, reports: (await world(false)).reports, mayMail: () => true });
    await buildAndDeliver({ ...base, reports: (await world()).reports, mayMail: () => false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the notifications", () => {
  it("make their keys once, beside the store, the private one apart", () => {
    const dir = mkdtempSync(join(tmpdir(), "radar-push-"));
    dirs.push(dir);
    const first = pushSetup(dir);
    expect(first.publicKey).toBeTruthy();
    expect(first.send).toBeTypeOf("function");
    expect(pushSetup(dir).publicKey).toBe(first.publicKey);
    expect(existsSync(join(dir, "push-private-key"))).toBe(true);
    expect(readFileSync(join(dir, "push.json"), "utf8")).not.toContain(readFileSync(join(dir, "push-private-key"), "utf8"));
    expect(pushSetup(join(dir, "absent"))).toMatchObject({ publicKey: null, send: null });
  });

  it("subscribe a device for the caller, and serve the kit's page module", async () => {
    const db = sqliteDb(memoryDb());
    const app = buildServer({ db, auth: { mode: "local", userId: ALICE }, port: 8790, push: { publicKey: "key", send: async () => 201 } });
    const headers = { host: "127.0.0.1:8790", "content-type": "application/json" };
    const keys = { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") };
    const body = JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/invented", keys });
    expect((await app.request("/api/push/subscribe", { method: "POST", headers, body })).status).toBe(201);
    expect(await (await app.request("/api/push", { headers })).json()).toMatchObject({ publicKey: "key", sending: true });
    expect(await db.all("SELECT user FROM push_subscriptions")).toEqual([{ user: ALICE }]);
    await new Store(db).deleteUser(ALICE);
    expect(await db.all("SELECT user FROM push_subscriptions")).toEqual([]);
    expect((await app.request("/kit/push.js", { headers })).status).toBe(200);
  });
});

describe("a report's text and state", () => {
  const e = (title: string): ReportEntry => ({ itemId: title, title, url: `https://x.example/${title}`, audioUrl: null, detail: "Journal", summary: "", date: "2026-12-10T00:00:00.000Z", score: 5 });
  const r: Report = {
    id: "r", followId: "f", every: "monthly", final: true, start: "2026-11-30T23:00:00.000Z", end: "2026-12-31T23:00:00.000Z", createdAt: "2027-01-01T06:00:00.000Z", mail: null,
    content: { name: "Teams", found: 6, favourite: e("a"), podcasts: [], articles: [e("b"), e("c"), e("d"), e("e")], rising: [{ word: "confiance", count: 3, before: 1 }], silent: [] },
  };

  it("is short: the favourite, three of each kind, the topics", () => {
    expect(reportText(r)).toBe(
      "Teams : décembre 2026\n\nCoup de cœur : a (Journal)\nhttps://x.example/a\n\nÀ lire\n- b (Journal)\nhttps://x.example/b\n- c (Journal)\nhttps://x.example/c\n- d (Journal)\nhttps://x.example/d\n\nThèmes qui montent : confiance",
    );
    expect(reportText({ ...r, content: { ...r.content, favourite: null } })).toMatch(/Rien de nouveau/);
  });

  it("says where its e-mail stands", () => {
    expect(reportLine({ ...r, mail: { sentAt: "x", error: null } }).text).toMatch(/envoyé par e-mail$/);
    expect(reportLine({ ...r, mail: { sentAt: null, error: "535" } }).text).toMatch(/e-mail refusé : 535$/);
    expect(mailView(null).can).toBe(false);
    expect(mailView({ to: "me@work.example", missing: [], allowed: true })).toEqual({ text: "Les rapports qui le demandent partent vers me@work.example, et vers aucune autre adresse.", can: true });
    expect(mailView({ to: null, missing: ["RADAR_SMTP_HOST"], allowed: true }).text).toMatch(/RADAR_SMTP_HOST/);
  });
});
