// For an app's tests of its bus (@hub/web-kit/testing/mqtt). A fake of the mqtt package: an in-memory broker that keeps retained messages and hands each
// publication to the clients subscribed to its topic (MQTT filters: + one segment, # the rest), as mqtt.connect's
// client does for the kit's bus/node.js (on 'message', publish with its callback, subscribe, end).
import { EventEmitter } from "node:events";

type Packet = { retain: boolean };

const matches = (filter: string, topic: string) => {
  const f = filter.split("/");
  const t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length || (f[i] !== "+" && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
};

export class FakeClient extends EventEmitter {
  connected = true;
  readonly filters = new Set<string>();
  private readonly broker: FakeBroker;
  readonly options: Record<string, unknown>;
  constructor(broker: FakeBroker, options: Record<string, unknown>) {
    super();
    this.broker = broker;
    this.options = options;
  }
  publish(topic: string, payload: string, opts: { qos?: number; retain?: boolean }, cb?: (e?: Error) => void) {
    if (this.broker.down) {
      cb?.(new Error("broker down"));
      return this;
    }
    this.broker.route(topic, payload, Boolean(opts?.retain));
    cb?.();
    return this;
  }
  subscribe(filter: string) {
    this.filters.add(filter);
    for (const [topic, payload] of this.broker.retained) if (matches(filter, topic)) this.emit("message", topic, Buffer.from(payload), { retain: true } satisfies Packet);
    return this;
  }
  unsubscribe(filter: string) {
    this.filters.delete(filter);
    return this;
  }
  end(_force?: boolean, _opts?: unknown, cb?: () => void) {
    this.connected = false;
    this.broker.clients.delete(this);
    cb?.();
    return this;
  }
}

export class FakeBroker {
  readonly retained = new Map<string, string>();
  readonly log: { topic: string; payload: string; retain: boolean }[] = [];
  readonly clients = new Set<FakeClient>();
  down = false;

  /** The mqtt module's face: what bus/node.js calls. */
  readonly mqtt = {
    connect: (url: unknown, options: unknown) => {
      const c = new FakeClient(this, { url, ...(options as Record<string, unknown>) });
      this.clients.add(c);
      return c;
    },
  };

  route(topic: string, payload: string, retain: boolean) {
    this.log.push({ topic, payload, retain });
    // A retained publication with an empty payload clears the topic, as a broker does: nothing is kept for it.
    if (retain && payload === "") this.retained.delete(topic);
    else if (retain) this.retained.set(topic, payload);
    for (const c of this.clients) if ([...c.filters].some((f) => matches(f, topic))) c.emit("message", topic, Buffer.from(payload), { retain: false } satisfies Packet);
  }

  /** What another app sends: a full message on its topic. */
  send(topic: string, msg: unknown) {
    this.route(topic, typeof msg === "string" ? msg : JSON.stringify(msg), false);
  }

  /** The retained message of a topic, parsed. */
  state(topic: string): { type: string; source: string; version: number; data: Record<string, unknown> } | undefined {
    const p = this.retained.get(topic);
    return p === undefined ? undefined : JSON.parse(p);
  }
}
