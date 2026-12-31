// @hub/web-kit/files/immich: Immich as a place for the app's images (ADR-2026-12-25-kit-files,
// ADR-2026-12-25-photos-on-immich). The app's server speaks to it, on the contract of Immich 4.0.1 (the version photos/
// pins); its key never reaches the page. One address and one key for the apps of this PC, kept with the other secrets.
// A photo Immich had already is used and never erased; one the app gave goes to Immich's own trash.
import { near } from "../ai/choice.ts";
import { fileSecrets, type Secrets } from "../secrets/node.ts";
import type { FilePlace } from "./index.ts";

/** What the key must allow, and nothing more. */
export const IMMICH_NEEDS = ["asset.upload", "asset.download", "asset.delete"] as const;
const SECRET = "hub-immich";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImmichOptions {
  secrets?: Secrets;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export function immichPlace({ secrets = fileSecrets(), fetch = globalThis.fetch, timeoutMs = 20_000 }: ImmichOptions = {}) {
  const read = (): { url: string; key: string } | null => {
    try {
      const v = JSON.parse(secrets.read(SECRET)) as { url?: unknown; key?: unknown } | null;
      return v && typeof v.url === "string" && typeof v.key === "string" ? { url: v.url, key: v.key } : null;
    } catch {
      return null;
    }
  };
  /** One call. A redirect is refused: it would carry the key elsewhere. */
  async function call(to: { url: string; key: string }, path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(`${to.url}/api${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json", "x-api-key": to.key, ...(init.headers as Record<string, string> | undefined) } });
    } catch {
      throw new Error("Immich ne répond pas");
    }
  }
  const refused = (res: Response) => new Error(res.status === 401 || res.status === 403 ? "Immich refuse la clé" : res.status === 507 || res.status === 413 ? "Immich n'a plus de place pour ce fichier" : `Immich a répondu ${res.status}`);
  const there = () => {
    const to = read();
    if (!to) throw new Error("Immich n'est pas encore relié");
    return to;
  };
  /** Why these cannot be used, or null. */
  async function trouble(to: { url: string; key: string }): Promise<string | null> {
    const res = await call(to, "/api-keys/me");
    if (!res.ok) return refused(res).message;
    const may = ((await res.json().catch(() => null)) as { permissions?: unknown } | null)?.permissions;
    if (!Array.isArray(may)) return "ce n'est pas Immich qui répond à cette adresse";
    const missing = may.includes("all") ? [] : IMMICH_NEEDS.filter((n) => !may.includes(n));
    return missing.length ? `la clé n'a pas ces droits : ${missing.join(", ")}` : null;
  }
  // Asked at each opening of the setting and each file: a word kept a moment.
  let last: { at: number; for: string; why: string | null } | null = null;

  const place: FilePlace = {
    label: "Immich",
    takes: (type) => type.startsWith("image/") && type !== "image/svg+xml",
    async notReady() {
      const to = read();
      if (!to) return "Immich n'est pas encore relié";
      const name = `${to.url} ${to.key}`;
      if (last && last.for === name && Date.now() - last.at < 15_000) return last.why;
      const why = await trouble(to).catch((e: Error) => e.message);
      last = { at: Date.now(), for: name, why };
      return why;
    },
    async put(bytes, file) {
      const form = new FormData();
      form.set("fileCreatedAt", file.createdAt);
      form.set("fileModifiedAt", file.createdAt);
      form.set("filename", file.name);
      form.set("assetData", new Blob([bytes], { type: file.type }), file.name);
      const res = await call(there(), "/assets", { method: "POST", body: form });
      if (!res.ok) throw refused(res);
      const kept = (await res.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
      if (typeof kept?.id !== "string" || !ID.test(kept.id)) throw new Error("Immich n'a pas dit où il range ce fichier");
      return { ref: kept.id, own: kept.status === "created" };
    },
    async get(ref) {
      if (!ID.test(ref)) return null;
      const res = await call(there(), `/assets/${ref}/original`, { headers: { accept: "application/octet-stream" } });
      // (an asset that is gone is a 400 there: it cannot tell it from one this key may not see)
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw refused(res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async remove(ref) {
      if (!ID.test(ref)) return;
      const res = await call(there(), "/assets", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [ref] }) });
      if (!res.ok && res.status !== 404 && res.status !== 400) throw refused(res);
    },
  };
  return {
    place,
    /** The address it is linked to, never the key. */
    address: () => read()?.url ?? null,
    /** Links it, once the key was tried; why not, or null. A key left empty keeps the one already there, for the same address only. */
    async link(url: string, key: string): Promise<string | null> {
      let at: URL;
      try {
        at = new URL(url.trim());
      } catch {
        return "Cette adresse est à vérifier.";
      }
      if (at.username || at.password || at.search || at.hash) return "Cette adresse est à vérifier.";
      if (at.protocol !== "https:" && !(at.protocol === "http:" && near(at.hostname))) return "L'adresse commence par https://, sauf sur cet ordinateur ou le réseau de la maison.";
      const clean = (at.origin + at.pathname).replace(/\/+$/, "").replace(/\/api$/, "");
      const was = read();
      const use = key.trim() || (was?.url === clean ? was.key : "");
      if (!/^[\w.~+/=-]{8,200}$/.test(use)) return "Collez la clé d'accès créée dans Immich.";
      const why = await trouble({ url: clean, key: use }).catch((e: Error) => e.message);
      if (why) return `${why[0]!.toUpperCase()}${why.slice(1)}.`;
      secrets.keep(SECRET, JSON.stringify({ url: clean, key: use }));
      last = null;
      return null;
    },
    unlink: () => secrets.forget(SECRET),
  };
}
