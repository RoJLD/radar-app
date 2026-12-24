// The App Focus bridge on the hub's bus (hub-apps docs/bus.md, ADR-015 and ADR-019; SPEC §5.5): Radar reads App
// Focus's hub/focus/session_fin and hands each completed session to `onSession`, which unlocks the reward mode of the
// users who turned the bridge on. Without HUB_BUS_URL, or while the broker is away, the page's own Pomodoro stays.
import { FOCUS_TOPIC, focusSessionOf, type BridgeStatus, type FocusSession } from "../core/reward.ts";
import { connectHubBus, type KitBus } from "./hub.ts";

export interface FocusLink {
  status(): BridgeStatus;
  close(): Promise<void>;
}

/**
 * The bridge on Radar's connection `bus` (connectHubBus, shared with the agenda; closed by its owner), else on one of
 * its own from `env` (connectHubBus's reading: HUB_BUS_URL, HUB_BUS_PASSWORD_RADAR...). Off, nothing is read and
 * `status()` says why.
 */
export async function connectFocusBridge({ bus: shared, env = process.env, mqtt, log = () => {}, onSession }: {
  bus?: KitBus;
  env?: Record<string, string | undefined>;
  mqtt?: { connect: (...args: unknown[]) => unknown };
  log?: (line: string) => void;
  onSession: (s: FocusSession) => Promise<unknown> | unknown;
}): Promise<FocusLink> {
  const bus = shared ?? (await connectHubBus({ env, mqtt, log }));
  if (bus.enabled) {
    bus.subscribe(FOCUS_TOPIC, ({ msg, ok, errors }) => {
      const s = ok ? focusSessionOf(msg) : null;
      if (!s) {
        log(`radar bus: a session_fin set aside (${errors.join("; ") || "not a session"})`);
        return;
      }
      Promise.resolve()
        .then(() => onSession(s))
        .catch((e: unknown) => log(`radar bus: session ${s.sessionId} not stored: ${e instanceof Error ? e.message : String(e)}`));
    });
  }
  return {
    status: () => ({ available: bus.enabled, connected: bus.enabled && Boolean(bus.connected), why: bus.why }),
    close: () => (shared ? Promise.resolve() : bus.close()),
  };
}
