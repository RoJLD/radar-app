// @hub/web-kit/reminders: one message a day to each person, at the hour they chose, when there is something to say
// (hub-apps ADR-2026-12-25-kit-reminders): the job Maison wrote and Plantes copied. The app keeps its own tables and says
// what is due; this holds the rest: whose hour has come in their time zone, a day handled once, the devices that are
// gone, a pass where everything failed tried again at the next one, never two passes at once.
//
//   const reminders = createReminders({
//     name: "garden", members: () => store.reminderMembers(), message: (m, today) => store.wordsFor(m, today),
//     handled: (m, today) => store.reminded(m, today), send: nodeSender(keys.vapid),
//     devices: { of: (user) => store.devices(user), answered: (d, gone) => store.answered(d.id, gone) },
//   });
//   const stop = reminders.start();          // a pass now, then every 15 minutes
//
// No table of its own: an app that takes it moves no subscription. No Node import here: a Workers bundle takes this file.
import type { Alerts } from "../alerts/index.ts";
import type { PushMessage, PushSend, PushTarget } from "../push/index.ts";

/** Every 15 minutes: a reminder set for 08:00 goes out by 08:15. */
export const EVERY_MS = 15 * 60 * 1000;

/** A person who may be reminded: their zone, their hour (HH:MM), and the day last handled (YYYY-MM-DD). */
export interface ReminderMember {
  userId: string;
  timeZone: string;
  reminderTime: string;
  lastReminded: string | null;
}

export interface ReminderReport {
  /** people whose day was handled by this pass */
  members: number;
  sent: number;
  /** devices forgotten: their push service answered 404 or 410 */
  dropped: number;
  /** sends that failed otherwise (the network, a 5xx): tried again at the next pass */
  failed: number;
}

export interface RemindersOptions<M extends ReminderMember, D extends PushTarget> {
  /** The app's name, in its log lines. */
  name: string;
  /** Everyone with a way to be told: a device, or one of `alerts`' ways. */
  members(): Promise<M[]>;
  /** What to say to this person today; null when there is nothing. */
  message(member: M, today: string): Promise<PushMessage | null>;
  /** Keeps the day as handled: sent, or nothing to say. */
  handled(member: M, today: string): Promise<void>;
  /** The app's own devices: a person's, and what became of a send (`gone`: forget it; else it was delivered). */
  devices: { of(userId: string): Promise<D[]>; answered(device: D, gone: boolean): Promise<void> };
  /** The browser notifications' sender (nodeSender); null: only the other ways go. */
  send: PushSend | null;
  /** The other ways a person turned on: ntfy, Telegram, a mail. */
  alerts?: Pick<Alerts, "tell"> | undefined;
  now?: (() => Date) | undefined;
  log?: ((line: string) => void) | undefined;
}

export interface Reminders {
  /** One pass, for a host's own scheduler. */
  run(): Promise<ReminderReport>;
  /** A message now to a person's devices, whatever their hour: the page's « Envoyer un essai ». */
  toDevices(userId: string, message: PushMessage): Promise<ReminderReport>;
  /** A pass now, then every `everyMs`; never two at once. Answers the stop. */
  start(everyMs?: number): () => void;
}

const parts = (locale: string, now: Date, options: Intl.DateTimeFormatOptions) => {
  const all = new Intl.DateTimeFormat(locale, options).formatToParts(now);
  return (type: string) => all.find((p) => p.type === type)?.value ?? "00";
};

/** The local time `HH:MM` (24 h) in a time zone. */
export function timeIn(timeZone: string, now = new Date()): string {
  const get = parts("en-GB", now, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${get("hour")}:${get("minute")}`;
}

/** The day it is in a time zone, `YYYY-MM-DD`. */
export function dayIn(timeZone: string, now = new Date()): string {
  const get = parts("en-CA", now, { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Whether a person's reminder is due: their hour has come today, and today was not handled yet. A computer switched on
 * after the hour still sends it, once.
 */
export function reminderDue({ reminderTime, lastReminded, today, time }: { reminderTime: string; lastReminded: string | null; today: string; time: string }): boolean {
  return time >= reminderTime && lastReminded !== today;
}

export function createReminders<M extends ReminderMember, D extends PushTarget>(o: RemindersOptions<M, D>): Reminders {
  const clock = o.now ?? (() => new Date());
  const say = (line: string) => o.log?.(`${o.name} reminders: ${line}`);
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const empty = (): ReminderReport => ({ members: 0, sent: 0, dropped: 0, failed: 0 });

  async function toDevices(userId: string, message: PushMessage): Promise<ReminderReport> {
    const report = empty();
    if (!o.send) return report;
    for (const d of await o.devices.of(userId)) {
      try {
        const status = await o.send(d, JSON.stringify(message));
        const gone = status === 404 || status === 410;
        if (gone || (status >= 200 && status < 300)) {
          await o.devices.answered(d, gone);
          report[gone ? "dropped" : "sent"]++;
          continue;
        }
        say(`push service answered ${status}`);
      } catch (e) {
        say(`send failed (${why(e)})`);
      }
      report.failed++;
    }
    return report;
  }

  /** One person's turn in a pass, counted in `report`. */
  async function remind(m: M, now: Date, report: ReminderReport): Promise<void> {
    const today = dayIn(m.timeZone, now);
    if (!reminderDue({ reminderTime: m.reminderTime, lastReminded: m.lastReminded, today, time: timeIn(m.timeZone, now) })) return;
    const message = await o.message(m, today);
    if (message) {
      const devices = await toDevices(m.userId, message);
      const others = await o.alerts?.tell(m.userId, message);
      const sent = devices.sent + (others?.sent.length ?? 0), failed = devices.failed + (others?.failed.length ?? 0);
      report.sent += sent;
      report.dropped += devices.dropped;
      report.failed += failed;
      // Nobody got it, and something may work later: the day stays open for the next pass.
      if (failed && !sent && !others?.reached) return;
    }
    await o.handled(m, today);
    report.members++;
  }

  async function run(): Promise<ReminderReport> {
    const now = clock(), report = empty();
    for (const m of await o.members()) {
      try {
        await remind(m, now, report);
      } catch (e) {
        // A person's own data (a zone nobody knows, a plan that does not read) never keeps the next ones from theirs.
        report.failed++;
        say(`one person skipped (${why(e)})`);
      }
    }
    return report;
  }

  return {
    run,
    toDevices,
    start(everyMs = EVERY_MS) {
      let running = false;
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          const r = await run();
          if (r.members || r.failed) say(`${r.members} member(s), ${r.sent} sent, ${r.dropped} forgotten, ${r.failed} failed`);
        } catch (e) {
          say(`pass failed (${why(e)})`);
        } finally {
          running = false;
        }
      };
      void tick();
      const timer = setInterval(() => void tick(), everyMs);
      // On Node, the timer does not hold the process.
      (timer as { unref?: () => void }).unref?.();
      return () => clearInterval(timer);
    },
  };
}
