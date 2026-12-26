// What the hub's notification centre keeps for the digest (hub-apps ADR-2026-12-25-notification-centre): the file its
// regular run writes on this PC, { v: 1, at, items: [{ title, body, app, at }] }. Read only; a file that is missing, old
// or not understood is an empty list, and Radar's digest is as before.
//
//   RADAR_HUB_DIGEST   the file, or « off »; by default %LOCALAPPDATA%\hub-apps\notices\digest.json on Windows
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { HubNotice } from "../core/hub-digest.ts";
import { readHubDigest } from "../core/hub-digest.ts";

const MAX_BYTES = 256 * 1024;

export function hubDigestPath(env: Record<string, string | undefined>): string | null {
  const set = env.RADAR_HUB_DIGEST?.trim();
  if (set) return set === "off" ? null : set;
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "hub-apps", "notices", "digest.json") : null;
}

export function hubDigestFrom(path: string | null, now: () => Date = () => new Date()): () => HubNotice[] {
  return () => {
    try {
      if (!path || !existsSync(path) || statSync(path).size > MAX_BYTES) return [];
      return readHubDigest(JSON.parse(readFileSync(path, "utf8")), now());
    } catch {
      return []; // being written, or not JSON
    }
  };
}
