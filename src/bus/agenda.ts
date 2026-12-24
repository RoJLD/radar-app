// Radar's releases to come on the hub's bus, for Envies' agenda (SPEC §5.6, wi-radar-calendar-events; envies SPEC
// §4.1): the retained state hub/radar/etat/agenda, version 1, published at start, after each change Radar sees (a
// write to its API or a report to its ingest API, a moment later) and on a tick (a check by the ingestor in another
// process, a release passed), each time only when the items changed since the last one the broker took. One account's:
// the local user, or in passkey mode the account RADAR_AGENDA_ACCOUNT names (Envies is one owner's app). Without the
// bus, or with no account, nothing is published and Radar works as before.
import { AGENDA_STATE, AGENDA_VERSION, type AgendaItem } from "../core/agenda.ts";
import type { KitBus } from "./hub.ts";

/** The tick: an ingestor in another process checked a source, or a release passed. */
export const AGENDA_TICK_MS = 60_000;
/** A write to the API is published this long after, once for a burst. */
export const AGENDA_SETTLE_MS = 1_000;

export interface AgendaStatus {
  /** Whether Radar publishes its agenda: the bus on and an account to publish. */
  available: boolean;
  why: string;
  /** How many items the broker last took, and when (null before the first). */
  published: number | null;
  publishedAt: string | null;
}

export type RefreshOutcome = "published" | "unchanged" | "off" | "waiting" | "busy" | "failed";

/** Whose agenda this server publishes: the local user, or the account RADAR_AGENDA_ACCOUNT names; null says why not. */
export function agendaAccount(auth: { mode: "local"; userId: string } | { mode: "passkey" }, env: Record<string, string | undefined>): { userId: string } | { why: string } {
  if (auth.mode === "local") return { userId: auth.userId };
  const id = env.RADAR_AGENDA_ACCOUNT?.trim();
  return id ? { userId: id } : { why: "RADAR_AGENDA_ACCOUNT is not set (passkey mode: the account whose agenda goes on the bus)" };
}

export class AgendaPublisher {
  private lastKey: string | null = null;
  private lastAt: string | null = null;
  private lastCount: number | null = null;
  private inFlight = false;
  private settle: ReturnType<typeof setTimeout> | null = null;
  private tick: ReturnType<typeof setInterval> | null = null;
  private boot: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly opts: {
      bus: KitBus;
      /** The account's items, soonest first (null: no account, `why` says). */
      read: (() => Promise<AgendaItem[]>) | null;
      why?: string;
      now?: () => Date;
      log?: (line: string) => void;
      tickMs?: number;
      settleMs?: number;
    },
  ) {}

  status(): AgendaStatus {
    const { bus, read } = this.opts;
    const why = !bus.enabled ? bus.why : !read ? (this.opts.why ?? "no account") : "";
    return { available: !why, why, published: this.lastCount, publishedAt: this.lastAt };
  }

  /**
   * Reads the items and publishes them when they changed since the last ones the broker took. Never two at once, and
   * nothing while the broker is away (the next tick tries again): a publish waits for the broker's answer.
   */
  async refresh(): Promise<RefreshOutcome> {
    const { bus, read, now = () => new Date(), log = () => {} } = this.opts;
    if (!bus.enabled || !read) return "off";
    if (!bus.connected) return "waiting";
    if (this.inFlight) return "busy";
    this.inFlight = true;
    try {
      const items = await read();
      const key = JSON.stringify(items);
      if (key === this.lastKey) return "unchanged";
      const updatedAt = now().toISOString();
      const ok = await bus.setState(AGENDA_STATE, { items, updatedAt }, { version: AGENDA_VERSION });
      if (!ok) {
        log("radar bus: the agenda was not taken by the broker; tried again on the next tick");
        return "failed";
      }
      this.lastKey = key;
      this.lastAt = updatedAt;
      this.lastCount = items.length;
      log(`radar bus: agenda published (${items.length} release${items.length === 1 ? "" : "s"} to come)`);
      return "published";
    } catch (e) {
      log(`radar bus: agenda not published: ${e instanceof Error ? e.message : String(e)}`);
      return "failed";
    } finally {
      this.inFlight = false;
    }
  }

  /** Something changed: refreshed a moment later, once for a burst of writes. */
  poke(): void {
    if (!this.opts.bus.enabled || !this.opts.read || this.settle) return;
    this.settle = setTimeout(() => {
      this.settle = null;
      void this.refresh();
    }, this.opts.settleMs ?? AGENDA_SETTLE_MS);
    this.settle.unref?.();
  }

  /**
   * Publishes as soon as the broker is there (tried every settle for the first tick's length), then on each tick;
   * the timers never keep the process alive.
   */
  start(): this {
    if (!this.opts.bus.enabled || !this.opts.read || this.tick) return this;
    const every = this.opts.settleMs ?? AGENDA_SETTLE_MS;
    let tries = Math.ceil((this.opts.tickMs ?? AGENDA_TICK_MS) / every);
    const first = async () => {
      this.boot = null;
      if ((await this.refresh()) === "waiting" && this.tick && --tries > 0) {
        this.boot = setTimeout(() => void first(), every);
        this.boot.unref?.();
      }
    };
    this.tick = setInterval(() => void this.refresh(), this.opts.tickMs ?? AGENDA_TICK_MS);
    this.tick.unref?.();
    void first();
    return this;
  }

  stop(): void {
    if (this.tick) clearInterval(this.tick);
    if (this.settle) clearTimeout(this.settle);
    if (this.boot) clearTimeout(this.boot);
    this.tick = this.settle = this.boot = null;
  }
}
