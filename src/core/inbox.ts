// The mailbox of the alerts, as the sources that read it see it (sources/mail-alerts.ts): only the e-mails of the
// sites followed, of the last days. Reading it over IMAP is the host's (mail/inbox.ts).
export interface AlertMail {
  from: string;
  subject: string;
  /** When it was sent: an ISO instant. */
  at: string;
  html: string;
}

export interface Inbox {
  /** The e-mails of the last days whose sender holds this text (« leboncoin »), newest first. Throws a SourceError. */
  from(site: string): Promise<AlertMail[]>;
}
