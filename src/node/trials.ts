// On the day the user chose, a notification on their devices asks whether what they tried worked: once, and not at
// night. Without notifications the page asks by itself (web/trials.js).
import type { PushMessage, PushReport } from "@hub/web-kit/push";
import type { TrialStore } from "../store/trials.ts";

const FROM_HOUR = 9;

export async function askTrials({ trials, notify, log, now = () => new Date() }: { trials: TrialStore; notify: ((userId: string, m: PushMessage) => Promise<PushReport>) | null; log: (line: string) => void; now?: () => Date }): Promise<void> {
  if (!notify || now().getHours() < FROM_HOUR) return;
  for (const { userId, trial } of await trials.toAsk()) {
    await trials.asked(trial.id); // before it is sent: a crash never asks for ever
    try {
      await notify(userId, { title: "Ton essai a-t-il marché ?", body: trial.title, url: "/?v=fil", tag: `trial-${trial.id}` });
    } catch (e) {
      log(`radar: a trial's notification failed: ${(e as Error).message}`);
    }
  }
}
