// The probe's typing pass (./probe.ts, request key typing): what someone typed and did not save must still be
// there after a click elsewhere on the screen. A page that draws itself again from its saved data (an innerHTML, a
// replaceChildren) empties every field on the way, and a probe that never types cannot see it (found by hand on a
// plant's card, whose « just right » button emptied the name being changed).
//
// Each distinct button of the page gets a fresh load: every field in reach is filled with a value that is not the
// page's, the button is clicked, the fields are read again. A field is lost when it is still shown and holds what the
// page had drawn, or nothing. It is not lost when:
//   - a request the click sent carried the value and was accepted: the field was saved, so its form may start again;
//   - it holds a third value: the button filled it (a « today », a +, another record opened in the same form);
//   - it is no longer shown: its screen was closed (a screen that comes back emptied later is not seen);
//   - the page asked first, before it was left (beforeunload);
//   - its button says it empties: a reset, a word of GIVES_UP, or a selector of the page's resets. Not clicked at all.
//
// A click that loads the same page again (a reload, a form sent the browser's own way, another ?query) is read on the new document.
//
// A field found emptied is read again until the page has nothing left to send: a form cleared at once and sent after, or a
// slow server, is not a loss. Still unanswered when the pass has waited enough (ANSWER_MS), it is said as such (unanswered).
//
// Each load fills other values than the one before: a page that saves as one types would else hold them already.
//
// Changing a field may draw the page again too (a filter): the fields that emptied are by_typing, then filled again.
//
//   row.typing { fields, clicked, lost: [{ button, path, fields: [name] }], by_typing?: [name], skipped: [button],
//     untried?: [button], partial? }     untried: gone, covered, or no field left to lose once the fields were filled

/** What the page sent, and whether it was accepted. unread: it had a body that the browser does not give (a file). */
export interface Sent { body: string; ok: boolean; unread?: boolean }
/** A field filled: its name (the rest tells apart those that share it), what the page had drawn and what was typed. */
export interface Filled { name: string; near?: string; nth?: number; type: string; was: string | boolean; v: string | boolean }
export interface Typing {
  fields: number;
  clicked: number;
  lost: { button: string; path: string; fields: string[]; unanswered?: true }[];
  by_typing?: string[];
  skipped: string[];
  untried?: string[];
  partial?: string;
}
interface Pass {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ev: (expression: string) => Promise<any>;
  load: () => Promise<unknown>;
  rest: () => Promise<unknown>;
  /** After a click: "same" document, "again" (this page loaded anew, ready), "left" (another page), "asked" (left after a beforeunload question). */
  where: () => Promise<"same" | "again" | "left" | "asked">;
  /** The click, and what it set going. during: called again and again while a request the click sent has no answer. */
  click: (during: () => Promise<unknown>) => Promise<boolean>;
  sent: (Sent & { done?: boolean })[];
  /** Whether the page is loading another document, itself included. */
  loading?: () => boolean;
  scope: string | undefined;
  resets: readonly string[] | undefined;
  budgetMs: number;
  /** Given what the pass finds as it starts: whoever cuts the run short has it. */
  onStart?: (found: Typing) => void;
  /** How long the pass may wait in all for the app's answers, a third of it at most for one button: ANSWER_MS by default. */
  answerMs?: number;
}

