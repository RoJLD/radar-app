// What Radar does by itself while its server runs: the sources due are read, then the reports of the periods that
// ended are built. A turn every ten minutes, and one soon after a write (a source added is read at once). A turn that
// lasts makes the next one wait.
export interface Routine {
  /** Asks for a turn soon; several asks at once make one. */
  poke(): void;
  stop(): void;
}

export const EVERY_MS = 10 * 60_000;
const SOON_MS = 2_000;

export function startRoutine({ turn, log, everyMs = EVERY_MS, soonMs = SOON_MS }: { turn: () => Promise<void>; log: (line: string) => void; everyMs?: number; soonMs?: number }): Routine {
  let running = false;
  let again = false;
  let soon: ReturnType<typeof setTimeout> | null = null;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await turn();
    } catch (e) {
      log(`radar: the routine failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
    }
    if (again) {
      again = false;
      poke();
    }
  };
  const poke = () => {
    soon ??= setTimeout(() => {
      soon = null;
      void run();
    }, soonMs);
  };
  const timer = setInterval(() => void run(), everyMs);
  poke();
  return {
    poke,
    stop() {
      clearInterval(timer);
      if (soon) clearTimeout(soon);
      soon = null;
    },
  };
}
