// The mailbox of the alerts, as the sources that read it see it (sources/mail-alerts.ts): only the e-mails of the
// sites followed, of the last days. Reading it over IMAP is the host's (mail/inbox.ts).
/** The sites whose alerts are read, by the id of their source. */
export const ALERT_SITES = ["leboncoin", "dealabs", "idealo"] as const;
export type AlertSite = (typeof ALERT_SITES)[number];
/** The same, for a query: `source IN (…)`. */
export const ALERT_SITES_SQL = ALERT_SITES.map((s) => `'${s}'`).join(", ");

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
