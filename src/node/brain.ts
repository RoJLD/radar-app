// The user's brain on this machine, read only: RADAR_BRAIN names its folder, which holds projects.yaml, a registry
// { <id>: { title, root?, decisions? } }. A project's root is relative to the folder; its decisions, a Markdown log or
// a list of them, are relative to its root (by default notes/decisions.md), with the folder of the same name beside a
// log that keeps one file per decision. Nothing is written there, and nothing read there leaves this machine by Radar.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { decisionsIn, inForce, type BrainProject, type Decision } from "../core/brain.ts";

const REGISTRY = "projects.yaml";
const DEFAULT_LOG = "notes/decisions.md";
const MAX_BYTES = 16 * 1024 * 1024;

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The brain as it is now: a file is read again only when it changed; one that cannot be read counts as empty. */
export function brainFrom(folder: string | undefined): (() => BrainProject[]) | null {
  const at = folder?.trim();
  if (!at) return null;
  const home = resolve(at);
  const kept = new Map<string, { stamp: string; decisions: Decision[] }>();
  const log = (path: string): Decision[] => {
    try {
      const s = statSync(path);
      if (!s.isFile() || s.size > MAX_BYTES) return [];
      const stamp = `${s.mtimeMs} ${s.size}`;
      const known = kept.get(path);
      if (known?.stamp === stamp) return known.decisions;
      const decisions = decisionsIn(readFileSync(path, "utf8"));
      kept.set(path, { stamp, decisions });
      return decisions;
    } catch {
      return []; // not on this machine, or being written
    }
  };
  const fragments = (dir: string): string[] => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => join(dir, f));
    } catch {
      return []; // this log keeps no folder
    }
  };
  return () => {
    let registry: unknown;
    try {
      registry = parse(readFileSync(join(home, REGISTRY), "utf8"));
    } catch {
      return [];
    }
    if (!registry || typeof registry !== "object" || Array.isArray(registry)) return [];
    return Object.entries(registry as Record<string, Record<string, unknown> | null>)
      .filter(([, p]) => p && typeof p === "object")
      .map(([id, p]) => {
        const logs = text(p!.root) ? [p!.decisions ?? DEFAULT_LOG].flat().map(text).filter(Boolean) : [];
        const paths = logs.map((l) => resolve(home, text(p!.root), l)).flatMap((l) => [l, ...fragments(l.replace(/\.md$/, ""))]);
        return { id, title: text(p!.title) || id, decisions: inForce(paths.flatMap(log)) };
      });
  };
}
