// The https side of the private address: the certificate made here, and what each protocol gets. An invented name.
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo, Server as NetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkName, makeCertificate, writeCertificate } from "../src/node/certificate.ts";
import { HTTPS_FILES, readPlace, startPrivateDoor } from "../src/node/private-door.ts";
import { privatePortFrom } from "../src/node/server.ts";

const NAME = "pc.example.net";
const dir = join(mkdtempSync(join(tmpdir(), "radar-https-")), "https");
let radar: Server;
let door: NetServer;
let seen: Record<string, unknown> = {};
const portOf = (s: { address(): unknown }) => (s.address() as AddressInfo).port;

type Answer = { status: number; type: string; body: string; headers: IncomingHttpHeaders };
const ask = (secure: boolean, { path = "/", servername = NAME, headers = {}, body }: { path?: string; servername?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<Answer>((done, fail) => {
    const options = { host: "127.0.0.1", port: portOf(door), path, method: body ? "POST" : "GET", headers: { host: `${NAME}:8790`, ...headers } };
    const take = (res: import("node:http").IncomingMessage) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode!, type: String(res.headers["content-type"]), body: text, headers: res.headers }));
    };
    const req = secure ? httpsRequest({ ...options, servername, ca: readFileSync(join(dir, HTTPS_FILES.root)) }, take) : httpRequest(options, take);
    req.on("error", fail).end(body);
  });

beforeAll(async () => {
  await writeCertificate(dir, NAME, 8790);
  radar = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      seen = { url: req.url, headers: req.headers, body };
      res.writeHead(201, { "content-type": "application/json", "set-cookie": ["a=1", "b=2"], "strict-transport-security": "max-age=1" }).end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => radar.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => (door = startPrivateDoor({ dir, place: readPlace(dir)!, port: portOf(radar), listen: 0 }, r)));
});
afterAll(() => {
  door.close();
  radar.close();
});

describe("the certificate of the private address", () => {
  it("is good for its name alone, signed by a root whose key is kept nowhere", async () => {
    const { root, chain, key } = await makeCertificate(NAME);
    const [ca, cert] = [new X509Certificate(root), new X509Certificate(chain)];
    expect([ca.ca, cert.ca, cert.verify(ca.publicKey), cert.checkHost(NAME), cert.checkHost("example.com")]).toEqual([true, false, true, NAME, undefined]);
    expect((Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / 86_400_000).toBeLessThanOrEqual(825);
    expect(key).toContain("BEGIN PRIVATE KEY");
    expect(readdirSync(dir).sort()).toEqual(["place.json", "root.crt", "server.crt", "server.key"]);
    if (process.platform !== "win32") expect(statSync(join(dir, HTTPS_FILES.key)).mode & 0o777).toBe(0o600);
  });

  it("takes a name of a private network, nothing else", () => {
    expect(checkName(" PC.Example.net. ")).toBe(NAME);
    for (const bad of ["pc", "10.0.0.1", "*.example.net", "pc.example.net/x", "a b.net", ""]) expect(() => checkName(bad), bad).toThrow(/not a name/);
  });
});

describe("the private door", () => {
  it("carries https to Radar, marked as carried whatever the device says", async () => {
    const r = await ask(true, { path: "/api/x?y=1", body: '{"a":1}', headers: { "x-forwarded-for": "127.0.0.1", "tailscale-user-login": "me" } });
    expect([r.status, r.body]).toEqual([201, '{"ok":true}']);
    expect(seen).toMatchObject({ url: "/api/x?y=1", body: '{"a":1}', headers: { host: `${NAME}:8790`, "x-forwarded-proto": "https" } });
    expect(r.headers["set-cookie"]).toEqual(["a=1", "b=2"]);
    expect(r.headers["strict-transport-security"]).toBeUndefined(); // the computer's other ports may speak http
    const headers = seen.headers as Record<string, string>;
    expect(headers["x-forwarded-for"]).not.toBe("127.0.0.1");
    expect(headers["tailscale-user-login"]).toBeUndefined();
  });

  it("is refused under another name", async () => {
    await expect(ask(true, { servername: "other.example.net" })).rejects.toThrow(/altnames|does not match/i);
  });

  it("gives plain http the page and the root to install, never Radar", async () => {
    seen = {};
    const page = await ask(false, { path: "/api/items" });
    expect([page.status, page.type]).toEqual([200, "text/html; charset=utf-8"]);
    expect(page.body).toContain("/radar.crt");
    const root = await ask(false, { path: "/radar.crt" });
    expect(root.type).toBe("application/x-x509-ca-cert");
    expect(new X509Certificate(root.body).ca).toBe(true);
    expect((await ask(false, { body: "x" })).status).toBe(405);
    expect(seen).toEqual({});
  });

  it("listens on its own port", () => {
    expect(privatePortFrom({}, 8790)).toBe(8793);
    expect(() => privatePortFrom({ RADAR_HTTPS_PORT: "8790" }, 8790)).toThrow(/RADAR_HTTPS_PORT/);
    expect(readPlace(join(dir, "none"))).toBeNull();
  });
});
