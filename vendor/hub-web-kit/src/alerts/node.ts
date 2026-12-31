// @hub/web-kit/alerts/node: what this machine can tell people with, and how its owner sets it (
// ADR-2026-12-25-kit-alerts-and-ai-choice). From an app's own code. ntfy needs no
// account: HUB_NTFY names another server, or « 0 » to offer none. Discord needs no secret here (HUB_DISCORD=1 offers it);
// another service's webhooks are offered on the hosts HUB_WEBHOOK_HOSTS names, and on no other. Telegram's token and the mailbox are secrets
// (../secrets/node.ts): `hub-<app>-telegram`, `hub-<app>-mail`. The owner types them in the app's page, on this PC only;
// each one is tried before it is kept, then used at once. No answer and no log line ever holds one.
//
//   const { ways, notes } = loadWays({ app: { id: "garden", name: "Garden" } });
//   const alerts = createAlerts({ db, app, ways, push });
//   routes.route("/", alerts.routes);
//   routes.route("/", waysSetup({ app, ways }));      // left out: the page shows no setting for them
import { Hono } from "hono";
import { hubRequestAllowed, record } from "../hub/node.ts";
import { fileSecrets, type Env, type Secrets } from "../secrets/node.ts";
import { callBot, frenchTexts, isMailAddress, randomCode, type AlertFetch, type AlertWords, type Ways } from "./index.ts";
import { MailError, mailer, type Mailbox, type MailTrouble } from "./mail.ts";

export { MailError, mailer, type Mailbox, type MailTrouble } from "./mail.ts";

