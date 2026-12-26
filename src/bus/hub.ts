// Radar's one connection to the hub's bus (hub-apps docs/bus.md, ADR-015) through the kit's client (bus/node.js), as
// the identity « radar »: the App Focus bridge reads on it (focus.ts, SPEC §5.5) and the agenda publishes on it
// (agenda.ts, SPEC §5.6). Without HUB_BUS_URL, or while the broker is away, Radar works as before.

/** One message as the kit's client hands it. */
export interface BusDelivery {
  topic: string;
  msg: { ts?: unknown; version?: unknown; data?: unknown } | null;
  ok: boolean;
  errors: string[];
  retained: boolean;
}

/** The kit's client as Radar uses it (bus/node.js, kit 0.4.0), typed here: the kit's files are the kit's, untouched. */
export interface KitBus {
  enabled: boolean;
  why: string;
  connected?: boolean;
  subscribe(filter: string, fn: (m: BusDelivery) => void): () => void;
  /** `hub/radar/etat/<sujet>`, retained, contract 1 ({ type, source, ts, version, data }); true once the broker took it. */
  setState(sujet: string, data: Record<string, unknown>, o?: { version?: number; ts?: Date | string }): Promise<boolean>;
  /** `hub/radar/<evenement>`, an event, contract 1; true once the broker took it. */
  publish(evenement: string, data?: Record<string, unknown>): Promise<boolean>;
  close(): Promise<void>;
}
type ConnectBus = (opts: Record<string, unknown>) => Promise<KitBus>;

/** Loaded by its URL, so the type check does not walk the kit's plain JS. */
async function kitConnect(): Promise<ConnectBus> {
  return ((await import(new URL("../../bus/node.js", import.meta.url).href)) as { connectBus: ConnectBus }).connectBus;
}

/**
 * Connects Radar to the bus: HUB_BUS_URL and Radar's own password from `env`: HUB_BUS_PASSWORD_RADAR (the hub kit's
 * per-app variable since kit 0.20.0, which keeps it apart from the bridge's HUB_BUS_PASSWORD on one machine), else
 * HUB_BUS_PASSWORD; HUB_BUS_USER names another identity (default radar); `mqtt` is the module, for the tests. Off
 * (`enabled` false, `why` saying why), every call does nothing.
 */
export async function connectHubBus({ env = process.env, mqtt, log = () => {} }: {
  env?: Record<string, string | undefined>;
  mqtt?: { connect: (...args: unknown[]) => unknown };
  log?: (line: string) => void;
} = {}): Promise<KitBus> {
  return (await kitConnect())({
    app: "radar",
    ...(env.HUB_BUS_URL && { url: env.HUB_BUS_URL }),
    ...(env.HUB_BUS_USER && { username: env.HUB_BUS_USER }),
    ...((env.HUB_BUS_PASSWORD_RADAR || env.HUB_BUS_PASSWORD) && { password: env.HUB_BUS_PASSWORD_RADAR || env.HUB_BUS_PASSWORD }),
    ...(mqtt && { mqtt }),
    log,
  });
}
