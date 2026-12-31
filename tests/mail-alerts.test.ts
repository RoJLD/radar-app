// The alerts of leboncoin and Dealabs: invented e-mails, a fake IMAP server on 127.0.0.1, invented products.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { describe, expect, it } from "vitest";
import { createRadar } from "../src/api/radar.ts";
import type { AlertMail, Inbox } from "../src/core/inbox.ts";
import { runIngest } from "../src/core/ingest.ts";
import { InputError } from "../src/core/model.ts";
import { readProducts, type Product } from "../src/core/products.ts";
import { planRecipe } from "../src/core/recipes.ts";
import { inboxFrom } from "../src/mail/inbox.ts";
import type { KitBus } from "../src/bus/hub.ts";
import { findsPublisher, findsTeller } from "../src/node/finds.ts";
import { sharedProducts } from "../src/node/products.ts";
import { adaptersFor } from "../src/sources/index.ts";
import { DEALABS, IDEALO, LEBONCOIN, listingsOf, mailAlerts, siteLink } from "../src/sources/mail-alerts.ts";
import { SourceStore } from "../src/store/sources.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, memoryDb } from "./helpers.ts";
// @ts-expect-error the page's modules are plain JavaScript
import { productsView, recipeBody } from "../web/recipes.js";

const AD = "https://www.leboncoin.fr/ad/audio/";
const card = (title: string, price: string, n: number, base = AD) => `<table><tr><td><a href="${base}${n}?utm_source=mail"><img src="x"></a></td></tr><tr><td><a href="${base}${n}?utm_source=mail">${title}</a></td></tr><tr><td>${price}</td></tr><tr><td>Lyon 69003</td></tr></table>`;
const page = (...cards: string[]) => `<html><head><title>Alerte 5 €</title><style>a{}</style></head><body><a href="https://www.leboncoin.fr">leboncoin</a>${cards.join("")}<a href="https://www.leboncoin.fr/recherches">Modifier ma recherche</a></body></html>`;
const mail = (subject: string, html: string): AlertMail => ({ from: "alerte@leboncoin.fr", subject, at: "2026-12-29T09:00:00.000Z", html });  // public-check:allow (the site's own sender)
const inboxOf = (...mails: AlertMail[]): Inbox => ({ from: async () => mails });
const told = async (site: typeof LEBONCOIN, inbox: Inbox, ref: string, settings: Record<string, unknown> = {}) => {
  const a = mailAlerts(site, inbox);
  const n = a.normalise(ref, settings);
  return (await a.fetch({ ...n, cursor: null, fetch, now: new Date() })).entries;
};

describe("an alert's e-mail", () => {
  it("gives its listings, each with its own price and link", () => {
    expect(listingsOf(page(card("Casque Lunor Silence 3", "120 €", 2900000001), card("Casque Lunor (housse)", "1 250,50&nbsp;€ <s>1 400 €</s>", 2900000002), card("Vélo", "Prix sur demande", 3)))).toEqual([
      { title: "Casque Lunor Silence 3", price: 120, url: `${AD}2900000001?utm_source=mail` },
      { title: "Casque Lunor (housse)", price: 1250.5, url: `${AD}2900000002?utm_source=mail` },
    ]);
    expect(listingsOf('<a href="https://www.dealabs.com/d/1">Casque Lunor à 49,90 €</a>')).toMatchObject([{ title: "Casque Lunor à", price: 49.9 }]);
  });

  it("opens the site's own links only", () => {
    expect(siteLink(`${AD}1?utm_source=mail&x=1`, "leboncoin.fr")).toBe(`${AD}1?x=1`);
    for (const bad of ["http://www.leboncoin.fr/ad/1", "https://leboncoin.fr.evil.example/1", "https://notleboncoin.fr/1", "javascript:alert(1)", "https://a:b@www.leboncoin.fr/"]) expect(siteLink(bad, "leboncoin.fr")).toBeNull();  // gitleaks:allow public-check:allow (an invented address, refused)
  });
});