/** A robot's token, as BotFather gives it. */
export const BOT_TOKEN = /^\d+:[\w-]{30,}$/;
const HOST = /^(?=.{4,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

export type SetWay = "telegram" | "mail";
/** The names of an app's two secrets. */
export const waySecrets = (appId: string): Record<SetWay, string> => ({ telegram: `hub-${appId}-telegram`, mail: `hub-${appId}-mail` });

export interface WaysOptions {
  app: { id: string; name: string };
  env?: Env;
  secrets?: Secrets;
  /** Other names for the secrets: one mailbox for several apps, say. A robot is never shared (./index.ts). */
  names?: Partial<Record<SetWay, string>>;
  /** For the tests: how a mailbox is reached. */
  mailer?: (box: Mailbox) => (to: string, words: AlertWords) => Promise<void>;
}

const settled = (o: WaysOptions) => ({
  secrets: o.secrets ?? fileSecrets(o.env ? { env: o.env } : {}),
  names: { ...waySecrets(o.app.id), ...o.names },
  make: o.mailer ?? ((box: Mailbox) => mailer(box)),
});

const boxIn = (text: string): Mailbox | null => {
  try {
    const b = record(JSON.parse(text));
    return typeof b.host === "string" && typeof b.user === "string" && typeof b.password === "string" ? (b as unknown as Mailbox) : null;
  } catch {
    return null;
  }
};

/** What this machine can send with, as its secrets say; `notes`: what is there and cannot be used, for the log. */
export function loadWays(options: WaysOptions): { ways: Ways; notes: string[] } {
  const { secrets, names, make } = settled(options);
  const ways: Ways = {}, notes: string[] = [];
  const env = options.env ?? process.env;
  const base = env.HUB_NTFY || "https://ntfy.sh";
  if (base !== "0") {
    if (/^https?:\/\/[^\s/?#@]+\/?$/.test(base)) ways.ntfy = { base };
    else notes.push("ntfy off (HUB_NTFY is not a server's address)");
  }
  // Discord asks nothing of this machine: each person brings the webhook of a channel of theirs. Offered when the
  // app's owner says so (HUB_DISCORD=1): an app that updates its kit offers no new way by itself.
  if (env.HUB_DISCORD === "1") ways.discord = {};
  // Another service's webhooks: only on the hosts named here, for a person's address is called from this machine.
  const hosts = (env.HUB_WEBHOOK_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (hosts.length) {
    if (hosts.every((h) => HOST.test(h))) ways.webhook = { hosts };
    else notes.push("webhook off (HUB_WEBHOOK_HOSTS is not a list of host names)");
  }
  const token = secrets.read(names.telegram);
  if (BOT_TOKEN.test(token)) ways.telegram = { token };
  else if (token) notes.push("telegram off (its secret is not a robot's token)");
  const kept = secrets.read(names.mail), box = boxIn(kept);
  if (kept) {
    try {
      if (!box) throw new Error("not a mailbox");
      ways.mail = { send: make({ ...box, name: options.app.name }) };
    } catch {
      notes.push("mail off (its secret is not a mailbox)");
    }
  }
  return { ways, notes };
}

/** Why a setting was refused: the page has a sentence for each (client/alerts.js). */
export type SetupCode = "local" | "token" | "token.refused" | "net" | "busy" | "start" | "blocked" | "address" | "server" | "store" | "none" | `mail.${MailTrouble}`;
class Stop extends Error {
  readonly code: SetupCode;
  constructor(code: SetupCode) {
    super(code);
    this.code = code;
  }
}

export interface SetupOptions extends WaysOptions {
  /** The very object the alerts send with, so nothing has to be started again. */
  ways: Ways;
  /** The trial's words. */
  test?: AlertWords;
  fetch?: AlertFetch;
}

export const SETUP_PATH = "/api/alerts/setup";

/** The owner's setting of Telegram and the mail: this PC's own page only (hub/node's rule), never through a proxy. */
export function waysSetup(options: SetupOptions): Hono {
  const { ways } = options;
  const { secrets, names, make } = settled(options);
  const ask: AlertFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const test = options.test ?? frenchTexts(options.app.name).test;
  const app = new Hono();

  const bot = (token: string, method: string, body?: Record<string, unknown>) =>
    callBot(ask, token, method, body).catch(() => {
      throw new Stop("net");
    });
  const nameOf = async (token: string): Promise<string> => {
    const me = await bot(token, "getMe");
    if (me.status === 401 || me.status === 404) throw new Stop("token.refused");
    if (!me.ok || typeof me.result?.username !== "string") throw new Stop("net");
    return me.result.username as string;
  };
  const stored = (work: () => void) => {
    try {
      work();
    } catch {
      throw new Stop("store");
    }
  };
  const box = () => boxIn(secrets.read(names.mail));
  const view = () => ({ telegram: { on: !!ways.telegram }, mail: { on: !!ways.mail, address: ways.mail ? (box()?.user ?? "") : "" } });
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const trial = (name: string) => {
    const code = `essai-${randomCode(24)}`;
    return { bot: name, code, link: `https://t.me/${name}?start=${code}` };
  };

  const route = (path: string, work: (b: Record<string, unknown>) => Promise<object | void>) =>
    app.post(`${SETUP_PATH}/${path}`, async (c) => {
      c.header("Cache-Control", "no-store");
      if (!hubRequestAllowed(c.req.raw, true) || !(c.req.header("content-type") ?? "").startsWith("application/json")) return c.json({ ok: false, code: "local" }, 403);
      const b = record(await c.req.json().catch(() => null));
      try {
        const more = await work(b);
        return c.json({ ok: true, ...view(), ...more });
      } catch (e) {
        if (e instanceof Stop) return c.json({ ok: false, code: e.code }, 400);
        throw e;
      }
    });

  app.get(SETUP_PATH, (c) => {
    c.header("Cache-Control", "no-store");
    if (!hubRequestAllowed(c.req.raw)) return c.json({ ok: false, code: "local" }, 403);
    return c.json({ ok: true, ...view() });
  });

  route("telegram", async (b) => {
    // BotFather's whole message may be pasted: the token is found in it.
    const token = /\d+:[\w-]{30,}/.exec(text(b.token))?.[0] ?? "";
    if (!token) throw new Stop("token");
    const name = await nameOf(token);
    stored(() => secrets.keep(names.telegram, token));
    ways.telegram = { token };
    return trial(name);
  });
  route("telegram/again", async () => {
    if (!ways.telegram) throw new Stop("none");
    return trial(await nameOf(ways.telegram.token));
  });
  // The owner pressed « Start » with the trial's code: a message goes back to them. Nothing is marked as read, for
  // someone else may have pressed « Start » at the same moment.
  route("telegram/test", async (b) => {
    if (!ways.telegram) throw new Stop("none");
    const { token } = ways.telegram, code = text(b.code);
    const got = await bot(token, "getUpdates", { timeout: 0, allowed_updates: ["message"] });
    if (got.status === 409) throw new Stop("busy");
    if (!got.ok) throw new Stop(got.status === 401 ? "token.refused" : "net");
    const seen = /^essai-\w+$/.test(code) && Array.isArray(got.result) ? got.result.findLast((u) => u.message?.text === `/start ${code}` && u.message?.chat?.type === "private") : null;
    if (!seen) throw new Stop("start");
    const sent = await bot(token, "sendMessage", { chat_id: seen.message.chat.id, text: `${test.title}\n${test.body}` });
    if (!sent.ok) throw new Stop(sent.status === 403 ? "blocked" : "net");
  });

  const tryMail = async (send: (to: string, w: AlertWords) => Promise<void>, to: string) => {
    try {
      await send(to, test);
    } catch (e) {
      throw new Stop(e instanceof MailError ? `mail.${e.why}` : "net");
    }
  };
  route("mail", async (b) => {
    const user = text(b.user), host = text(b.host).toLowerCase(), typed = typeof b.password === "string" ? b.password : "";
    if (!isMailAddress(user)) throw new Stop("address");
    if (!HOST.test(host)) throw new Stop("server");
    // Google shows its passwords in four groups: the spaces are not part of them.
    const password = host === "smtp.gmail.com" ? typed.replace(/\s/g, "") : typed;
    if (!password || password.length > 500) throw new Stop("mail.login");
    const fresh: Mailbox = { host, user, password };
    const send = make({ ...fresh, name: options.app.name });
    await tryMail(send, user);
    stored(() => secrets.keep(names.mail, JSON.stringify(fresh)));
    ways.mail = { send };
  });
  route("mail/test", async () => {
    const kept = box();
    if (!ways.mail || !kept) throw new Stop("none");
    await tryMail(ways.mail.send, kept.user);
  });
  for (const kind of ["telegram", "mail"] as const) {
    route(`${kind}/off`, async () => {
      stored(() => secrets.forget(names[kind]));
      delete ways[kind];
    });
  }
  return app;
}
