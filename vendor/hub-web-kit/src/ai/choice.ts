// The owner's choice of who answers the app's AI entry (hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice), from
// Coulisses' src/ia.ts: off until someone chooses, one setting for the app, changed while it runs. The page sends a key
// once and never gets it back. An app offers it by mounting its routes; one that does not keeps the runner it had.
//
//   const choice = createAiChoice({ vault: aiVault("garden"), mayChange: hubRequestAllowed });   // both from Node modules
//   const ai = createAi({ runner: choice.runner, cap: choice.cap(db) });
//   routes.route("/", choice.routes);
//   routes.all("/api/ai/sample", (c) => ai.fetch(c.req.raw));
//
// No Node import here: where the setting is kept (./node.ts's aiVault) is a parameter.
import { Hono } from "hono";
import { pushWriteAllowed } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";
import { storeCap, type DailyCap } from "./cap.ts";
import { AiError } from "./contract.ts";
import { listModels, providerOf, PROVIDERS, receiver, settingRunner, staysHere, type AiFetch, type AiSetting } from "./providers.ts";
import type { AiRunner } from "./runner.ts";
import { goodLimit, MODEL, USUAL_LIMIT, type AiVault } from "./setting.ts";

/** Why a choice was refused: the page has a sentence for each (client/ai-choice.js). */
export type ChoiceCode = "provider" | "address" | "address.https" | "key" | "key.missing" | "model" | "limit";
class Refused extends Error {
  readonly code: ChoiceCode;
  constructor(code: ChoiceCode) {
    super(code);
    this.code = code;
  }
}

/** Whether an address without encryption is this computer's or the home's: nowhere else. */
const near = (host: string) =>
  /^(localhost|127(\.\d{1,3}){3}|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])(\.\d{1,3}){2}|[a-z0-9-]+\.(local|internal|lan|home))$/i.test(host);

function addressOf(value: unknown, usual: string): string {
  const raw = typeof value === "string" && value.trim() ? value.trim() : usual;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Refused("address");
  }
  if (raw.length > 300 || url.username || url.password || url.search || url.hash) throw new Refused("address");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && near(url.hostname))) throw new Refused("address.https");
  return url.href.replace(/\/+$/, "");
}

export interface AiChoiceOptions {
  vault: AiVault;
  /**
   * Whether this request may see and change the setting: `hub/node`'s hubRequestAllowed (this PC's own page), or the
   * app's own rule on a host (its owner's session). `write`: it changes something. No default: the key is worth money.
   */
  mayChange: (request: Request, write: boolean) => boolean | Promise<boolean>;
  /** Who may read where their words go. Default: anyone the app lets in. */
  userOf?: (request: Request) => string | null | Promise<string | null>;
  /** On a host: the known providers only, never an address someone writes, which would be the server's own network. */
  hosted?: boolean;
  /** The runner when nothing is chosen: the app's own (the CLI, the host's key), or none. */
  otherwise?: AiRunner | null;
  fetch?: AiFetch;
}

export interface AiChoice {
  readonly routes: Hono;
  /** Who answers now: what `createAi` takes as its runner. */
  runner(): AiRunner | null;
  /** The chosen daily limit, per person, in the app's store; `otherwise`: the limit when nothing is chosen. */
  cap(db: SqlDb, otherwise?: number): DailyCap;
  /** Whether the owner chose a provider: the app's own runner answers otherwise. */
  chosen(): boolean;
}

export const CHOICE_PATH = "/api/ai/choice";

export function createAiChoice(options: AiChoiceOptions): AiChoice {
  const { vault, mayChange, hosted = false } = options;
  const userOf = options.userOf ?? (() => "local");
  const fetcher = options.fetch ? { fetch: options.fetch } : {};
  const offered = PROVIDERS.filter((p) => !hosted || (!p.here && !p.free));
  const here = (s: AiSetting) => !hosted && staysHere(s);

  /** The setting in use: one kept from elsewhere that this server does not offer is not followed. */
  const current = () => {
    const s = vault.read();
    return s && offered.some((p) => p.id === s.provider) ? s : null;
  };
  let made: { of: AiSetting; runner: AiRunner } | null = null;
  const runner = () => {
    const s = current();
    if (!s) return options.otherwise ?? null;
    if (made?.of !== s) made = { of: s, runner: settingRunner(s, fetcher) };
    return made.runner;
  };

  /** What the page asks for, checked. A key already kept serves again for the same address, and for no other. */
  const settingFrom = (b: Record<string, unknown>, was: AiSetting | null, whole: boolean): AiSetting => {
    const p = offered.find((x) => x.id === b.provider);
    if (!p) throw new Refused("provider");
    const base = p.here || p.free ? addressOf(b.base, p.base) : p.base;
    const typed = typeof b.key === "string" ? b.key.trim() : "";
    if (typed && !/^[\x21-\x7e]{8,400}$/.test(typed)) throw new Refused("key");
    const key = typed || (was && was.provider === p.id && was.base === base ? was.key : "");
    if (p.key && !key) throw new Refused("key.missing");
    const model = typeof b.model === "string" ? b.model.trim() : "";
    if (whole && !MODEL.test(model)) throw new Refused("model");
    const limit = b.limit === undefined ? (was?.limit ?? USUAL_LIMIT) : Number(b.limit);
    if (!goodLimit(limit)) throw new Refused("limit");
    return { provider: p.id, base, model, key, limit };
  };

  /** Where the words go, for everyone; the setting itself, for who may change it. Never the key. */
  const view = (may: boolean) => {
    const s = current();
    return {
      ok: true,
      on: !!runner(),
      chosen: s && { provider: s.provider, name: providerOf(s.provider)?.name ?? "", to: receiver(s), here: here(s) },
      mayChange: may,
      ...(may ? { providers: offered, setting: s && { provider: s.provider, base: s.base, model: s.model, limit: s.limit, key: !!s.key } } : {}),
    };
  };

  const routes = new Hono();
  routes.get(CHOICE_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!(await userOf(c.req.raw))) return c.json({ ok: false, why: "no user: sign in" }, 401);
    return c.json(view(await mayChange(c.req.raw, false)));
  });
  routes.post(`${CHOICE_PATH}/:verb{save|off|models}`, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!pushWriteAllowed(c.req.raw) || !(await mayChange(c.req.raw, true))) return c.json({ ok: false, code: "local" }, 403);
    const got: unknown = await c.req.json().catch(() => null);
    const b = got && typeof got === "object" ? (got as Record<string, unknown>) : {};
    try {
      const verb = c.req.param("verb");
      if (verb === "models") return c.json({ ok: true, models: await listModels(settingFrom(b, current(), false), fetcher) });
      vault.write(verb === "off" ? null : settingFrom(b, current(), true));
      return c.json(view(true));
    } catch (e) {
      if (e instanceof Refused) return c.json({ ok: false, code: e.code }, 400);
      if (e instanceof AiError) return c.json({ ok: false, code: `provider.${e.reason ?? "refused"}`, why: e.message }, 502);
      throw e;
    }
  });

  return {
    routes,
    runner,
    chosen: () => !!current(),
    cap(db, otherwise = USUAL_LIMIT) {
      const limit = () => current()?.limit ?? otherwise;
      let last = storeCap(db, limit());
      return {
        get limit() {
          return limit();
        },
        take(user, day) {
          if (last.limit !== limit()) last = storeCap(db, limit());
          return last.take(user, day);
        },
      };
    },
  };
}
