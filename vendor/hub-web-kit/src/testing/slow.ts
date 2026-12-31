// The probe's pass on a slow server (./probe.ts, request key slow_ms; probeApp's `slow`): what someone types must be saved
// though the server has not answered the change before it. The typing pass (./typing.ts) looks at the page; this one
// loads it again and looks at what is kept.
//
// The same gestures are played twice: in a hurry on a server that takes its time over each change, and calmly on one that
// answers at once. What the calm gestures leave saved, or shown, and the hurried ones do not, is lost. So the app says
// nothing of what it saves: a form's field, a filter and a button that rightly changes a value are the same both ways.
// A loss is said once seen in three hurried runs and in none of three calm ones, mixed. One that cannot be played again (its
// button works once) is said as such (once), for a field that saves by itself: a form's text may go with such a button.
//
// First the fields alone, one after the other. Then, for each distinct button of the page, two orders: the fields filled then
// the button at once, the button then the fields at once. With `leaves`, also: the fields filled, then the page closed at once; one that asks before it is left
// (beforeunload) loses nothing.
//
// The server takes slow_ms over a change, a third of it over the next: two sent together arrive in the other order, as on
// two connections of a phone. A page that sends one change after the other sees no difference.
//
// A hurried run proves something only while its gestures go faster than the answers. On a busy machine, or in a page slow to
// take each change, they do not: the server then takes longer, as long as they need, and the run is played again.
//
//   row.slow { fields, clicked, lost: [{ button, order, fields: [name], shown?, once? }], skipped, untried?, partial? }
//     shown: these were never to be saved by themselves (a form being filled); they went from the page.
//
// Not seen: what the app keeps on the device alone (each load is a first visit), and a word typed that its field has not
// said yet (a redraw under the hand: the typing pass, and ../client/typed.js).
import { fillAll, pick, reachable, readKept, valuesNow, type Filled, type Sent } from "./typing.ts";

export type Order = "typed" | "before" | "after" | "leaves";
export interface Slow {
  fields: number;
  clicked: number;
  lost: { button: string; order: Order; fields: string[]; shown?: true; once?: true }[];
  skipped: string[];
  untried?: string[];
  /** Not even its fields alone could be tried, or never calmly, or what `leaves` asks. */
  still?: true;
  partial?: string;
}
interface Pass {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ev: (expression: string) => Promise<any>;
  load: () => Promise<unknown>;
  rest: () => Promise<unknown>;
  /** The page left at once, for an empty one. True when it asked first. */
  leave: () => Promise<boolean>;
  /** Clicks unit 0 at once, waiting for nothing; false when it could not be clicked. */
  hit: () => Promise<boolean>;
  /** After a click: this page still, loaded again or not; false when it is another one. */
  here: () => Promise<boolean>;
  sent: (Sent & { done?: boolean })[];
  /** How long the server takes over a change from now on; 0 answers at once. */
  slow: (ms: number) => Promise<unknown>;
  slowMs: number;
  scope: string | undefined;
  resets: readonly string[] | undefined;
  leaves: boolean;
  budgetMs: number;
  onStart?: (found: Slow) => void;
}
interface Button { action: string; text: string; path: string; givesUp: boolean }
/** One field after a run: found again once the page is loaded anew, and on the page just before. */
interface Fate { name: string; stored: boolean; shown: boolean }
type Run = Map<string, Fate>;