describe("a product followed by its alerts", () => {
  const inbox = inboxOf(mail("De nouvelles annonces", page(card("Casque LUNOR Silence 3", "120 €", 2900000001), card("Lunor silence casque", "30 €", 2900000002), card("Casque Lunor Silence neuf", "190 €", 2900000003), card("Housse casque Lunor Silence", "90 €", 2900000004), card("Vélo", "100 €", 2900000005))));

  it("keeps what is at the price, and marks a very low one « à vérifier »", async () => {
    const e = await told(LEBONCOIN, inbox, "casque lunor silence", { most: "150", without: "housse" });
    expect(e.map((x) => [x.kind, x.title, x.detail, x.url])).toEqual([
      ["alert", "Casque LUNOR Silence 3 : 120,00 €", "sous ton prix de 150,00 € · leboncoin, hors livraison", `${AD}2900000001`],
      ["announcement", "Lunor silence casque : 30,00 €", "à vérifier : prix très bas, souvent une arnaque ou un objet abîmé · leboncoin, hors livraison", `${AD}2900000002`],
    ]);
    expect((await told(LEBONCOIN, inbox, "casque lunor silence", { most: "150", least: "20", without: "housse" })).map((x) => x.kind)).toEqual(["alert", "alert"]);
  });

  it("trusts an alert that bears the product's name, and never links elsewhere", async () => {
    const e = await told(LEBONCOIN, inboxOf(mail("Casque Lunor : 1 nouvelle annonce", card("Écouteurs comme neufs", "80 €", 1, "https://evil.example/"))), "casque lunor", { most: "100" });
    expect(e).toMatchObject([{ title: "Écouteurs comme neufs : 80,00 €", url: null, detail: expect.stringContaining("ouvre l’e-mail") }]);
  });

  it("tells a price error reported on Dealabs at once, as a report", async () => {
    const m = mail("Alerte erreur de prix", card("Téléviseur Orvane 55", "39 €", 1, "https://www.dealabs.com/bons-plans/tv-"));
    expect(await told(DEALABS, inboxOf(m), "erreur de prix")).toMatchObject([{ kind: "alert", detail: "signalé sur Dealabs, à vérifier" }]);
  });

  it("reads idealo's price alerts the same way", async () => {
    const m = mail("Alerte de prix : Casque Lunor Silence 3", card("Lunor Silence 3 noir", "dès 129,00 €", 1, "https://www.idealo.fr/prix/") + card("Lunor Silence 3 noir", "20 €", 2, "https://www.idealo.fr/prix/"));
    expect((await told(IDEALO, inboxOf(m), "casque lunor", { most: "150" })).map((e) => [e.kind, e.detail, e.url])).toEqual([
      ["alert", "sous ton prix de 150,00 € · chez un marchand d’idealo", "https://www.idealo.fr/prix/1"],
      ["announcement", "à vérifier : prix très bas, peut-être une erreur, ou un marchand douteux · chez un marchand d’idealo", "https://www.idealo.fr/prix/2"],
    ]);
  });

  it("says when the e-mails are no longer understood, and refuses bad settings", async () => {
    const odd = mail("Alerte", "<p>Bonjour</p>");
    await expect(told(LEBONCOIN, inboxOf(odd, odd, odd), "casque")).rejects.toThrow(/aucune annonce reconnue/);
    expect(await told(LEBONCOIN, inboxOf(odd), "casque")).toEqual([]);
    const a = mailAlerts(LEBONCOIN, inbox);
    expect(() => a.normalise("  ", {})).toThrow(InputError);
    expect(() => a.normalise("casque", { most: "10", least: "20" })).toThrow(InputError);
  });
});

