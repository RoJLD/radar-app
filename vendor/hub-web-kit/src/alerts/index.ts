// @hub/web-kit/alerts: the other ways an app tells someone (ADR-2026-12-25-kit-alerts-and-ai-choice): ntfy,
// Telegram, a mail, a Discord channel or a webhook (ADR-2026-12-26-kit-alerts-discord-webhook), beside the browser's own
// notifications (../push). An app's own code, made generic. All of it
// is optional: a way this server cannot send with is not offered, and each person asks for theirs and proves it (the
// topic followed, « Start » pressed, the code read) before anything is sent there.
//
//   const alerts = createAlerts({ db, app: { id: "garden", name: "Garden" }, ways: loadWays("garden").ways, push });
//   routes.route("/", alerts.routes);
//   await alerts.tell("local", { title: "Garden", body: "Water the tomatoes", url: "/" });
//
// These services read what they carry: keep the words short, with nothing private. A message's `url` goes to the
// browser's notification only, never to them, for an app's address can be someone's personal link.
//
// No Node import here: a Workers bundle takes this file alone. What needs Node (the mailbox, the secrets) is ./node.ts.
import { Hono } from "hono";
import { pushWriteAllowed, type Push, type PushMessage, type PushReport } from "../push/index.ts";
import type { SqlDb } from "../store/db.ts";

export const WAYS = ["ntfy", "telegram", "mail", "discord", "webhook"] as const;
export type WayKind = (typeof WAYS)[number];

/** The table of the people's ways: the app's migration (`migrations/0002_alerts.sql` in the web template). */
export const ALERTS_MIGRATION = `-- Where else a person asked to be told (ADR-2026-12-25-kit-alerts-and-ai-choice): an ntfy topic, a Telegram chat, a
-- mail address. on_at: since when; empty, the address is not proven yet. code: what proves it, for a few minutes.
-- asks, asked_day: how many codes were asked that day.
CREATE TABLE IF NOT EXISTS alert_ways (
  user TEXT NOT NULL,
  kind TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  code TEXT,
  code_at TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  asks INTEGER NOT NULL DEFAULT 0,
  asked_day TEXT,
  on_at TEXT,
  PRIMARY KEY (user, kind)
);
`;

/** Minutes a code is good for, wrong ones allowed, minutes between two mails, mails a person may ask for in a day. */
export const CODE_LIFE = 15, TRIES = 5, MAIL_GAP = 2, MAILS_A_DAY = 5;
const WAIT = 15_000;
const MAX_BODY = 8192;

/** What goes through a way: a title and a few words. */
export interface AlertWords {
  title: string;
  body: string;
}
export type AlertFetch = (url: string, init: RequestInit) => Promise<Response>;

/** What this server can send with. One left out is not offered. The setup (./node.ts) changes this very object. */
export interface Ways {
  /** An ntfy server: no account; whoever knows a topic's name reads it. */
  ntfy?: { base: string };
  /** A Telegram robot's token, from @BotFather: one robot per app (reading its « Start » empties its list). */
  telegram?: { token: string };
  /** A mailbox that sends. */
  mail?: { send: (to: string, words: AlertWords) => Promise<void> };
  /** Discord: nothing to set; each person gives the webhook of a channel of theirs, which is a secret of theirs. */
  discord?: Record<string, never>;
  /** A webhook of another service: only on the hosts the app's owner allowed, so this server calls nowhere else. */
  webhook?: { hosts: readonly string[] };
}

/** `gone`: that address will never answer again (a robot blocked): it is forgotten. */
export type Outcome = "sent" | "failed" | "gone";

