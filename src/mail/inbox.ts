// The mailbox where the sites' alerts arrive, read over IMAP. Best a mailbox made for them alone: its password opens
// nothing else. Radar asks the server for the e-mails of one sender, of the last days, and downloads only those; the
// folder is opened read-only, so nothing is marked read, moved or deleted. Node only.
//
//   RADAR_INBOX_HOST      the mailbox's IMAP server (imap.gmail.com)
//   RADAR_INBOX_PORT      993 (default, TLS)
//   RADAR_INBOX_USER      the mailbox's address
//   RADAR_INBOX_PASSWORD  its password for applications (a secret, never in git nor shown)
//   RADAR_INBOX_FOLDER    the one folder read, or the Gmail label (default INBOX)
import { ImapFlow } from "imapflow";
import PostalMime from "postal-mime";
import type { AlertMail, Inbox } from "../core/inbox.ts";
import { SourceError } from "../core/sources.ts";

export type InboxEnv = Partial<Record<"RADAR_INBOX_HOST" | "RADAR_INBOX_PORT" | "RADAR_INBOX_USER" | "RADAR_INBOX_PASSWORD" | "RADAR_INBOX_FOLDER", string>>;

const LOOPBACK = new Set(["127.0.0.1", "localhost"]);
const DAYS = 7;
const MAX_MAILS = 60;
const MAX_BYTES = 2 * 1024 * 1024;
/** Several follows read the same e-mails in one turn: one connection serves them, and a refusal is not asked again. */
const KEEP_MS = 2 * 60_000;
const TIMEOUT_MS = 20_000;

export interface InboxState extends Inbox {
  /** What to set before the mailbox can be read; empty when it can. */
  missing: string[];
}

/** The mailbox the environment describes. Never throws: reading it says what is missing. */
export function inboxFrom(env: InboxEnv, now: () => Date = () => new Date()): InboxState {
  const get = (k: keyof InboxEnv) => env[k]?.trim() || null;
  const [host, user, pass] = [get("RADAR_INBOX_HOST"), get("RADAR_INBOX_USER"), get("RADAR_INBOX_PASSWORD")];
  const port = Number(get("RADAR_INBOX_PORT") ?? 993);
  const folder = get("RADAR_INBOX_FOLDER") ?? "INBOX";
  const missing: string[] = [];
  if (!host) missing.push("RADAR_INBOX_HOST");
  if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push("RADAR_INBOX_PORT (a port)");
  if (!user) missing.push("RADAR_INBOX_USER");
  if (!pass) missing.push("RADAR_INBOX_PASSWORD");

  const kept = new Map<string, { at: number; mails: Promise<AlertMail[]> }>();
  const read = async (site: string): Promise<AlertMail[]> => {
    if (missing.length) throw new SourceError("la boîte des alertes n’est pas branchée : sur le PC de Radar, ouvre « Branchements » dans l’onglet Digest");
    const client = new ImapFlow({ host: host!, port, secure: !LOOPBACK.has(host!) || port === 993, auth: { user: user!, pass: pass! }, logger: false, connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: 2 * TIMEOUT_MS });
    client.on("error", () => {}); // the call under way fails with it
    try {
      await client.connect();
      await client.mailboxOpen(folder, { readOnly: true });
      const since = new Date(now().getTime() - DAYS * 86_400_000);
      const uids = (await client.search({ from: site, since }, { uid: true })) || [];
      const mails: AlertMail[] = [];
      if (uids.length) {
        for await (const m of client.fetch(uids.slice(-MAX_MAILS), { uid: true, internalDate: true, source: { start: 0, maxLength: MAX_BYTES } }, { uid: true })) {
          if (!m.source) continue;
          const mail = await PostalMime.parse(m.source);
          const at = new Date(mail.date ?? m.internalDate ?? now());
          mails.push({ from: mail.from?.address ?? "", subject: mail.subject ?? "", at: (Number.isNaN(at.getTime()) ? now() : at).toISOString(), html: mail.html ?? "" });
        }
      }
      return mails.sort((a, b) => b.at.localeCompare(a.at));
    } catch (e) {
      // the server's own words may hold the address: only what to do is said
      const refused = (e as { authenticationFailed?: boolean }).authenticationFailed;
      throw new SourceError(refused ? "la boîte des alertes refuse le mot de passe : retape-le dans « Branchements », onglet Digest, sur le PC de Radar" : "la boîte des alertes ne répond pas, ou son dossier n’existe pas");
    } finally {
      client.close();
    }
  };
  return {
    missing,
    from(site) {
      const had = kept.get(site);
      if (had && now().getTime() - had.at < KEEP_MS) return had.mails;
      const mails = read(site);
      mails.catch(() => {}); // told to each who asks
      kept.set(site, { at: now().getTime(), mails });
      return mails;
    },
  };
}