/** An IMAP server that holds one folder and keeps what it was asked. */
async function imap(mails: string[], accept = true) {
  const asked: string[] = [];
  const server = createServer((socket) => {
    const say = (l: string) => socket.write(`${l}\r\n`);
    socket.on("error", () => {});
    say("* OK ready");
    let rest = "";
    socket.on("data", (d) => {
      rest += d.toString();
      for (let i; (i = rest.indexOf("\r\n")) >= 0; ) {
        const line = rest.slice(0, i);
        rest = rest.slice(i + 2);
        const [tag, ...words] = line.split(" ");
        const cmd = words.join(" ");
        asked.push(cmd);
        if (/^CAPABILITY/i.test(cmd)) say("* CAPABILITY IMAP4rev1");
        if (/^LOGIN/i.test(cmd) && !accept) { say(`${tag} NO [AUTHENTICATIONFAILED] no`); continue; }
        if (/^LIST/i.test(cmd)) say('* LIST () "/" INBOX');
        if (/^(EXAMINE|SELECT)/i.test(cmd)) { say(`* ${mails.length} EXISTS`); say("* OK [UIDVALIDITY 1] ok"); say("* OK [UIDNEXT 9] ok"); }
        if (/^UID SEARCH/i.test(cmd)) say(`* SEARCH ${mails.map((_, n) => n + 1).join(" ")}`);
        if (/^UID FETCH/i.test(cmd)) mails.forEach((m, n) => socket.write(`* ${n + 1} FETCH (UID ${n + 1} INTERNALDATE "29-Dec-2026 09:00:00 +0000" BODY[]<0> {${Buffer.byteLength(m)}}\r\n${m})\r\n`));
        say(`${tag} OK done`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const env = { RADAR_INBOX_HOST: "127.0.0.1", RADAR_INBOX_PORT: String((server.address() as AddressInfo).port), RADAR_INBOX_USER: "alertes@example.org", RADAR_INBOX_PASSWORD: "p4ss" };
  return { asked, env, close: () => server.close() };
}

describe("the alerts' mailbox", () => {
  it("is asked for one sender's last e-mails, read-only, once for several follows", async () => {
    const raw = `From: leboncoin <alerte@leboncoin.fr>\r\nSubject: =?utf-8?Q?V=C3=A9lo?=\r\nDate: Tue, 29 Dec 2026 08:00:00 +0000\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${card("Vélo", "100 €", 1)}`;  // public-check:allow (the site's own sender)
    const s = await imap([raw]);
    try {
      const inbox = inboxFrom(s.env);
      expect(inbox.missing).toEqual([]);
      const [a, b] = await Promise.all([inbox.from("leboncoin"), inbox.from("leboncoin")]);
      expect(a).toBe(b);
      expect(a).toMatchObject([{ from: "alerte@leboncoin.fr", subject: "Vélo", at: "2026-12-29T08:00:00.000Z" }]);  // public-check:allow (the site's own sender)
      expect(listingsOf(a[0]!.html)).toMatchObject([{ title: "Vélo", price: 100 }]);
      const of = (re: RegExp) => s.asked.filter((c) => re.test(c));
      expect(of(/^UID SEARCH/i)).toEqual([expect.stringMatching(/FROM "?leboncoin"?/i)]);
      expect(of(/SINCE/i)).toHaveLength(1);
      expect(of(/^UID FETCH/i)).toEqual([expect.stringContaining("BODY.PEEK[]<0.")]);
      expect(of(/^(SELECT|STORE|UID STORE|EXPUNGE|UID MOVE|APPEND)/i)).toEqual([]);
    } finally {
      s.close();
    }
  });

  it("says what is wrong, never the address nor the password", async () => {
    await expect(inboxFrom({}).from("leboncoin")).rejects.toThrow(/pas branchée/);
    const s = await imap([], false);
    try {
      const e = await inboxFrom(s.env).from("leboncoin").catch((x: Error) => x.message);
      expect(e).toMatch(/refuse le mot de passe/);
    } finally {
      s.close();
    }
  });
});

const lunor: Product = { id: "7", name: "casque Lunor Silence 3", without: ["housse"], least: 40, most: 150, currency: "EUR", new_only: true };

describe("the products shared with Erreurs de prix", () => {
  it("are read by the rules, a bad one skipped", () => {
    const file = (products: unknown[], kind = "hub.followed-products/v1") => readProducts({ kind, at: "x", products });
    expect(file([{ ...lunor, later: 1 }, { name: "x" }, { name: "y", most: "5" }, { name: "z", most: 5, least: 9 }, null, { name: " a  b ", most: 5 }])).toEqual([lunor, { id: "a b", name: "a b", without: [], least: 0, most: 5, currency: "EUR", new_only: false }]);
    expect(file([lunor], "hub.followed-products/v2")).toBeNull();
    expect(readProducts([])).toBeNull();
    expect(file(Array.from({ length: 300 }, () => lunor))).toHaveLength(200);
  });

  it("go from the recipe to Radar's file, to the feed and to a notification", async () => {
    const root = mkdtempSync(join(tmpdir(), "radar-shared-"));
    const theirs = join(root, "erreurs-de-prix", "shared");
    mkdirSync(theirs, { recursive: true });
    const put = (products: unknown) => writeFileSync(join(theirs, "followed-products.json"), JSON.stringify({ kind: "hub.followed-products/v1", at: "x", products }));
    put([lunor, { name: "VELO  cargo", most: 900 }]);
    const db = sqliteDb(memoryDb());
    let now = new Date(2026, 11, 29, 10);
    const store = new Store(db, () => now);
    await store.ensureUser(ALICE, "Alice");
    const sources = new SourceStore(db, () => now);
    const lines: string[] = [];
    const shared = sharedProducts({ env: { HUB_DATA: root }, own: () => sources.products(ALICE), log: (l) => lines.push(l), now: () => now });
    const inbox = inboxOf(mail("Annonces", page(card("Vélo cargo", "700 €", 2900000001), card("Casque Lunor Silence 3", "100 €", 2900000002))));
    const adapters = adaptersFor({}, inbox, shared.others);
    const app = createRadar({ db, auth: { mode: "local", userId: ALICE }, sources, adapters, products: shared.others });
    const post = (body: unknown) => app.request("/api/recipes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const sent: string[] = [];
    const tell = findsTeller({ db, notify: async (_u, m) => (sent.push(`${m.title} | ${m.body}`), { sent: 1, gone: 0, failed: 0 }) as never, log: () => {}, now: () => now });

    const bus = { enabled: true, connected: false, published: [] as unknown[] };
    const kit = { ...bus, get connected() { return bus.connected; }, publish: async (e: string, d: unknown) => (bus.published.push([e, d]), true) } as unknown as KitBus;
    const publish = findsPublisher({ db, bus: kit, account: { userId: ALICE }, log: () => {}, now: () => now });

    expect((await post(recipeBody("annonces", { name: "Vélo cargo" }))).status).toBe(400);
    expect((await (await post(recipeBody("annonces", { name: "Vélo cargo", target: "800", without: "enfant" }))).json()).added).toBe(3);
    await shared.publish();
    const mine = JSON.parse(readFileSync(join(root, "radar", "shared", "followed-products.json"), "utf8"));
    expect(mine).toMatchObject({ kind: "hub.followed-products/v1", products: [{ name: "Vélo cargo", without: ["enfant"], least: 0, most: 800, currency: "EUR" }] });
    expect(mine.products).toHaveLength(1);
    // the same product on both sides: one's own wins
    expect(await (await app.request("/api/products")).json()).toEqual([{ name: "casque Lunor Silence 3", most: 150 }]);

    expect((await (await post({ recipe: "produits" })).json()).added).toBe(3);
    now = new Date(2026, 11, 29, 10, 1);
    expect((await runIngest({ sink: sources.sink(), adapters })).failed).toEqual([]);
    const items = await store.listItems(ALICE);
    expect(items.filter((i) => i.source === "leboncoin").map((i) => [i.title, i.priority, i.seen]).sort()).toEqual([["Casque Lunor Silence 3 : 100,00 €", "now", false], ["Vélo cargo : 700,00 €", "now", false]]);
    now = new Date(2026, 11, 29, 23);
    await tell();
    expect(sent).toEqual([]); // not at night
    // the hub hears of it at once, or when its broker is back; never what was found
    await publish();
    expect(bus.published).toEqual([]);
    bus.connected = true;
    await publish();
    await publish();
    const event = (product: string) => ["trouvaille", { id: expect.any(String), product, count: expect.any(Number), level: "check" }];
    expect(bus.published).toHaveLength(2);
    expect(bus.published).toEqual(expect.arrayContaining([event("Vélo cargo"), event("Mes produits d’Erreurs de prix")]));
    expect(JSON.stringify(bus.published)).not.toMatch(/€|https/);
    now = new Date(2026, 11, 30, 8, 5);
    await tell();
    await tell();
    expect(sent).toEqual([expect.stringMatching(/^\d trouvailles pour toi \| /)]);
    // read again soon, unlike the other sources
    expect((await sources.due(10)).length).toBe(6);

    put("oops");
    expect(await shared.others()).toEqual([]);
    expect(await shared.others()).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/another version/)]);
  });

  it("need no common folder", async () => {
    const alone = sharedProducts({ env: {}, own: async () => [lunor], log: () => {} });
    await alone.publish();
    expect(await alone.others()).toEqual([]);
    expect(adaptersFor({})).not.toHaveProperty("leboncoin");
    expect(planRecipe(recipeBody("erreurs", {}))).toMatchObject([{ sources: [{ source: "dealabs", ref: "erreur de prix" }] }]);
    expect(productsView([])).toBe("");
    expect(productsView([{ name: "<b>", most: 1500 }])).toContain("&lt;b&gt;");
  });
});