/** Why a request was refused: the page has a sentence for each (client/alerts.js). */
export type AlertCode = "way" | "address" | "too-many" | "wait" | "old" | "tries" | "code" | "not-seen" | "no-answer";
export class AlertError extends Error {
  readonly code: AlertCode;
  constructor(code: AlertCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The words the services carry, in the person's language: French by default, an app gives its own. */
export interface AlertTexts {
  test: AlertWords;
  code: (code: string) => AlertWords;
}
export const frenchTexts = (name: string): AlertTexts => ({
  test: { title: "Essai réussi", body: `C'est ici que ${name} vous préviendra.` },
  code: (code) => ({
    title: `${code} est votre code ${name}`,
    body: `Tapez ${code} dans ${name} pour être prévenu·e à cette adresse. Le code sert une fois, pendant ${CODE_LIFE} minutes. Si vous n'avez rien demandé, ne faites rien.`,
  }),
});

export interface AlertsOptions {
  db: SqlDb;
  /** The app: its id starts the ntfy topics, its name is in the messages. */
  app: { id: string; name: string };
  ways: Ways;
  /** The browser's notifications, when the app has them: `tell` sends there too. */
  push?: Push;
  /** The user of a request (the app's session); null refuses it. Default: one local user. */
  userOf?: (request: Request) => string | null | Promise<string | null>;
  texts?: (request: Request) => AlertTexts;
  /** Told when a message did not leave: the way, never the address, which can be a secret. */
  onFailure?: (kind: WayKind) => void;
  /** For the tests. */
  fetch?: AlertFetch;
  now?: () => Date;
}

/** A way, as its owner's page shows it. */
export interface WayView {
  kind: WayKind;
  on: boolean;
  /** Asked for, not proven yet. */
  waiting: boolean;
  /** Where to go to prove it: the topic, or the robot. */
  link: string;
  /** The topic's name, or the mail address as its owner can know it again. */
  address: string;
}

export interface AlertReport {
  /** The ways that took the message. */
  sent: WayKind[];
  failed: WayKind[];
  /** The browser's notifications; null when the app has none, or they are off on this server. */
  push: PushReport | null;
  /** Whether it reached the person at least once. */
  reached: boolean;
}

export interface Alerts {
  /** GET /api/alerts, POST /api/alerts/start, /confirm, /test and /stop: mounted beside the app's routes. */
  readonly routes: Hono;
  /** Tells one person by every way they turned on, and by the browser's notifications. */
  tell(user: string, message: PushMessage): Promise<AlertReport>;
  /** The ways of one person. */
  view(user: string): Promise<WayView[]>;
  /** Forgets a person's ways: to call when the person leaves the app. */
  forget(user: string): Promise<void>;
}

export const ALERTS_PATH = "/api/alerts";

interface Row {
  user: string;
  kind: WayKind;
  address: string;
  code: string | null;
  code_at: string | null;
  tries: number;
  asks: number;
  asked_day: string | null;
  on_at: string | null;
}

const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** `n` letters drawn with the same chance each: the bytes past the last whole round are drawn again. */
export function randomCode(n: number, letters = LETTERS): string {
  const top = 256 - (256 % letters.length);
  let out = "";
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < top && out.length < n) out += letters[b % letters.length];
  }
  return out;
}

const MAIL = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\.]{2,}$/;
export const isMailAddress = (s: string) => s.length <= 200 && MAIL.test(s);
const masked = (mail: string) => {
  const [name = "", host = ""] = mail.split("@");
  return `${name.slice(0, 1)}…@${host}`;
};

/** The ways a person gives an address for and proves by a code sent there. */
const TYPED: readonly WayKind[] = ["mail", "discord", "webhook"];
/** A Discord webhook, as Discord gives it: its last part is its secret. */
const DISCORD = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{5,25})\/[\w-]{20,200}$/;
export const isDiscordWebhook = (s: string) => s.length <= 400 && DISCORD.test(s);
/** A webhook's host when its address is https, with no account, no port and no fragment; "" otherwise. */
export function webhookHost(s: string): string {
  if (s.length > 500 || /\s/.test(s)) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.hash ? u.hostname.toLowerCase() : "";
  } catch {
    return "";
  }
}
/** What its owner can know a webhook by, never what lets anyone write to it. */
const maskedHook = (kind: WayKind, address: string) => (kind === "discord" ? `Discord …${(DISCORD.exec(address)?.[1] ?? "").slice(-4)}` : webhookHost(address));

