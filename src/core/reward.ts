// The reward mode's bridge with App Focus (wi-radar-focus-bridge, SPEC §5.5): a completed App Focus session, read
// from the hub's bus (hub/focus/session_fin, hub-apps ADR-019), unlocks the feed of the users who turned the
// bridge on, for REWARD_UNLOCK_MIN minutes after the session's end. Pure functions: the store keeps the unlocks.

/** The topic App Focus publishes a session's outcome on. */
export const FOCUS_TOPIC = "hub/focus/session_fin";

/** How long a completed session keeps the feed open, from the session's end (a long Pomodoro break). */
export const REWARD_UNLOCK_MIN = 30;

/** A session App Focus says ended, as Radar keeps it. `eventId` is the dedupe key (QoS 1 may deliver twice). */
export interface FocusSession {
  eventId: string;
  sessionId: string;
  minutes: number;
  outcome: string;
  endedAt: string;
}

/** What the page reads (GET /api/reward). */
export interface RewardState {
  /** the user's settings: the reward mode, and the bridge with App Focus */
  reward: boolean;
  focusBridge: boolean;
  /** whether this server reads App Focus's sessions: on Node with the hub's bus; never on Workers */
  bridge: BridgeStatus;
  /** true while a completed App Focus session's unlock lasts */
  unlocked: boolean;
  until: string | null;
  session: { minutes: number; endedAt: string } | null;
}

export interface BridgeStatus {
  available: boolean;
  connected: boolean;
  /** why the bridge is not available (no HUB_BUS_URL, no bus on this host…), empty when it is */
  why: string;
}

export const NO_BRIDGE: BridgeStatus = { available: false, connected: false, why: "no hub bus on this host" };

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A session from a hub/focus/session_fin v1 message: its `data` (sessionId, minutes, outcome; eventId, endedAt) and
 * its `ts` (the session's end, when endedAt is missing). Null when it is not one.
 */
export function focusSessionOf(msg: { ts?: unknown; version?: unknown; data?: unknown } | null): FocusSession | null {
  if (!msg || msg.version !== 1 || !msg.data || typeof msg.data !== "object") return null;
  const d = msg.data as Record<string, unknown>;
  if (typeof d.sessionId !== "string" || !d.sessionId) return null;
  if (!Number.isInteger(d.minutes) || (d.minutes as number) < 0) return null;
  if (typeof d.outcome !== "string" || !d.outcome) return null;
  const endedAt = typeof d.endedAt === "string" && ISO.test(d.endedAt) ? d.endedAt : typeof msg.ts === "string" && ISO.test(msg.ts) ? msg.ts : null;
  if (!endedAt || Number.isNaN(Date.parse(endedAt))) return null;
  const eventId = typeof d.eventId === "string" && d.eventId ? d.eventId : d.sessionId;
  return { eventId, sessionId: d.sessionId, minutes: d.minutes as number, outcome: d.outcome, endedAt: new Date(endedAt).toISOString() };
}

/** Only a completed session unlocks; App Focus's other outcomes (partial, paused, blocked, aborted) do not. */
export const unlocks = (s: FocusSession): boolean => s.outcome === "completed";

/** Until when a session keeps the feed open: from its end, or from now when its end is in the future (a clock ahead). */
export function unlockUntil(endedAt: string, now: Date, minutes = REWARD_UNLOCK_MIN): string {
  const from = Math.min(Date.parse(endedAt), now.getTime());
  return new Date(from + minutes * 60_000).toISOString();
}
