// The reports' way out, once built: a notification for each new one, then the e-mails due, the failed ones tried again
// later (core/delivery.ts).
import type { PushMessage, PushReport } from "@hub/web-kit/push";
import type { Mailer } from "../core/delivery.ts";
import { reportHtml, reportText, reportTitle } from "../core/report-html.ts";
import type { Report, ReportContent } from "../core/report.ts";
import type { TrialIdea } from "../core/trials.ts";
import type { Summarise } from "../core/report-summary.ts";
import type { ReportStore } from "../store/reports.ts";

export interface DeliverDeps {
  reports: ReportStore;
  mailer: Mailer;
  /** Whether a user's reports may go to the host's address (passkey mode: one account's only). */
  mayMail: (userId: string) => boolean;
  /** Null when the host has no push. */
  notify: ((userId: string, m: PushMessage) => Promise<PushReport>) | null;
  /** Tells the hub's notification centre of a report (src/bus/reports.ts); null without the bus. */
  tell?: ((userId: string, report: Report) => Promise<void>) | null;
  /** The AI's opening lines; none: the host offers none. */
  summarise?: Summarise;
  /** The thing to try, worded by the AI; null when it finds none. */
  suggestTrial?: (userId: string, content: ReportContent) => Promise<TrialIdea | null>;
  log: (line: string) => void;
}

/** Builds the reports due and delivers them; how many were built. */
export async function buildAndDeliver({ reports, mailer, mayMail, notify, tell, summarise, suggestTrial, log }: DeliverDeps): Promise<number> {
  const built = await reports.buildDue();
  for (const { userId, report, settings } of built) {
    if (settings.summary) {
      let whole = report;
      try {
        const text = await summarise?.(userId, whole.content);
        if (text) whole = await reports.addSummary(whole, text);
      } catch (e) {
        log(`radar: a report's summary failed, the report goes without: ${(e as Error).message}`);
      }
      try {
        const trial = await suggestTrial?.(userId, whole.content);
        if (trial) await reports.addTrial(whole, trial);
      } catch (e) {
        log(`radar: a report's trial was not worded: ${(e as Error).message}`);
      }
    }
    if (!settings.notify) continue;
    try {
      await tell?.(userId, report);
    } catch (e) {
      log(`radar: the hub was not told of a report: ${(e as Error).message}`);
    }
    if (!notify) continue;
    try {
      const n = report.content.found;
      await notify(userId, { title: reportTitle(report), body: n ? `Ton rapport est prêt : ${n} contenu${n > 1 ? "s" : ""} retenu${n > 1 ? "s" : ""}.` : "Rien de nouveau cette fois.", url: "/?v=rapports", tag: `report-${report.id}` });
    } catch (e) {
      log(`radar: a report's notification failed: ${(e as Error).message}`);
    }
  }
  if (!mailer.send) return built.length;
  for (const { userId, report } of await reports.mailDue()) {
    if (!mayMail(userId)) continue;
    await reports.mailTried(report.id);
    try {
      await mailer.send({ subject: reportTitle(report), text: reportText(report), html: reportHtml(report) });
      await reports.mailEnded(report.id, null);
    } catch (e) {
      await reports.mailEnded(report.id, (e as Error).message);
      log(`radar: a report's e-mail failed: ${(e as Error).message}`);
    }
  }
  return built.length;
}
