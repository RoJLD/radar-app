// One mail, on node:tls alone (hub-apps ADR-2026-12-25-kit-alerts-and-ai-choice), from Coulisses: a login, a subject and a few lines of text. The mailbox takes
// TLS from the first byte (port 465) or right after the hello (STARTTLS, port 587); nothing is said in clear, ever. Both
// are tried. An error says which kind of trouble it is, and never holds the password.
import { connect as plain, type Socket } from "node:net";
import { connect as secure, type ConnectionOptions } from "node:tls";
import type { AlertWords as Message } from "./index.ts";

/** `name`: who the mail says it is from, the app. */
export interface Mailbox { host: string; user: string; password: string; from?: string; name?: string }
/** `host`: no such server; `reach`: nobody answers there; `secure`: no safe line; `login`: name or password refused; `sender`, `refused`: the mail itself. */
export type MailTrouble = "host" | "reach" | "secure" | "login" | "sender" | "refused";
export class MailError extends Error {
  readonly why: MailTrouble;
  constructor(why: MailTrouble, message: string) { super(message); this.why = why; }
}

/** Where a mailbox listens. `direct`: TLS from the first byte. */
export interface Door { port: number; direct: boolean }
const DOORS: readonly Door[] = [{ port: 465, direct: true }, { port: 587, direct: false }];

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+$/;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
/** A header's words (RFC 2047), in pieces of 45 bytes at most, never cutting a letter. */
export const headerText = (s: string) => {
  const parts: string[] = [];
  let part = "";
  for (const letter of s.replace(/[\r\n]+/g, " ")) {
    if (Buffer.byteLength(part + letter) > 45) { parts.push(part); part = ""; }
    part += letter;
  }
  return [...parts, part].map((p) => `=?UTF-8?B?${b64(p)}?=`).join("\r\n ");
};

const once = (box: Mailbox, { port, direct }: Door, from: string, to: string, message: Message, tls: ConnectionOptions): Promise<void> => new Promise((resolve, reject) => {
  const options = { host: box.host, servername: box.host, ...tls };
  interface Step { say: string | null; want: number; no: MailTrouble; upgrade?: boolean }
  const hello: Step = { say: "EHLO app.local", want: 250, no: "refused" };
  const steps: Step[] = [
    { say: null, want: 220, no: "reach" },
    ...(direct ? [] : [hello, { say: "STARTTLS", want: 220, no: "secure", upgrade: true } satisfies Step]),
    hello, { say: "AUTH LOGIN", want: 334, no: "login" }, { say: b64(box.user), want: 334, no: "login" }, { say: b64(box.password), want: 235, no: "login" },
    { say: `MAIL FROM:<${from}>`, want: 250, no: "sender" }, { say: `RCPT TO:<${to}>`, want: 250, no: "refused" }, { say: "DATA", want: 354, no: "refused" },
    { say: [`From: ${box.name ? `${headerText(box.name)} ` : ""}<${from}>`, `To: <${to}>`, `Subject: ${headerText(message.title)}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
      `Message-ID: <${crypto.randomUUID()}@${from.split("@")[1]}>`, "Auto-Submitted: auto-generated", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64",
      // Base64 has no line that starts with a dot: nothing to double.
      "", ...(b64(message.body).match(/.{1,76}/g) ?? [""]), "."].join("\r\n"), want: 250, no: "refused" },
  ];
  let at = 0, buffer = "", done = false, socket: Socket;
  const end = (e?: MailError) => { if (done) return; done = true; clearTimeout(timer); socket.destroy(); if (e) reject(e); else resolve(); };
  const timer = setTimeout(() => end(new MailError("reach", "the mailbox does not answer")), 12_000);
  const hear = (text: string) => {
    buffer += text;
    for (let cut; !done && (cut = buffer.indexOf("\r\n")) >= 0;) {
      const line = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      // « 250-… » announces more lines; « 250 … » ends the answer.
      if (!/^\d{3}( |$)/.test(line)) continue;
      const step = steps[at];
      if (Number(line.slice(0, 3)) !== step?.want) { end(new MailError(step?.no ?? "refused", `the mailbox refused at step ${at} (${line.slice(0, 3)})`)); return; }
      const next = steps[++at];
      if (!next) { socket.write("QUIT\r\n"); end(); return; }
      if (step.upgrade) {
        // What came before the safe line is worth nothing: it could be someone else's.
        buffer = "";
        const bare = socket;
        bare.removeAllListeners("data"); bare.removeAllListeners("close");
        socket = listen(secure({ ...options, socket: bare }, () => { socket.write(`${next.say}\r\n`); }));
        return;
      }
      socket.write(`${next.say}\r\n`);
    }
  };
  const listen = (s: Socket) => {
    s.setEncoding("utf8");
    s.on("data", hear);
    s.on("error", (e: NodeJS.ErrnoException) => {
      const code = e.code ?? "tls";
      const why = code === "ENOTFOUND" || code === "EAI_AGAIN" ? "host" : /^(ECONN|EHOST|ENET|ETIMEDOUT|EPIPE)/.test(code) ? "reach" : "secure";
      end(new MailError(why, `the mailbox cannot be reached (${code})`));
    });
    s.on("close", () => end(new MailError("reach", "the mailbox hung up")));
    return s;
  };
  socket = listen(direct ? secure({ ...options, port }) : plain({ host: box.host, port }));
});

/** A sender for this mailbox. `tls`: the trials' own certificate; `doors`: the trials' own ports. */
export const mailer = (box: Mailbox, tls: ConnectionOptions = {}, doors: readonly Door[] = DOORS) => {
  const from = box.from || box.user;
  if (!box.host || !box.user || !box.password || !ADDRESS.test(from)) throw new Error("a mailbox needs host, user, password, and from when the user is not an address");
  let good: Door | null = null;
  return async (to: string, message: Message): Promise<void> => {
    if (!ADDRESS.test(to)) throw new MailError("refused", "not an address");
    if (good) return once(box, good, from, to, message, tls);
    for (const door of doors) {
      try { await once(box, door, from, to, message, tls); good = door; return; } catch (e) {
        // Only a closed door leads to the other one: a refusal is an answer.
        if (door === doors.at(-1) || !(e instanceof MailError) || (e.why !== "reach" && e.why !== "secure")) throw e;
      }
    }
  };
};
