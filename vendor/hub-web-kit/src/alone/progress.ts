// An update asked from the app's page (../update/node.ts, hub-apps ADR-2026-12-26-kit-update-notice) runs as a process of
// its own, because it stops the server that shows the page. data/update-asked.json is what the two say to each other: the
// server writes the request, the update its end, and the server started after it reads how it went. Private to this
// folder and to the kit: no other program reads it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "./config.ts";

/** done: the new version runs. back: it failed, the former one is back. refused: nothing was changed. stuck: neither runs. */
export type UpdateEnd = "done" | "back" | "refused" | "stuck";

export interface Asked {
  id: string;
  /** The commit the person said yes to. */
  to: string;
  /** When it was asked, in milliseconds. */
  at: number;
  /** The update's process, once it has begun. */
  pid: number | null;
  state: "running" | UpdateEnd;
  /** What went wrong, for the page's words. */
  code?: UpdateFault;
  /** The same, in the words of the program that failed. */
  detail?: string;
}

export type UpdateFault = "changed" | "refused" | "build" | "start" | "cut" | "other";

/** The published version is not the one the person said yes to. */
export class VersionMoved extends Refused {}

/** An update that has not begun by then never will. */
const BEGIN_MS = 60_000;
/** Longer than an update can take: past it, the process's number is another program's. */
const LONGEST_MS = 2 * 60 * 60_000;

const fileOf = (root: string) => join(root, "data", "update-asked.json");

function read(root: string): Asked | null {
  if (!existsSync(fileOf(root))) return null;
  try {
    const a = JSON.parse(readFileSync(fileOf(root), "utf8")) as Asked;
    return typeof a.id === "string" && typeof a.state === "string" ? a : null;
  } catch {
    return null;
  }
}

/** Written whole, beside then in place: the other process never reads half of it. */
export function writeAsked(root: string, asked: Asked): void {
  mkdirSync(join(root, "data"), { recursive: true });
  const part = `${fileOf(root)}.${process.pid}`;
  writeFileSync(part, JSON.stringify(asked) + "\n", "utf8");
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(part, fileOf(root));
    } catch (e) {
      // Windows refuses while the other process has the file open, for its reading's time.
      if (tries === 20) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The last update asked, and where it is; one whose process is gone without an end was cut. */
export function readAsked(root: string, now: number = Date.now()): Asked | null {
  const a = read(root);
  if (a?.state !== "running") return a;
  const age = now - a.at;
  if (a.pid === null ? age < BEGIN_MS : age < LONGEST_MS && alive(a.pid)) return a;
  // Its end may have been written since the first reading.
  const again = read(root);
  if (again?.state !== "running") return again;
  return { ...again, state: again.pid === null ? "refused" : "back", code: "cut" };
}

/** The update has begun, in this process. */
export function beginAsked(root: string): void {
  const a = read(root);
  if (a?.state === "running") writeAsked(root, { ...a, pid: process.pid });
}

/** The end of the update asked; nothing when none is running. */
export function endAsked(root: string, state: UpdateEnd, code?: UpdateFault, detail?: string): void {
  const a = read(root);
  if (a?.state === "running") writeAsked(root, { ...a, state, ...(code ? { code } : {}), ...(detail ? { detail: detail.slice(0, 1000) } : {}) });
}

/** What stopped an update, as the page can say it. */
export function faultOf(e: unknown): UpdateFault {
  const text = (e as Error).message;
  if (e instanceof VersionMoved) return "changed";
  if (e instanceof Refused) return "refused";
  if (text.includes("the server did not start")) return "start";
  return /\bpnpm\b/.test(text) ? "build" : "other";
}
