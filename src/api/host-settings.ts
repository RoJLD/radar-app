// What this computer's owner plugs into Radar from its page: a YouTube key, the mailbox that sends the reports, the one
// that receives the sites' alerts, and the link with the hub. The host's settings, not an account's: shown and changed
// from this computer's own page alone. A password or a key goes in and never comes out.
import { Hono, type Context } from "hono";
import { HttpRefusal } from "../core/model.ts";

export const PARTS = ["youtube", "mail", "inbox", "hub"] as const;
export type Part = (typeof PARTS)[number];

/** Whether it works, and whether the page's own setting is what makes it work (else the host's variables). */
export interface PartState {
  on: boolean;
  kept: boolean;
}
export interface BoxState extends PartState {
  host: string;
  port: string;
  user: string;
}
export interface HostView {
  youtube: PartState;
  mail: BoxState & { to: string };
  inbox: BoxState & { folder: string };
  /** `on`: this start has the link; `seen`: the hub gave it, so it can be kept. */
  hub: PartState & { seen: boolean };
}

export interface HostSettings {
  /** Whether a request comes from this computer's own page. */
  allowed(request: Request, write?: boolean): boolean;
  read(): HostView;
  /** Checks and keeps what the page asks for; throws an InputError on a bad field. */
  save(part: Part, body: Record<string, unknown>): void;
  /** Forgets the page's own setting: the host's variables serve again, if any. */
  forget(part: Part): void;
  /** Opens the alerts' mailbox once; throws a SourceError that says what to do. */
  tryInbox(): Promise<void>;
}

export function hostRoutes({ host, signedIn, jsonBody }: { host: HostSettings | null; signedIn: (c: Context) => Promise<string>; jsonBody: (c: Context) => Promise<Record<string, unknown>> }): Hono {
  const app = new Hono();
  const settings = async (c: Context): Promise<HostSettings> => {
    await signedIn(c);
    if (!host?.allowed(c.req.raw, true)) throw new HttpRefusal(403, "Ce réglage se change sur le PC où Radar tourne.");
    return host;
  };
  const partOf = (c: Context): Part => {
    const part = PARTS.find((p) => p === c.req.param("part"));
    if (!part) throw new HttpRefusal(404, "no such setting");
    return part;
  };

  app.get("/api/host-settings", async (c) => {
    await signedIn(c);
    c.header("Cache-Control", "no-store");
    return c.json(host?.allowed(c.req.raw) ? host.read() : null);
  });
  app.post("/api/host-settings/inbox/test", async (c) => {
    const s = await settings(c);
    try {
      await s.tryInbox();
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });
  app.put("/api/host-settings/:part", async (c) => {
    const s = await settings(c);
    s.save(partOf(c), await jsonBody(c));
    return c.json(s.read());
  });
  app.delete("/api/host-settings/:part", async (c) => {
    const s = await settings(c);
    s.forget(partOf(c));
    return c.json(s.read());
  });
  return app;
}
