// The signals' thresholds of this host: signals.json beside the database, read at each ask, so that a change needs no
// restart. Without it, or when it is refused, the usual ones.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SIGNALS, parseSignals, type SignalSettings } from "../core/signals.ts";

export function signalsIn(dir: string, log: (line: string) => void = console.log): SignalSettings {
  const path = join(dir, "signals.json");
  if (!existsSync(path)) return DEFAULT_SIGNALS;
  try {
    return parseSignals(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    log(`radar: ${path} is not used: ${(e as Error).message}`);
    return DEFAULT_SIGNALS;
  }
}
