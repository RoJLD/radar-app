// What Radar does by itself, one switch each, and whether it starts with the computer. The host's settings, not an
// account's: the server offers them in local mode only (one person).
import { Hono, type Context } from "hono";
import { HttpRefusal, InputError } from "../core/model.ts";

export const SERVICES = ["sources", "reports", "ai"] as const;
export type Service = (typeof SERVICES)[number];

export interface Services {
  /** The services this host has, on or off; `unsure`: the user's choices could not be read, what sends or costs is off. */
  read(): Partial<Record<Service, boolean>> & { unsure?: true };
  set(service: Service, on: boolean): void;
  /** Reads the sources due once, even with « sources » off. */
  readNow(): void;
}

/** absent: nothing starts Radar yet; other: another folder's Radar has the place. */
export type StartupState = "on" | "off" | "absent" | "other";
export interface Startup {
  /** Whether a request comes from this computer's own page. */
  allowed(request: Request, write?: boolean): boolean;
  read(): Promise<StartupState>;
  set(on: boolean): Promise<StartupState>;
}

export function serviceRoutes({ services, startup, signedIn, jsonBody }: { services: Services | null; startup: Startup | null; signedIn: (c: Context) => Promise<string>; jsonBody: (c: Context) => Promise<Record<string, unknown>> }): Hono {
  const app = new Hono();
  const host = async (c: Context): Promise<Services> => {
    await signedIn(c);
    if (!services) throw new HttpRefusal(404, "this host decides by itself");
    return services;
  };
  const onOf = (b: Record<string, unknown>): boolean => {
    if (typeof b.on !== "boolean") throw new InputError("on", "on must be true or false");
    return b.on;
  };

  app.get("/api/services", async (c) => {
    await signedIn(c);
    return c.json(services?.read() ?? null);
  });
  app.patch("/api/services/:id", async (c) => {
    const s = await host(c);
    const id = SERVICES.find((x) => x === c.req.param("id") && x in s.read());
    if (!id) throw new HttpRefusal(404, "no such service");
    s.set(id, onOf(await jsonBody(c)));
    return c.json(s.read());
  });
  app.post("/api/services/sources/read", async (c) => {
    (await host(c)).readNow();
    return c.json({ ok: true }, 202);
  });

  // The computer's own setting: its own page alone, never a phone's.
  app.get("/api/startup", async (c) => {
    await signedIn(c);
    return c.json({ state: startup?.allowed(c.req.raw) ? await startup.read() : null });
  });
  app.put("/api/startup", async (c) => {
    await signedIn(c);
    if (!startup?.allowed(c.req.raw, true)) throw new HttpRefusal(403, "Ce réglage se change sur le PC où Radar tourne.");
    return c.json({ state: await startup.set(onOf(await jsonBody(c))) });
  });
  return app;
}