/** Nothing sent, nothing waited for during this long: the page has said all it had to. */
const SILENT_MS = 800;
/** The longest wait for the answers of one run. */
const ANSWERS_MS = 30_000;
/** Between two fields filled calmly: on a server that answers at once, each is saved and drawn before the next, a busy machine apart. */
const CALM_MS = 300;
/** Two fields and a click must end before the shortest answer, a third of the delay. */
const ENOUGH = 3 * 3;
/** The longest delay the server is given for slow gestures. */
const LONGEST_MS = 5000;
// Never the same text twice, from one page to the next either: what another page saved, shown in a list here, would count as saved.
let round = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The fields that the calm runs keep and the hurried ones lose, `shown` for those that no run saves. */
export function lostBetween(hurried: readonly Run[], calm: readonly Run[]): { stored: string[]; shown: string[] } {
  const out = { stored: new Set<string>(), shown: new Set<string>() };
  for (const [key, first] of hurried[0] ?? []) {
    const slow = hurried.map((r) => r.get(key)), quiet = calm.map((r) => r.get(key));
    if (!quiet.length || !slow.every((f) => f) || !quiet.every((f) => f)) continue; // a field one of the runs had not
    if (quiet.every((f) => f!.stored)) { if (slow.every((f) => !f!.stored)) out.stored.add(first.name); }
    else if (quiet.every((f) => f!.stored || f!.shown) && slow.every((f) => !f!.stored && !f!.shown)) out.shown.add(first.name);
  }
  return { stored: [...out.stored], shown: [...out.shown] };
}

