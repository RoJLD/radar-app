// What the hub's notification centre keeps for the digest (ADR-2026-12-25-notification-centre): the file its
// regular run writes on this PC, { v: 1, at, items: [{ title, body, app, at }] }. Read only; a file that is missing, old
// or not understood is an empty list, and Radar's digest is as before.
//
//   RADAR_HUB_DIGEST   the file, or « off »; by default notices/digest.json in the hub's cache folder: the one the hub
//                      names when it starts Radar (HUB_CACHE), else, on Windows, its usual one (./hub-folder.ts)
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { HubNotice } from "../core/hub-digest.ts";
import { readHubDigest } from "../core/hub-digest.ts";
import { HUB_FOLDER } from "./hub-folder.ts";

const MAX_BYTES = 256 * 1024;

export function hubDigestPath(env: Record<string, string | undefined>): string | null {
  const set = env.RADAR_HUB_DIGEST?.trim();
  if (set) return set === "off" ? null : set;
  // Only the hub gives HUB_CACHE: Radar started with Windows, by its icon or after an update has the usual folder alone.
  const cache = env.HUB_CACHE && isAbsolute(env.HUB_CACHE) ? env.HUB_CACHE : env.LOCALAPPDATA ? join(env.LOCALAPPDATA, HUB_FOLDER) : null;
  return cache ? join(cache, "notices", "digest.json") : null;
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
