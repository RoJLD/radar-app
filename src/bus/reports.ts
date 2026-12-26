// A report that is ready, told to the hub's notification centre (hub-apps ADR-2026-12-25-notification-centre): the
// event hub/radar/rapport_pret, contract 1. The centre decides where it is shown; Radar's own notifications stay.
import { reportTitle } from "../core/report-html.ts";
import type { Report } from "../core/report.ts";
import type { KitBus } from "./hub.ts";

export const REPORT_READY = "rapport_pret";

/** Tells the bus of one account's reports, the one whose agenda is published; null when there is nobody to tell. */
export function reportTeller(bus: KitBus, account: { userId: string } | { why: string }): ((userId: string, report: Report) => Promise<void>) | null {
  if (!bus.enabled || "why" in account) return null;
  return async (userId, report) => {
    if (userId !== account.userId) return;
    // While the broker is away the event is not kept: the report itself waits in Radar.
    if (!bus.connected) return;
    await bus.publish(REPORT_READY, { id: report.id, titre: reportTitle(report), retenus: report.content.found });
  };
}