export async function slowPass({ ev, load, rest, leave, hit, here, sent, slow, slowMs, scope, resets, leaves, budgetMs, onStart }: Pass): Promise<Slow> {
  const started = Date.now();
  const { fields, buttons }: { fields: number; buttons: Button[] } = await ev(reachable(scope, resets));
  const out: Slow = { fields, clicked: 0, lost: [], skipped: buttons.filter((b) => b.givesUp).map((b) => b.text) };
  onStart?.(out);
  if (!fields) return out;

  /** Waits until the page has nothing left to send for `silentMs`. False when an answer never came. */
  const quiet = async (silentMs = SILENT_MS) => {
    const over = Math.min(Date.now() + ANSWERS_MS, started + budgetMs + 5000);
    let last = Date.now(), seen = sent.length;
    while (Date.now() < over) {
      const waiting = sent.some((q) => q.done === false);
      if (waiting || sent.length !== seen) { last = Date.now(); seen = sent.length; }
      else if (Date.now() - last > silentMs) return true;
      await sleep(50);
    }
    return false;
  };
  const read = async (typed: readonly Filled[]): Promise<boolean[]> => (await ev(readKept(scope, typed)).catch(() => null)) ?? typed.map(() => false);
  let sentAny = false, delay = slowMs, gesture = 0; // gesture: how long each one took in the last run
  /** One run, played again when its gestures were too slow for the delay; the first one stands when it cannot be. */
  const run = async (button: Button | null, order: Order, hurried: boolean): Promise<Run | null> => {
    const first = await play(button, order, hurried);
    if (!first || !hurried || gesture * ENOUGH <= delay || delay >= LONGEST_MS) return first;
    delay = Math.min(LONGEST_MS, Math.ceil(gesture * ENOUGH * 2));
    const sentFirst = sentAny, again = await play(button, order, true);
    if (!again) sentAny = sentFirst;
    return again ?? first;
  };
  /** The gestures of one run, once: null when its gestures could not be made, or its page not be read again. */
  const play = async (button: Button | null, order: Order, hurried: boolean): Promise<Run | null> => {
    await slow(0);
    await load();
    const drawn = new Map<string, string | boolean>(await ev(valuesNow(scope)));
    sent.length = 0;
    await slow(hurried ? delay : 0);
    const fill = async (): Promise<Filled[]> => { await ev(fillAll(scope, round++, hurried ? undefined : CALM_MS)); if (!hurried) { await quiet(); await rest(); } const typed = await ev("window.__hubTyped"); if (!typed) throw new Error("another page"); return typed; };
    const click = async () => (await ev(pick(scope, button!.action, button!.path))) && (await hit());
    let typed: Filled[] = [], began = Date.now(), took = 0;
    try {
      if (order !== "after") typed = await fill(); // (typed, before, leaves)
      if (button && !(await click())) return null;
      took = Date.now() - began;
      if (order === "after") { if (!hurried) { await quiet(); await rest(); } if (!(await here())) return null; began = Date.now(); typed = await fill(); took += Date.now() - began; }
    } catch { return null; } // another document came under the gestures
    gesture = took / Math.max(1, typed.length + (button ? 1 : 0));
    let shown = typed.map(() => false);
    if (order === "leaves" && hurried) { if (await leave()) return new Map(); await sleep(delay + SILENT_MS); } // asked first: someone stays
    else {
      // as long as the calm run waits in all: a page that saves a second after the last letter is not lost for that
      if (!(await quiet(hurried ? (order === "after" ? 3 : 2) * SILENT_MS + 500 : SILENT_MS))) return null;
      if (await here()) { await rest().catch(() => undefined); shown = await read(typed); }
    }
    sentAny = sent.length > 0;
    await slow(0);
    try { await load(); } catch { return null; } // the record its steps open is gone: nothing to read
    const stored = await read(typed);
    // a value that the page held before anyone typed it proves nothing (a choice of two, in another record's form)
    return new Map(typed.map((t, i) => [JSON.stringify([t.name, t.near, t.nth]), { name: t.name, stored: stored[i]!, shown: shown[i]!, v: t.v }] as const).filter(([key, f]) => drawn.get(key) !== f.v));
  };

  const untried: string[] = [];
  const known = new Set<string>(); // lost with no click at all: said once, not at each button
  /** The six runs of one order, the last five only when the first one lost something. False when it could not be made. */
  const tryOne = async (b: Button | null, order: Order, alone: Run | null): Promise<boolean> => {
    const first = await run(b, order, true);
    if (!first) return false;
    if (!first.size) return order === "leaves"; // (the page asked first), or no field was filled
    // Still on the page and not kept: a form's field, unless it saves by itself or something was sent. A page closed takes its
    // forms' text with it at any speed: only what saves by itself counts then.
    const doubt = [...first].filter(([key, f]) => !f.stored && !known.has(f.name) && (alone?.get(key)?.stored || (order !== "leaves" && (!f.shown || sentAny || !alone))));
    if (!doubt.length) return true;
    const hurried = [first], calm: Run[] = [];
    let found = { stored: [] as string[], shown: [] as string[] };
    for (const hurry of [false, false, true, false, true]) {
      const next = await run(b, order, hurry);
      if (!next) {
        // Not kept though it saves by itself: said, for want of a second look. A form's text that goes with a button that
        // works once is how a form ends.
        const fields = [...new Set(doubt.filter(([key]) => alone?.get(key)?.stored).map(([, f]) => f.name))].filter((n) => !calm.length || found.stored.includes(n));
        if (fields.length) out.lost.push({ button: b?.text ?? "", order, fields, once: true });
        return !!alone; // never played calmly, not even the fields alone (a page that loads again after each save): nothing was compared
      }
      (hurry ? hurried : calm).push(next);
      found = lostBetween(hurried, calm);
      for (const kind of ["stored", "shown"] as const) found[kind] = found[kind].filter((n) => !known.has(n) && (kind === "stored" || order !== "leaves"));
      if (!found.stored.length && !found.shown.length) return true;
    }
    if (found.stored.length) out.lost.push({ button: b?.text ?? "", order, fields: found.stored });
    if (found.shown.length) out.lost.push({ button: b?.text ?? "", order, fields: found.shown, shown: true });
    return true;
  };
  let at = "";
  try {
    // what each field saves by itself: those of a form save nothing, and are not to be tried calmly at each button
    const alone = await run(null, "typed", false);
    if (!(await tryOne(null, "typed", alone)) && !alone) out.still = true;
    for (const l of out.lost) for (const name of l.fields) known.add(name);
    if (leaves && alone) await tryOne(null, "leaves", alone);
    else if (leaves) out.still = true; // what saves by itself is not known: nothing to say of a page closed
    for (const b of buttons.filter((x) => !x.givesUp)) {
      let tried = false;
      for (const order of ["before", "after"] as const) {
        at = b.text;
        if (Date.now() - started > budgetMs) throw new Error(`its budget (${budgetMs} ms) ran out`);
        if (await tryOne(b, order, alone)) tried = true;
      }
      if (tried) out.clicked++; else untried.push(b.text);
    }
  } catch (e) { out.partial = `the slow server's pass stopped${at && ` at "${at}"`}: ${e instanceof Error ? e.message : String(e)}`; }
  finally { await slow(0).catch(() => undefined); }
  if (untried.length) out.untried = untried;
  return out;
}