/** A busy Windows machine takes seconds to answer one request; a page that never stops asking must not take the whole run. */
export const ANSWER_MS = 40_000;
/** Nothing sent, nothing waited for during this long: the page has said all it had to. */
const SILENT_MS = 600;
/** What an answer changes on the page is drawn within this long. */
const DRAWN_MS = 250;
// Both are counted in the page's own time, a turn after another: a busy machine may give a page nothing to run for longer
// than that, and a page that had not run yet was taken for one that had nothing left to do (a loss then went unsaid).
const TURN_MS = 50;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The buttons that give up what is typed, by their first word (the apps' French, and English). */
export const GIVES_UP = "^(annuler|effacer|vider|réinitialiser|supprimer|cancel|clear|reset|delete|discard)(?![a-zà-ÿ])";
const BUTTONS = "button,summary,input[type=button],input[type=submit],input[type=reset],[role=button],[role=tab],[role=menuitem],[role=switch]";
const NOT_TYPED = ["file", "range", "button", "submit", "reset", "hidden", "image", "radio"];

// In the page: the fields and the buttons someone can reach (shown, enabled, not behind an open modal dialog), and a
// name for each that survives a redraw.
const REACH = (scope?: string) => `
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : "document.body"} || document.body;
  const modal = [...document.querySelectorAll('dialog:modal')].pop() || null;
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width >= 2 && r.height >= 2 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden],[inert],.hk-bar,.hk-panel'); };
  const reach = (sel) => [...root.querySelectorAll(sel)].filter((e) => (!modal || modal.contains(e)) && !e.matches(':disabled,[aria-disabled=true]') && shown(e));
  const words = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.title || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
  const path = (e) => { const out = []; for (let x = e; x && x !== document.body && out.length < 6; x = x.parentElement) {
    let s = x.tagName.toLowerCase(); if (x.id) { out.unshift(s + '#' + CSS.escape(x.id)); break; }
    const sib = x.parentElement ? [...x.parentElement.children].filter((y) => y.tagName === x.tagName) : [];
    if (sib.length > 1) s += ':nth-of-type(' + (sib.indexOf(x) + 1) + ')'; out.unshift(s); } return out.join(' > '); };
  const fields = () => reach('input,select,textarea').filter((e) => !e.readOnly && !${JSON.stringify(NOT_TYPED)}.includes(e.type));
  const nameOf = (e) => e.id ? '#' + CSS.escape(e.id) : e.name ? e.tagName.toLowerCase() + '[name=' + JSON.stringify(e.name) + ']' : path(e);
  const valueOf = (e) => e.type === 'checkbox' ? e.checked : e.value;
  // Fields may share a name: told apart by what is around them (an id, a row's data-id or data-key, a form's data-), then by
  // their order there. So a row is found where it went, and another screen's field is not taken for this one.
  const around = (e) => { const out = []; for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
    if (x.getAttribute('id')) { out.push('#' + x.getAttribute('id')); break; }
    for (const n of x.getAttributeNames()) if (n === 'data-id' || n === 'data-key' || (x.localName === 'form' && n.startsWith('data-'))) out.push(n + '=' + x.getAttribute(n)); } return out.join(' '); };
  const alike = (name, near) => { try { return [...root.querySelectorAll(name)].filter((x) => name[0] === '#' || around(x) === near); } catch { return []; } };
  const at = (t) => alike(t.name, t.near)[t.nth] || null;
  const whereIs = (e) => { const name = nameOf(e), near = around(e); return { name, near, nth: Math.max(0, alike(name, near).indexOf(e)) }; };
  // One button of each action: the page's own word for it (data-a, data-action, data-act), else its id, name or text.
  const actionOf = (e) => { const d = e.dataset; const w = d.a || d.action || d.act || e.id || e.name || words(e).replace(/\\d+/g, '#'); return e.tagName.toLowerCase() + ' ' + w; };`;

/** In the page: how many fields are in reach, and one button of each action. */
export function reachable(scope?: string, resets: readonly string[] = []): string {
  return `(() => {${REACH(scope)}
  const RESETS = ${JSON.stringify(resets)}, GIVES_UP = new RegExp(${JSON.stringify(GIVES_UP)}, 'i');
  const seen = new Map();
  for (const e of reach(${JSON.stringify(BUTTONS)})) {
    const action = actionOf(e);
    if (!seen.has(action)) seen.set(action, { action, text: words(e) || action, path: path(e), givesUp: e.type === 'reset' || GIVES_UP.test(words(e)) || RESETS.some((r) => e.matches(r)) });
  }
  return { fields: fields().length, buttons: [...seen.values()] };
})()`;
}

/** In the page: every field in reach filled as someone would (its input and change events sent), with other values at each round, `gapMs` between two. */
export function fillAll(scope?: string, round = 0, gapMs = 50): string {
  return `(async () => {${REACH(scope)}
  const letter = (k) => String.fromCharCode(97 + k % 26); // no figure: any request holds one
  const round = ${round}, two = (k) => String(k).padStart(2, '0'), day = two(3 + round % 25), minute = two((7 + round) % 60);
  const FIXED = { date: '2001-02-' + day, time: '03:' + minute, month: '2001-' + two(2 + round % 11), week: '2001-W' + two(5 + round % 45), 'datetime-local': '2001-02-' + day + 'T03:' + minute, color: '#1234' + two((57 + round) % 100) };
  const set = (e, key, v) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), key).set.call(e, v);
  let n = 0;
  const typed = window.__hubTyped = [];
  for (const [first, place] of fields().map((e) => [e, whereIs(e)])) {
    // Filling the one before may have drawn this one again: what someone types goes into the field on the screen.
    const e = first.isConnected ? first : at(place);
    if (!e || !shown(e)) continue;
    const was = valueOf(e);
    n++;
    if (e.type === 'checkbox') set(e, 'checked', !e.checked);
    else if (e.tagName === 'SELECT') { const o = [...e.options].find((x) => !x.disabled && x.value !== e.value); if (!o) continue; set(e, 'value', o.value); }
    else if (e.type === 'number') {
      // a number of the field's own range that no other field holds, as far as the range allows
      const step = Number(e.step) || 1, min = e.min === '' ? 0 : Number(e.min), max = e.max === '' ? Infinity : Number(e.max);
      let v = min + step * (30 + n + round % 40); if (v > max) v = max; if (Math.abs(v - Number(was)) < step / 2) v = v - step >= min ? v - step : v + step <= max ? v + step : v;
      v = Number(v.toFixed(9)); // 4.3 and not 4.300000000000001, which an app rightly gives back as 4.3
      set(e, 'value', String(v));
    } else {
      let v = FIXED[e.type] || 'typed' + n + 'x' + (round || ''); if (e.type === 'email') v += '@example.org'; if (e.type === 'url') v = 'https://example.org/' + v;
      // a short field keeps what changes from one round and one field to the next
      if (e.maxLength === 1) v = letter(round + n);
      else if (e.maxLength > 0 && v.length > e.maxLength) v = (letter(round) + letter(n) + v).slice(0, e.maxLength);
      set(e, 'value', v);
    }
    const v = valueOf(e);
    if (v === was || v === '') continue;
    typed.push({ ...place, type: e.tagName === 'SELECT' ? 'select' : e.type, was, v });
    for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true }));
    // No one changes two fields in the same instant: the page takes this one, up to its next frame, before the next.
    await new Promise((r) => { setTimeout(r, ${gapMs}); if (${gapMs} <= 50) requestAnimationFrame(() => setTimeout(r, 0)); });
  }
  return typed.length;
})()`;
}

/** In the page: the fields the filling of another one emptied (filled again), those that hold it, and the button to click as unit 0. */
export function aim(scope: string | undefined, action: string): string {
  return `(() => {${REACH(scope)}
  const holds = (t) => { const e = at(t); return !!e && valueOf(e) === t.v; };
  const emptied = window.__hubTyped.filter((t) => { const e = at(t); return e && shown(e) && !holds(t) && (valueOf(e) === t.was || valueOf(e) === ''); });
  for (const t of emptied) { const e = at(t); if (t.type === 'checkbox') e.checked = t.v; else e.value = t.v; }
  window.__hubTyped = window.__hubTyped.filter(holds);
  const e = reach(${JSON.stringify(BUTTONS)}).find((x) => actionOf(x) === ${JSON.stringify(action)});
  window.__hubClicks.units = [e];
  return { found: !!e, typed: window.__hubTyped, emptied: emptied.map((t) => t.name) };
})()`;
}

/** In the page: the fields still shown that hold the page's value again, or nothing (emptied), and those that hold something else (held). typed: what was typed, given again to a new document. */
export function readBack(scope?: string, typed?: readonly Filled[]): string {
  return `(() => { ${typed ? `window.__hubTyped = ${JSON.stringify(typed)};` : "if (!window.__hubTyped) return null;"} ${REACH(scope)}
  // bridged: what the page told a caller's stand-in for its server (./probe.ts, Hooks.install), which no network event shows
  const on = window.__hubTyped.map((t) => { const e = at(t); return e && shown(e) ? { t, now: valueOf(e) } : null; }).filter(Boolean);
  const bare = ({ t, now }) => now !== t.v && (now === t.was || now === '');
  return { bridged: window.__hubClicks.bridged || [], emptied: on.filter(bare).map((x) => x.t), held: on.filter((x) => !bare(x)).map((x) => x.t) };
})()`;
}

/** In the page: the button of that action as unit 0, or the one in its place when its words have turned (« Water », « Dry »). False when there is none. */
export function pick(scope: string | undefined, action: string, place: string): string {
  return `(() => {${REACH(scope)}
  const all = reach(${JSON.stringify(BUTTONS)}), gives = new RegExp(${JSON.stringify(GIVES_UP)}, 'i');
  const e = all.find((x) => actionOf(x) === ${JSON.stringify(action)}) || all.find((x) => path(x) === ${JSON.stringify(place)} && !gives.test(words(x)));
  window.__hubClicks.units = [e];
  return !!e;
})()`;
}

/** In the page: what each field in reach holds, by the place that says which one it is. */
export function valuesNow(scope?: string): string {
  return `(() => {${REACH(scope)} return fields().map((e) => [JSON.stringify(Object.values(whereIs(e))), valueOf(e)]); })()`;
}

/** In the page: whether each value typed is there, in its own field or, for a text that no other round types, anywhere (a form's line in its list). */
export function readKept(scope: string | undefined, typed: readonly Filled[]): string {
  return `(() => {${REACH(scope)}
  const own = document.body.cloneNode(true);
  for (const e of own.querySelectorAll('script,style,template')) e.remove();
  const all = own.textContent + ' ' + [...document.querySelectorAll('input,textarea')].map((e) => e.value).join(' ');
  return ${JSON.stringify(typed)}.map((t) => {
    const e = at(t);
    if (e && valueOf(e) === t.v) return true;
    return typeof t.v === 'string' && t.v.includes('typed') && new RegExp(t.v.split('.').join('[.]') + '(?![0-9])').test(all);
  });
})()`;
}

/** The fields emptied that no accepted request carried. sent: [{ body, ok }]. */
export function lostOf(emptied: readonly Filled[], sent: readonly Sent[]): Filled[] {
  if (sent.some((r) => r.ok && r.unread)) return []; // saved, as far as can be told
  const bodies = sent.filter((r) => r.ok && r.body).map((r) => { let b = r.body; try { b += "\n" + decodeURIComponent(b.replace(/\+/g, " ")); } catch { /* not a form's body */ } return b; });
  const carried = (v: string | boolean) => bodies.some((b) => new RegExp(`(?<![\\w.])${String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.])`).test(b));
  const saved = new Set(emptied.filter((t) => t.type !== "checkbox" && carried(t.v)));
  // a tick has no word of its own in a request: saved with the fields saved beside it
  return emptied.filter((t) => !saved.has(t) && !(t.type === "checkbox" && saved.size));
}

/**
 * The pass over one page. ctx: { ev, load, rest, where, click, sent, scope, resets, budgetMs }: load() brings the page back to
 * rest, rest() waits until it stops changing, click() clicks unit 0 and waits for what it set going, answering false
 * when it could not be clicked; sent holds the requests of the page, emptied before each click. An error on the way cuts
 * the pass short (partial): what was found before it is kept, and the caller's other passes go on.
 */
export async function typingPass({ ev, load, rest, where, click, sent, loading = () => false, scope, resets, budgetMs, onStart, answerMs = ANSWER_MS }: Pass): Promise<Typing> {
  const started = Date.now();
  const { fields, buttons }: { fields: number; buttons: { action: string; text: string; path: string; givesUp: boolean }[] } = await ev(reachable(scope, resets));
  const out: Typing = { fields, clicked: 0, lost: [], skipped: buttons.filter((b) => b.givesUp).map((b) => b.text) };
  onStart?.(out);
  if (!fields) return out;
  let round = 0, waitMs = answerMs;
  const untried: string[] = [];
  const byTyping = new Set<string>();
  for (const b of buttons) {
    if (b.givesUp) continue;
    if (Date.now() - started > budgetMs) { out.partial = `the typing pass's budget (${budgetMs} ms) ran out after ${out.clicked} click(s)`; break; }
    try {
      if (round) await load();
      await ev(fillAll(scope, round++));
      await rest();
      const at: { found: boolean; typed: Filled[]; emptied: string[] } = await ev(aim(scope, b.action));
      for (const name of at.emptied) byTyping.add(name);
      if (!at.found || !at.typed.length) { untried.push(b.text); continue; }
      sent.length = 0;
      let now: Awaited<ReturnType<Pass["where"]>> = "same";
      // Seen emptied once, a field stays so until it holds something again on the screen, or an accepted request carried it:
      // one that is only gone for a moment (a page that says « Loading… », or that loads again) was not given back.
      const emptied = new Map<string, Filled>();
      let bridged: Sent[] = [];
      const look = async (): Promise<Filled[]> => {
        const read = (): Promise<{ emptied: Filled[]; held: Filled[]; bridged: Sent[] } | null> => ev(readBack(scope, now === "again" ? at.typed : undefined)).catch(() => null);
        let back = await read();
        // another document since: the same page anew is read, another page says nothing more
        if (!back && (now = await where()) === "again") back = await read();
        for (const t of back?.held ?? []) emptied.delete(JSON.stringify(t));
        for (const t of back?.emptied ?? []) emptied.set(JSON.stringify(t), t);
        bridged = back?.bridged ?? bridged;
        return lostOf([...emptied.values()], [...sent, ...bridged]);
      };
      // Looked at while the answer is awaited: once it is there, the page may draw something else, or go to another one.
      if (!(await click(look))) { out.skipped.push(b.text); untried.push(b.text); continue; }
      out.clicked++;
      now = await where();
      if (now === "asked" || (now === "left" && !emptied.size)) continue;
      const waiting = () => sent.some((q) => q.done === false);
      const here = () => now === "same" || now === "again"; // eslint-disable-line @typescript-eslint/no-unnecessary-condition
      const t0 = Date.now(), over = t0 + Math.min(waitMs, answerMs / 3);
      const busy = () => waiting() || loading();
      let answered = sent.length > 0 || busy(), found = await look(), seen = sent.length, quiet = 0; // read before the look: an answer may come during it
      while (here() && Date.now() < over && (busy() || quiet < (found.length ? SILENT_MS : answered ? DRAWN_MS : 0))) {
        await ev(`new Promise((r) => setTimeout(r, ${TURN_MS}))`).catch(() => sleep(TURN_MS)); // between two documents: our time
        if (busy() || sent.length !== seen) { seen = sent.length; answered = true; quiet = 0; } else quiet += TURN_MS;
        found = await look();
      }
      const never = waiting() && Date.now() >= over;
      waitMs = never && sent.every((q) => q.done === false) ? 0 : waitMs - (Date.now() - t0); // an app that answers nothing: no more waits
      if (found.length) out.lost.push({ button: b.text, path: b.path, fields: [...new Set(found.map((t) => t.name))], ...(waiting() ? { unanswered: true as const } : {}) });
    } catch (e) {
      out.partial = `the typing pass stopped at "${b.text}": ${e instanceof Error ? e.message : String(e)}`;
      break;
    }
  }
  if (untried.length) out.untried = untried;
  if (byTyping.size) out.by_typing = [...byTyping];
  return out;
}
