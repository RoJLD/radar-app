// What a report built becomes: an e-mail when its follow asks for one, a notification on the user's devices. Each is
// optional on a host and neither ever stops the reports.
export interface MailMessage {
  subject: string;
  text: string;
  html: string;
}

export interface MailState {
  /** The only address the e-mails go to. */
  to: string | null;
  /** Passkey mode: the account whose reports go there. */
  account: string | null;
  /** What the host's environment lacks, by variable. */
  missing: string[];
}

export interface Mailer extends MailState {
  /** Null when the host cannot send. */
  send: ((m: MailMessage) => Promise<void>) | null;
}

export const NO_MAILER: Mailer = { to: null, account: null, missing: ["RADAR_SMTP_HOST"], send: null };

/** A report not sent is tried again 1 h, 3 h, 7 h… after it was built, this many times in all. */
export const MAIL_TRIES = 6;
export const mailDueAt = (builtAt: string, tries: number): number => Date.parse(builtAt) + (2 ** tries - 1) * 3_600_000;
