// The https certificate of this computer's name on its owner's private network, when that network's own server gives none
// (Headscale up to 0.29; ADR-2026-12-26-kit-phone-by-tailscale): two files put there by whatever obtained them,
// tls.crt and tls.key, one pair for every app of the computer. Read here, never made. Node's own modules only.
import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createSecureContext } from "node:tls";
import type { Env } from "../secrets/node.ts";

/** Where the pair is: the folder in `BRAIN_TLS_DIR`, else `<BRAIN_HOME>/private-network` (`~/.brain` by default). */
export const certificateFolder = (env: Env = process.env, home: string = homedir()): string =>
  env.BRAIN_TLS_DIR || join(env.BRAIN_HOME || join(home, ".brain"), "private-network");

export interface Certificate {
  cert: string;
  key: string;
  x509: X509Certificate;
  /** The whole names it is for: a wildcard names no computer. */
  names: string[];
  until: Date;
  /** Changes when either file does. */
  stamp: string;
}

const filesOf = (folder: string) => [join(folder, "tls.crt"), join(folder, "tls.key")] as const;

/** What tells one state of the two files from another; null when one is missing. */
export function certificateStamp(folder: string): string | null {
  const files = filesOf(folder);
  if (!files.every((f) => existsSync(f))) return null;
  return files.map((f) => { const s = statSync(f); return `${s.mtimeMs}-${s.size}`; }).join(" ");
}

/** The pair in `folder`; null when there is none. Throws, naming the folder, when the two do not go together. */
export function readCertificate(folder: string): Certificate | null {
  const stamp = certificateStamp(folder);
  if (!stamp) return null;
  try {
    const [cert, key] = filesOf(folder).map((f) => readFileSync(f, "utf8")) as [string, string];
    const x509 = new X509Certificate(cert);
    if (!x509.checkPrivateKey(createPrivateKey(key))) throw new Error("tls.key is another certificate's");
    // The whole file, not its first certificate alone: a chain cut short is refused here, never by a running server.
    createSecureContext({ cert, key });
    const names = [...(x509.subjectAltName ?? "").matchAll(/DNS:([^,\s"]+)/g)].map((m) => m[1]!.toLowerCase());
    return { cert, key, x509, names: names.filter((n) => !n.includes("*")), until: new Date(x509.validTo), stamp };
  } catch (e) {
    throw new Error(`the certificate in ${folder} cannot be used: ${(e as Error).message}`);
  }
}

/** Whether other accounts of this computer can read the key; Windows keeps its rights elsewhere, and is not read. */
export function keyOpenToOthers(folder: string, platform: string = process.platform): boolean {
  const key = filesOf(folder)[1];
  return platform !== "win32" && existsSync(key) && (statSync(key).mode & 0o077) !== 0;
}

/** The loopback port of an app's https door (../server/door.ts), from the app's own: 8830 gives 18830. */
export const doorPort = (port: number): number => (port + 10_000 > 65_535 ? port - 10_000 : port + 10_000);