export interface BotAnswer {
  ok: boolean;
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  result?: any;
}
/** One call to a Telegram robot. Its address holds the token: it is never put in an error, nor in a log. */
export async function callBot(ask: AlertFetch, token: string, method: string, body: Record<string, unknown> = {}): Promise<BotAnswer> {
  let res: Response;
  try {
    res = await ask(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WAIT),
    });
  } catch {
    throw new Error("Telegram does not answer");
  }
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown };
  return { ok: res.ok && json.ok === true, status: res.status, result: json.result };
}

export function createAlerts(options: AlertsOptions): Alerts {
  const { db, app: about, ways, push } = options;
  const ask: AlertFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());
  const userOf = options.userOf ?? (() => "local");
  const texts = options.texts ?? (() => frenchTexts(about.name));
  const onFailure = options.onFailure ?? ((kind) => console.error(`${about.id}: a message did not leave by ${kind}`));
  if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(about.id)) throw new Error(`createAlerts: not an app id: ${about.id}`);

  const rowOf = (user: string, kind: WayKind) => db.first<Row>("SELECT * FROM alert_ways WHERE user = ? AND kind = ?", [user, kind]);
  const alive = (r: Row | null) => !!r?.code && !!r.code_at && now().getTime() - Date.parse(r.code_at) < CODE_LIFE * 60_000;
  const offered = (kind: WayKind) => !!ways[kind];
  const kindOf = (v: unknown): WayKind => {
    const kind = WAYS.find((k) => k === v);
    if (!kind || !offered(kind)) throw new AlertError("way", "this server does not offer that way");
    return kind;
  };
  const bot = (method: string, body?: Record<string, unknown>) => callBot(ask, ways.telegram?.token ?? "", method, body);

  // The robot's name, asked once for each token: the owner may change robot while the app runs.
  let name = "", named = "";
  const botName = async () => {
    const token = ways.telegram?.token ?? "";
    if (token !== named) name = "";
    named = token;
    if (!name) {
      const me = await bot("getMe").catch(() => null);
      if (me?.ok && typeof me.result?.username === "string") name = me.result.username as string;
    }
    return name;
  };

  const turnOn = (r: Row, address = r.address) =>
    db.run("UPDATE alert_ways SET address = ?, on_at = ?, code = NULL, code_at = NULL, tries = 0 WHERE user = ? AND kind = ?", [address, now().toISOString(), r.user, r.kind]);
  /** The address goes; how many mails were asked for today stays, or stopping would start the count again. */
  const stop = (user: string, kind: WayKind) =>
    db.run("UPDATE alert_ways SET address = '', code = NULL, code_at = NULL, on_at = NULL WHERE user = ? AND kind = ?", [user, kind]);

  /** Who pressed « Start » with a code of ours. Reading them empties the robot's list, so each one is kept, whoever asks. */
  let reading: Promise<void> | null = null;
  const readStarts = () => {
    reading ??= (async () => {
      let offset: number | undefined;
      for (let turn = 0; turn < 20; turn++) {
        const { ok, result } = await bot("getUpdates", { timeout: 0, allowed_updates: ["message"], ...(offset === undefined ? {} : { offset }) });
        if (!ok || !Array.isArray(result) || !result.length) return;
        for (const u of result) {
          offset = Math.max(offset ?? 0, Number(u.update_id) + 1);
          const code = /^\/start ([\w-]{10,64})$/.exec(String(u.message?.text ?? ""))?.[1];
          if (!code || u.message?.chat?.type !== "private") continue;
          const r = await db.first<Row>("SELECT * FROM alert_ways WHERE kind = 'telegram' AND code = ?", [code]);
          if (r && alive(r)) await turnOn(r, String(u.message.chat.id));
        }
      }
    })().finally(() => {
      reading = null;
    });
    return reading;
  };

  const deliver = async (kind: WayKind, address: string, words: AlertWords): Promise<Outcome> => {
    try {
      if (kind === "ntfy" && ways.ntfy) {
        const res = await ask(ways.ntfy.base, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ topic: address, title: words.title, message: words.body }),
          signal: AbortSignal.timeout(WAIT),
        });
        return res.ok ? "sent" : "failed";
      }
      if (kind === "telegram" && ways.telegram) {
        const r = await bot("sendMessage", { chat_id: address, text: `${words.title}\n${words.body}`.trim() });
        return r.ok ? "sent" : r.status === 403 ? "gone" : "failed";
      }
      if (kind === "mail" && ways.mail) {
        await ways.mail.send(address, words);
        return "sent";
      }
      // A webhook's address is its key: it is never put in an error, nor in a log, and a redirect is never followed.
      const hook = kind === "discord" ? !!ways.discord && isDiscordWebhook(address) : kind === "webhook" && !!ways.webhook?.hosts.includes(webhookHost(address));
      if (hook) {
        const text = `${words.title}\n${words.body}`.trim();
        const res = await ask(address, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(kind === "discord" ? { content: text.slice(0, 1900), allowed_mentions: { parse: [] } } : { title: words.title, body: words.body, text }),
          redirect: "error",
          signal: AbortSignal.timeout(WAIT),
        });
        return res.ok ? "sent" : res.status === 401 || res.status === 404 || res.status === 410 ? "gone" : "failed";
      }
    } catch {
      // unreachable: said by the way's name alone
    }
    return "failed";
  };

  async function view(user: string): Promise<WayView[]> {
    const rows = new Map((await db.all<Row>("SELECT * FROM alert_ways WHERE user = ?", [user])).map((r) => [r.kind, r]));
    const out: WayView[] = [];
    for (const kind of WAYS.filter(offered)) {
      const r = rows.get(kind) ?? null;
      const on = !!r?.on_at, waiting = !on && alive(r);
      let link = "", address = "";
      if (r && (on || waiting)) {
        if (kind === "ntfy") {
          address = r.address;
          link = `${ways.ntfy?.base.replace(/\/+$/, "")}/${r.address}`;
        } else if (kind === "mail") address = masked(r.address);
        else if (kind === "discord" || kind === "webhook") address = maskedHook(kind, r.address);
        else if (waiting) {
          const robot = await botName();
          link = robot ? `https://t.me/${robot}?start=${r.code}` : "";
        }
      }
      out.push({ kind, on, waiting, link, address });
    }
    return out;
  }

  /** Starts a way: a topic of its own, a link to the robot, or a code by mail. */
  async function start(user: string, body: Record<string, unknown>, words: AlertTexts) {
    const kind = kindOf(body.kind), at = now(), day = at.toISOString().slice(0, 10);
    const old = await rowOf(user, kind);
    if (old?.on_at) return;
    if (kind === "telegram" && !(await botName())) throw new AlertError("no-answer", "Telegram does not answer");
    let address = "", code = randomCode(24), asks = 0;
    if (kind === "ntfy") address = `${about.id}-${randomCode(24)}`;
    if (TYPED.includes(kind)) {
      address = typeof body.address === "string" ? body.address.trim() : "";
      const fits = kind === "mail" ? isMailAddress(address) : kind === "discord" ? isDiscordWebhook(address) : !!ways.webhook?.hosts.includes(webhookHost(address));
      if (!fits) throw new AlertError("address", kind === "mail" ? "not a mail address" : "not a webhook this server may call");
      asks = old?.asked_day === day ? old.asks : 0;
      // Someone else's address could be typed: few mails leave from here.
      if (asks >= MAILS_A_DAY) throw new AlertError("too-many", `at most ${MAILS_A_DAY} codes a day`);
      if (old?.code_at && at.getTime() - Date.parse(old.code_at) < MAIL_GAP * 60_000) throw new AlertError("wait", `a code left less than ${MAIL_GAP} minutes ago`);
      code = randomCode(6, "0123456789");
      asks++;
    }
    await db.run(
      `INSERT INTO alert_ways (user, kind, address, code, code_at, tries, asks, asked_day) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT (user, kind) DO UPDATE SET address = excluded.address, code = excluded.code, code_at = excluded.code_at, tries = 0, asks = excluded.asks, asked_day = excluded.asked_day`,
      [user, kind, address, code, at.toISOString(), asks, day],
    );
    if (TYPED.includes(kind) && (await deliver(kind, address, words.code(code))) !== "sent") {
      await stop(user, kind);
      throw new AlertError("no-answer", "the code did not leave");
    }
  }

  /** The person's proof: the code was read, « Start » was pressed, the topic is there. */
  async function confirm(user: string, body: Record<string, unknown>, words: AlertTexts) {
    const kind = kindOf(body.kind);
    const r = await rowOf(user, kind);
    if (r?.on_at) return;
    if (!r || !alive(r)) throw new AlertError("old", "asked too long ago: start again");
    if (TYPED.includes(kind)) {
      // Counted before it is read, and only under the limit: two answers at once cannot both pass the last try.
      const counted = await db.run("UPDATE alert_ways SET tries = tries + 1 WHERE user = ? AND kind = ? AND tries < ?", [user, kind, TRIES]);
      if (!counted.changes) throw new AlertError("tries", "too many tries: ask for another code");
      if (String(body.code ?? "").replace(/\s/g, "") !== r.code) throw new AlertError("code", "not the code that was sent");
      await turnOn(r);
    } else if (kind === "telegram") {
      await readStarts().catch(() => undefined);
      const seen = await rowOf(user, kind);
      if (!seen?.on_at) throw new AlertError("not-seen", "« Start » was not pressed yet");
      await deliver(kind, seen.address, words.test);
    } else {
      if ((await deliver(kind, r.address, words.test)) !== "sent") throw new AlertError("no-answer", "ntfy does not answer");
      await turnOn(r);
    }
  }

  async function send(user: string, words: AlertWords, only?: WayKind) {
    const sent: WayKind[] = [], failed: WayKind[] = [];
    for (const r of await db.all<Row>("SELECT * FROM alert_ways WHERE user = ? AND on_at IS NOT NULL ORDER BY kind", [user])) {
      if (!offered(r.kind) || (only && r.kind !== only)) continue;
      const how = await deliver(r.kind, r.address, words);
      if (how === "sent") sent.push(r.kind);
      else {
        failed.push(r.kind);
        if (how === "gone") await stop(user, r.kind);
        else onFailure(r.kind);
      }
    }
    return { sent, failed };
  }

  async function tell(user: string, message: PushMessage): Promise<AlertReport> {
    // (push throws when it is off on this server: the other ways still go)
    const [{ sent, failed }, pushed] = await Promise.all([send(user, { title: message.title, body: message.body ?? "" }), push ? push.notify(user, message).catch(() => null) : null]);
    return { sent, failed, push: pushed, reached: sent.length > 0 || (pushed?.sent ?? 0) > 0 };
  }

  const routes = new Hono();
  routes.get(ALERTS_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    const user = await userOf(c.req.raw);
    if (!user) return c.json({ ok: false, why: "no user: sign in" }, 401);
    return c.json({ ok: true, ways: await view(user) });
  });
  routes.post(`${ALERTS_PATH}/:verb{start|confirm|test|stop}`, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!pushWriteAllowed(c.req.raw)) return c.json({ ok: false, why: "a JSON body from this app's own page" }, 403);
    const user = await userOf(c.req.raw);
    if (!user) return c.json({ ok: false, why: "no user: sign in" }, 401);
    const raw = await c.req.text();
    let body: Record<string, unknown> = {};
    try {
      const v: unknown = raw.length <= MAX_BODY ? JSON.parse(raw) : null;
      if (v && typeof v === "object") body = v as Record<string, unknown>;
    } catch {
      // not JSON: no way is named, refused below
    }
    try {
      const verb = c.req.param("verb"), words = texts(c.req.raw);
      if (verb === "start") await start(user, body, words);
      else if (verb === "confirm") await confirm(user, body, words);
      else if (verb === "stop") await stop(user, kindOf(body.kind));
      else if (!(await send(user, words.test, kindOf(body.kind))).sent.length) throw new AlertError("no-answer", "the message did not leave");
      return c.json({ ok: true, ways: await view(user) });
    } catch (e) {
      if (e instanceof AlertError) return c.json({ ok: false, code: e.code, why: e.message }, 400);
      throw e;
    }
  });

  return {
    routes,
    tell,
    view,
    forget: async (user) => {
      await db.run("DELETE FROM alert_ways WHERE user = ?", [user]);
    },
  };
}
