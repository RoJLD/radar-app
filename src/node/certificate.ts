// A certificate made on this computer for its own private address, where no public authority reaches. The phone trusts a
// root good for that one name; the root's key exists only while it signs the certificate below, then is gone: nobody,
// with this computer in hand either, can make another in its name.
//
//   tsx src/node/certificate.ts pc.example.net 8790      (tools/phone.ps1 runs it)
import "reflect-metadata"; // @peculiar/x509 asks for it first
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createPrivateKey, webcrypto } from "node:crypto";
import * as x509 from "@peculiar/x509";
import { HTTPS_FILES, type Place } from "./private-door.ts";

/** What iPhones accept of a root the owner installed: 825 days. */
export const CERTIFICATE_DAYS = 820;
const DAY_MS = 86_400_000;
const ALG = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

export function checkName(raw: string): string {
  const name = raw.trim().toLowerCase().replace(/\.$/, "");
  if (name.length > 100 || !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/.test(name)) throw new Error(`radar: not a name of a private network: ${raw}`);
  return name;
}

/** NameConstraints, permitted: this name (and what is under it). RFC 5280 4.2.1.10, short lengths only. */
function onlyFor(name: string): x509.Extension {
  const wrap = (tag: number, body: Uint8Array) => Uint8Array.from([tag, body.length, ...body]);
  return new x509.Extension("2.5.29.30", true, wrap(0x30, wrap(0xa0, wrap(0x30, wrap(0x82, new TextEncoder().encode(name))))));
}

const serial = () => Buffer.from([1, ...webcrypto.getRandomValues(new Uint8Array(15))]).toString("hex");

export async function makeCertificate(rawName: string, now = new Date()): Promise<{ root: string; chain: string; key: string; expiresAt: string }> {
  const name = checkName(rawName);
  const crypto = webcrypto as unknown as Crypto;
  x509.cryptoProvider.set(crypto);
  const notBefore = new Date(now.getTime() - DAY_MS); // a phone whose clock is late
  const notAfter = new Date(now.getTime() + CERTIFICATE_DAYS * DAY_MS);
  const rootKeys = await crypto.subtle.generateKey(ALG, false, ["sign", "verify"]);
  const keys = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serial(),
    name: `CN=Radar sur ${name}`,
    notBefore,
    notAfter,
    signingAlgorithm: ALG,
    keys: rootKeys,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign, true),
      onlyFor(name),
      await x509.SubjectKeyIdentifierExtension.create(rootKeys.publicKey),
    ],
  });
  const server = await x509.X509CertificateGenerator.create({
    serialNumber: serial(),
    subject: `CN=${name}`,
    issuer: root.subject,
    notBefore,
    notAfter,
    signingAlgorithm: ALG,
    publicKey: keys.publicKey,
    signingKey: rootKeys.privateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([SERVER_AUTH]),
      new x509.SubjectAlternativeNameExtension([{ type: "dns", value: name }]),
      await x509.AuthorityKeyIdentifierExtension.create(rootKeys.publicKey),
    ],
  });
  const key = createPrivateKey({ key: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)), format: "der", type: "pkcs8" }).export({ format: "pem", type: "pkcs8" }).toString();
  return { root: root.toString("pem"), chain: server.toString("pem"), key, expiresAt: notAfter.toISOString() };
}

/** Makes a certificate and writes it in `dir`, over the one there. */
export async function writeCertificate(dir: string, rawName: string, port: number): Promise<Place> {
  const made = await makeCertificate(rawName);
  const place: Place = { name: checkName(rawName), port, expiresAt: made.expiresAt };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, HTTPS_FILES.key), made.key, { mode: 0o600 });
  chmodSync(join(dir, HTTPS_FILES.key), 0o600);
  writeFileSync(join(dir, HTTPS_FILES.chain), made.chain);
  writeFileSync(join(dir, HTTPS_FILES.root), made.root);
  writeFileSync(join(dir, HTTPS_FILES.place), JSON.stringify(place));
  return place;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [name, port] = process.argv.slice(2);
  if (!name || !/^\d{2,5}$/.test(port ?? "")) throw new Error("usage: certificate.ts <name> <port>");
  const place = await writeCertificate(resolve("data", "https"), name, Number(port));
  console.log(`radar: a certificate for https://${place.name}:${place.port}, until ${place.expiresAt.slice(0, 10)}`);
}
