// An in-memory MQTT broker (Aedes) standing for the hub's Mosquitto in the tests: each identity's password and publish
// grants, as the hub generates them from the manifests and the registry. No network beyond the loopback.
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:net";
import { Aedes } from "aedes";
import mqtt, { type MqttClient } from "mqtt";

/** A fresh value per run, for the in-memory broker only. */
export const PASSWORD = randomBytes(12).toString("hex"); // gitleaks:allow
/** The identities' publish grants, as the hub generates them from the manifests. */
export const GRANTS: Record<string, string[]> = { focus: ["hub/focus/#"], radar: ["hub/radar/#"], envies: ["hub/envies/#"] };

export const match = (filter: string, topic: string) => {
  const f = filter.split("/"), t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (f[i] !== "+" && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
};

export async function startBroker() {
  const refused: string[] = [];
  const broker = await Aedes.createBroker({
    authenticate: (client, username, password, done) => {
      const ok = Boolean(username && GRANTS[username]) && String(password ?? "") === PASSWORD;
      if (ok) (client as unknown as { user: string }).user = username!;
      done(null, ok);
    },
    authorizePublish: (client, packet, done) => {
      const user = (client as unknown as { user?: string } | null)?.user ?? "";
      if ((GRANTS[user] ?? []).some((g) => match(g, packet.topic))) return done(null);
      refused.push(`${user} ${packet.topic}`);
      return done(new Error("acl"));
    },
  });
  const server: Server = createServer(broker.handle as never);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `mqtt://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, refused, close: () => new Promise<void>((ok) => broker.close(() => server.close(() => ok()))) };
}

/** Waits for a condition; generous: the machine may be busy (other sessions' tests), a slow broker is not a failure. */
export const until = async (fn: () => boolean | Promise<boolean>, ms = 8000) => {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** Another app's side: a plain MQTT client as `user`. */
export async function client(url: string, user: string): Promise<MqttClient> {
  const c = mqtt.connect(url, { username: user, password: PASSWORD, clientId: `${user}-${randomBytes(4).toString("hex")}` });
  await new Promise<void>((ok, ko) => { c.once("connect", () => ok()); c.once("error", ko); });
  return c;
}
