// The reports by e-mail, through the mailbox the host's environment names, to one address and never another: the API
// takes no address. Node only (SMTP).
//
//   RADAR_SMTP_HOST      the mailbox's SMTP server (smtp.gmail.com)
//   RADAR_SMTP_PORT      465 (default, TLS) or 587 (STARTTLS, required)
//   RADAR_SMTP_USER      the mailbox's address, which the e-mails come from
//   RADAR_SMTP_PASSWORD  its password for applications (a secret, never in git nor shown)
//   RADAR_MAIL_TO        where they go (default: the mailbox itself)
//   RADAR_MAIL_ACCOUNT   passkey mode only: the account whose reports go there
import nodemailer from "nodemailer";
import type { MailState, Mailer } from "../core/delivery.ts";

const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost"]);

export type MailEnv = Partial<Record<"RADAR_SMTP_HOST" | "RADAR_SMTP_PORT" | "RADAR_SMTP_USER" | "RADAR_SMTP_PASSWORD" | "RADAR_MAIL_TO" | "RADAR_MAIL_ACCOUNT", string>>;

/** The mailer the environment describes; without a sender, `missing` says what to set. Never throws. */
export function mailerFrom(env: MailEnv): Mailer {
  const get = (k: keyof MailEnv) => env[k]?.trim() || null;
  const [host, user, pass] = [get("RADAR_SMTP_HOST"), get("RADAR_SMTP_USER"), get("RADAR_SMTP_PASSWORD")];
  const port = Number(get("RADAR_SMTP_PORT") ?? 465);
  const to = get("RADAR_MAIL_TO") ?? user;
  const missing: string[] = [];
  if (!host) missing.push("RADAR_SMTP_HOST");
  if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push("RADAR_SMTP_PORT (a port)");
  if (!user) missing.push("RADAR_SMTP_USER");
  else if (!ADDRESS.test(user)) missing.push("RADAR_SMTP_USER (an address)");
  if (!pass) missing.push("RADAR_SMTP_PASSWORD");
  if (to && to !== user && !ADDRESS.test(to)) missing.push("RADAR_MAIL_TO (one address)");
  const state: MailState = { to, account: get("RADAR_MAIL_ACCOUNT"), missing };
  if (missing.length) return { ...state, send: null };
  const transport = nodemailer.createTransport({
    host: host!,
    port,
    secure: port === 465,
    requireTLS: port !== 465 && !LOOPBACK.has(host!),
    auth: { user: user!, pass: pass! },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return {
    ...state,
    async send(m) {
      await transport.sendMail({ from: { name: "Radar", address: user! }, to: to!, subject: m.subject, text: m.text, html: m.html });
    },
  };
}
