// The probe of an app's pages (@hub/web-kit/testing/pages, and the hub's check -Ui -Clicks, which drives this same code):
// each page is opened in the machine's own browser (./browser.ts), every unit that looks clickable and every control is
// found, then clicked, and what the click did is recorded: a navigation, a hash change, a new tab, a dialog, a
// download, a file chooser, a DOM or an aria change, or nothing. A kind of unit whose click did nothing is « dead »; one
// that acted without being an a or a button « bare ». Its fields are filled and its buttons clicked too (./typing.ts):
// what a click empties of what was typed is « lost ». Node only.
//
// kind is a unit's stable name: its tag, its first class, its role, and its parent's first class, so 25 pills of one
// look are one kind, the count the page's data does not move. A kind is clicked up to per_kind times; it is dead when one
// of its clicks did nothing. A container that lifts on hover is clicked where none of its own controls is (its dead
// area); one its controls cover wholly is not clicked (covered).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch, serve, type Cdp, type CdpEvent, type Mount } from "./browser.ts";
import { phoneFaults } from "./phone.ts";
import { slowPass, type Slow } from "./slow.ts";
import { typingPass, type Sent, type Typing } from "./typing.ts";

export type Step = { click: string } | { hover: string } | { follow: string } | { wait: number };
/** A page to open: its path, the steps that bring it to a state, the part of it to look at. */
export interface PageSpec {
  url: string;
  label?: string;
  scope?: string;
  steps?: Step[];
  /** Selectors of the buttons meant to empty a form: the typing pass does not click them. */
  resets?: string[];
}
/** One of an app's examples, sent to it before its pages are opened. */
export interface Example { path: string; method?: string; body?: unknown }
export interface Target<P extends PageSpec = PageSpec> {
  name: string;
  mounts?: Mount[];
  /** An app already running on this machine (http://127.0.0.1:<port>), instead of mounts. The clicks are real there. */
  origin?: string;
  seed?: Example[];
  pages: (string | P)[];
}
export interface ProbeRequest<P extends PageSpec = PageSpec> {
  browser?: string;
  targets: Target<P>[];
  theme?: string;
  width?: number;
  height?: number;
  timeout_ms?: number;
  settle_ms?: number;
  hover_ms?: number;
  click_ms?: number;
  per_kind?: number;
  page_budget_ms?: number;
  total_ms?: number;
  phone_menu?: boolean;
  /** In place of the clicks: each page loaded at a phone's width, and what makes it hard to use there read (./phone.ts). */
  phone_faults?: boolean;
  /** true: the typing pass beside the clicks; "only": the typing pass alone. */
  typing?: boolean | "only";
  typing_budget_ms?: number;
  /** The slow server's pass (./slow.ts) in place of the others: how long the server takes over a change. Needs Hooks.slow. */
  slow_ms?: number;
  /** That pass also closes the page as soon as its fields are filled. */
  leaves?: boolean;
  shots?: { dir: string; full_page?: boolean };
}
/** What a caller adds to each page: scripts run before the page's own, expressions read at rest (a null one is left out). */
export interface Hooks<P extends PageSpec = PageSpec> {
  install?: (page: P) => string[];
  read?: (page: P) => Record<string, string>;
  /** The page's row as its typing pass starts, filled as it goes: what was found is kept when the run is cut short. */
  started?: (row: PageRow) => void;
  /** Has the app's server take this long over each change from now on, 0 to answer at once. */
  slow?: (ms: number) => Promise<void>;
}
interface Unit { i: number; kind: string; tag: string; why: string[]; interactive: boolean; text: string; path: string }
export interface Kind { kind: string; tag: string; why: string[]; interactive: boolean; count: number; sampled: number; dead: number; outcome: string; text: string; path: string }
export interface PageRow {
  page: string;
  label: string;
  units: number;
  kinds: number;
  clicked: number;
  dead: Kind[];
  bare: Kind[];
  live: Kind[];
  unclicked: Kind[];
  error?: string;
  partial?: string;
  cut_menu?: string[];
  phone?: string[];
  typing?: Typing;
  slow?: Slow;
  shot?: { file: string; sha256: string; width: number; height: number };
  shot_error?: string;
  [read: string]: unknown;
}
export interface ProbeAnswer { kind: string; ok: boolean; error?: string; browser: string | null; targets: { name: string; pages: PageRow[] }[]; shots?: { dir: string } }
interface Options {
  theme: string; width: number; height: number; timeoutMs: number; phone: boolean; phoneFaults: boolean; settleMs: number; hoverMs: number; clickMs: number;
  perKind: number; budgetMs: number; typing: boolean | "only"; typingMs: number; slowMs: number; leaves: boolean; shots: { dir: string; fullPage: boolean; used: Set<string> } | null;
}
type Point = { x: number; y: number; opened?: boolean; gone?: boolean; hidden?: boolean; covered?: boolean };

export const KIND = "hubkit.clicks/v1";
// What acts on a click: a link, a button, a form control, a summary, a label, an ARIA widget role, an onclick.
export const INTERACTIVE = "a[href],button,summary,label,select,input,textarea,option,[role=button],[role=link],[role=tab],"
  + "[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=switch],[role=checkbox],[role=radio],[onclick],[contenteditable=true],[contenteditable='']";
// The controls that are units of their own, each expected to act on a click (a field, whose click only focuses it, and
// a label, which hands the click to its field, are not).
export const CONTROLS = "a[href],button,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],"
  + "[role=menuitemradio],[role=switch],[role=checkbox],[role=radio],input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset]";

// In the page: the observer that counts what a click changes, and window.open counted, never followed. Installed
// before the page's own scripts on every load of the tab.
// A control's own events count as a state change too: a box ticked (change, input: a property, no attribute), a form
// the browser refuses (invalid: its own bubble, no DOM), a print asked (print(): its own dialog), a native popover
// opened or closed (toggle: no attribute changes, ADR-2026-12-19-hub-switcher).
export const PAGE_SCRIPT = `(() => {
  const c = window.__hubClicks = { dom: 0, aria: 0, open: 0, last: 0, units: [] };
  window.open = function () { c.open++; return null; };
  window.print = function () { c.aria++; c.last = Date.now(); };
  for (const t of ['change', 'input', 'invalid', 'toggle']) document.addEventListener(t, () => { c.aria++; c.last = Date.now(); }, true);
  const watch = () => new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'attributes' && /^(aria-|open$|hidden$)/.test(m.attributeName || '')) c.aria++; else c.dom++;
    }
    c.last = Date.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  if (document.documentElement) watch(); else document.addEventListener('readystatechange', watch, { once: true });
})();`;

// In the page: the units that look clickable, in a scope (a selector, else the body). Returns [{ i, kind, ... }]
// and keeps the elements in window.__hubClicks.units for the clicks.
export function findUnits(scope: string | undefined, interactive: string, controls = CONTROLS): string {
  return `(() => {
  const INTER = ${JSON.stringify(interactive)};
  const CONTROLS = ${JSON.stringify(controls)};
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : "document.body"};
  if (!root) return { error: 'no element ' + ${JSON.stringify(scope || "body")} };
  // A scope the page did not show (a card that did not open) is the state not reached: an error, never 0 units passed.
  { const r = root.getBoundingClientRect(), cs = getComputedStyle(root);
    if (r.width < 2 || r.height < 2 || cs.display === 'none' || cs.visibility === 'hidden' || root.closest('[hidden]'))
      return { error: ${JSON.stringify(scope || "body")} + ' is not shown: the state was not reached' }; }
  const hovered = new Map();
  const LIFT = ['transform', 'translate', 'scale', 'rotate', 'box-shadow', 'top', 'margin-top'];
  const LIGHT = ['background', 'background-color', 'border-color', 'outline', 'outline-color', 'color', 'filter', 'opacity'];
  const walk = (rules) => {
    for (const r of rules) {
      if (r.media && !matchMedia(r.media.mediaText).matches) continue;
      if (r.conditionText && r.constructor && r.constructor.name === 'CSSSupportsRule' && !CSS.supports(r.conditionText)) continue;
      if (r.selectorText && r.selectorText.includes(':hover')) {
        const lift = LIFT.some((p) => r.style.getPropertyValue(p));
        const light = LIGHT.some((p) => r.style.getPropertyValue(p));
        if (lift || light) {
          for (const part of r.selectorText.split(/,(?![^()]*\\))/)) {
            const at = part.indexOf(':hover');
            if (at < 0) continue;
            // The hovered element: the selector up to :hover, its own pseudo-classes left out (.a:not(.b):hover).
            let base = part.slice(0, at).trim();
            if (!base || /[>+~]$/.test(base)) continue;
            let els = [];
            try { els = document.querySelectorAll(base); } catch { continue; }
            for (const e of els) { const h = hovered.get(e) || { lift: false, light: false }; h.lift ||= lift; h.light ||= light; hovered.set(e, h); }
          }
        }
      }
      if (r.cssRules) walk(r.cssRules);
    }
  };
  for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch { /* another origin */ } }
  const visible = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(e); return cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden],[inert]'); };
  const px = (v) => parseFloat(v) || 0;
  const pill = (e, cs, r) => {
    if (r.height > 48 || r.width < r.height * 1.2) return false;
    const rad = Math.min(px(cs.borderTopLeftRadius), px(cs.borderBottomRightRadius));
    if (rad < r.height / 2 - 1) return false;
    const filled = cs.backgroundColor && !/rgba\\(.*,\\s*0\\)$|transparent/.test(cs.backgroundColor);
    const lined = px(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none';
    return (filled || lined) && !!(e.textContent || '').trim();
  };
  const sayNo = (cs) => /^(default|help|text|not-allowed|wait|progress)$/.test(cs.cursor);
  // A kind: its tag, its first class (a component's name; the classes after it are often a state the data sets, as
  // in and cand on the hub's pills, which must not move a ceiling), its role and its parent's first class.
  const name = (e) => {
    const cls = e.classList[0] ? '.' + e.classList[0] : '';
    const role = e.getAttribute('role');
    const p = e.parentElement;
    const pc = p ? p.tagName.toLowerCase() + (p.classList[0] ? '.' + p.classList[0] : '') : '';
    return (pc ? pc + ' > ' : '') + e.tagName.toLowerCase() + cls + (role ? '[role=' + role + ']' : '');
  };
  const path = (e) => { const out = []; for (let x = e; x && x !== document.body && out.length < 6; x = x.parentElement) {
    let s = x.tagName.toLowerCase(); if (x.id) { out.unshift(s + '#' + x.id); break; } if (x.classList[0]) s += '.' + x.classList[0];
    const sib = x.parentElement ? [...x.parentElement.children].filter((y) => y.tagName === x.tagName) : [];
    if (sib.length > 1) s += ':nth-of-type(' + (sib.indexOf(x) + 1) + ')'; out.unshift(s); } return out.join(' > '); };
  const units = [];
  const all = [root, ...root.querySelectorAll('*')];
  for (const e of all) {
    if (e.closest('.hk-bar,.hk-panel')) continue; // the devkit's own bar and panels are the kit's
    if (!visible(e)) continue;
    if (e.matches(':disabled,[aria-disabled=true]')) continue; // a control that says it cannot act now
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const why = [];
    const control = e.matches(CONTROLS);
    const parentPointer = e.parentElement && getComputedStyle(e.parentElement).cursor === 'pointer';
    if (cs.cursor === 'pointer' && (!parentPointer || e.matches(INTER))) why.push('pointer');
    const h = hovered.get(e);
    if (h && h.lift) why.push('lift'); else if (h && h.light) why.push('hover');
    // A pill that holds controls is their group (a segmented switch), not a pill of its own; a non-control that says
    // it is not clickable (cursor: default, help...) is a label. A control's cursor is the browser's own.
    if ((control || !sayNo(cs)) && pill(e, cs, r) && !e.querySelector(INTER)) why.push('pill');
    if (control && !why.length) why.push('control');
    if (!why.length) continue;
    const own = e.matches(INTER);
    const inside = !own && !!(e.parentElement && e.parentElement.closest(INTER));
    units.push({ e, kind: name(e), tag: e.tagName.toLowerCase(), why, interactive: own || inside,
      text: (e.getAttribute('aria-label') || e.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60), path: path(e) });
  }
  window.__hubClicks.units = units.map((u) => u.e);
  return { units: units.map((u, i) => ({ i, kind: u.kind, tag: u.tag, why: u.why, interactive: u.interactive, text: u.text, path: u.path })) };
})()`;
}

// In the page: where to click unit i. Scrolled into view; the point is the unit's centre when it is a control (or
// inside one), else the first point of a grid over it that hits the unit and no control (its dead area).
// A unit inside a closed <details> (a folded group, a backlog card; the browser lays its content out, never paints
// it) is reached as a person reaches it: its details opened first, then { opened: true }, for the caller to let the
// page settle (a floating card that re-places itself) and ask again. The opening is never the unit's click.
export function pointFor(i: number, interactive: string): string {
  return `(() => {
  const INTER = ${JSON.stringify(interactive)};
  const e = window.__hubClicks.units[${i}];
  if (!e || !e.isConnected) return { gone: true };
  let opened = false;
  for (let d = e.parentElement && e.parentElement.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) { d.open = true; opened = true; }
  if (opened) return { opened: true };
  e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = e.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return { gone: true };
  const control = e.matches(INTER) || !!(e.parentElement && e.parentElement.closest(INTER));
  const hits = (x, y) => { const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h)) ? h : null; };
  const inView = (x, y) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  if (control) {
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (inView(x, y) && hits(x, y)) return { x, y };
  }
  let covered = false;
  for (const fy of [0.5, 0.25, 0.75, 0.1, 0.9]) for (const fx of [0.5, 0.25, 0.75, 0.1, 0.9]) {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    if (!inView(x, y)) continue;
    const h = hits(x, y);
    if (!h) continue;
    if (!control && h !== e && h.closest(INTER) && e.contains(h.closest(INTER))) { covered = true; continue; }
    return { x, y };
  }
  return covered ? { covered: true } : { hidden: true };
})()`;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// A unit not clicked: its place covered by its own controls, under another element (obscured), gone or hidden.
const SKIPS = ["covered", "obscured", "gone", "hidden"];
// How long the page must stay without a change to be at rest, before a hover and before a click.
const QUIET_MS = 300;

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One page (a URL, with its steps and scope) probed in its own tab. Returns the page's row of the answer. */
export async function probePage<P extends PageSpec>(cdp: Cdp, origin: string, spec: string | P, opts: Options, hooks: Hooks<P> = {}, target = ""): Promise<PageRow> {
  const page = (typeof spec === "string" ? { url: spec } : spec) as P;
  const row: PageRow = { page: page.url, label: page.label || page.url, units: 0, kinds: 0, clicked: 0, dead: [], bare: [], live: [], unclicked: [] };
  let started = Date.now();
  // Its own browser context: what an earlier page's clicks left behind (a link they followed, now :visited and drawn in
  // another colour; a cookie) never reaches this page's shot or clicks. Storage alone was cleared before, never the
  // history: the same page probed twice gave two different PNGs. An older browser
  // without contexts keeps the default one.
  let browserContextId: string | null = null;
  try { ({ browserContextId } = await cdp.send("Target.createBrowserContext", {})); } catch { /* an older browser */ }
  const inContext = browserContextId ? { browserContextId } : {};
  let targetId = "";
  try {
    ({ targetId } = await cdp.send("Target.createTarget", { url: "about:blank", ...inContext }));
  } catch (e) {
    if (browserContextId) { try { await cdp.send("Target.disposeBrowserContext", { browserContextId }); } catch { /* gone */ } }
    throw e;
  }
  const others = new Set<string>();
  const onTarget = (msg: CdpEvent) => {
    if (msg.method === "Target.targetCreated" && msg.params.targetInfo.type === "page" && msg.params.targetInfo.targetId !== targetId) others.add(msg.params.targetInfo.targetId);
  };
  let sessionId: string | undefined;
  const sent: (Sent & { id: string; done: boolean })[] = []; // what the page sent, for the typing pass (Network is on for it alone)
  let asked = false; // the page asked before it was left
  let loading = false; // the tab is loading a document
  const events = { nav: 0, dialog: 0, download: 0, chooser: 0 };
  const listener = (msg: CdpEvent) => {
    onTarget(msg);
    if (msg.sessionId !== sessionId) return;
    if ((msg.method === "Page.frameRequestedNavigation" || msg.method === "Page.frameStartedLoading") && msg.params.frameId === targetId) events.nav++;
    if ((msg.method === "Page.frameStartedLoading" || msg.method === "Page.frameStoppedLoading") && msg.params.frameId === targetId) loading = msg.method === "Page.frameStartedLoading";
    if (msg.method === "Page.javascriptDialogOpening") {
      // « Leave this page? » is answered yes, or the probe could never load the page again; any other dialog is refused.
      const leaving = msg.params.type === "beforeunload";
      if (leaving) asked = true; else events.dialog++;
      s("Page.handleJavaScriptDialog", { accept: leaving }).catch(() => {});
    }
    if (msg.method === "Page.downloadWillBegin" || msg.method === "Browser.downloadWillBegin") events.download++;
    if (msg.method === "Page.fileChooserOpened") events.chooser++;
    // another document in the tab: what the last one had under way is over, and the browser may never say so
    if (msg.method === "Page.frameNavigated" && msg.params.frame?.id === targetId) for (const q of sent) q.done = true;
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.method !== "GET") sent.push({ id: msg.params.requestId, body: msg.params.request.postData || "", ok: false, done: false, unread: !!msg.params.request.hasPostData && !msg.params.request.postData });
    if (msg.method === "Network.responseReceived") for (const q of sent) if (q.id === msg.params.requestId) q.ok = msg.params.response.status < 400;
    if (msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") for (const q of sent) if (q.id === msg.params.requestId) q.done = true;
  };
  const s = (m: string, p?: Record<string, unknown>) => cdp.send(m, p, sessionId);
  cdp.listen(listener);
  try {
    ({ sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: opts.theme }, { name: "prefers-reduced-motion", value: "no-preference" }] });
    await s("Emulation.setDeviceMetricsOverride", { width: opts.width, height: opts.height, deviceScaleFactor: 1, mobile: false });
    await s("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_SCRIPT });
    for (const source of hooks.install?.(page) ?? []) await s("Page.addScriptToEvaluateOnNewDocument", { source });
    try { await s("Page.setDownloadBehavior", { behavior: "deny" }); } catch { /* an older browser */ }
    // A file input's chooser is caught, never shown: its opening is the click's action. The clipboard is granted to
    // the page's origin (a copy button awaits its write before it says so; headless, an ungranted write may hang).
    try { await s("Page.setInterceptFileChooserDialog", { enabled: true }); } catch { /* an older browser */ }
    try { await cdp.send("Browser.grantPermissions", { origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], ...inContext }); } catch { /* an older browser */ }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ev = async (expression: string): Promise<any> => {
      const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: opts.timeoutMs });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    };
    const url = origin + page.url;
    // The page at rest: loaded (a fresh document, its hash included), settled, its steps played, its units found.
    // A document of this origin loaded in the tab, the probe's script in it, within the timeout (polled: a load event
    // of the about:blank before it never counts).
    const ready = async (what: string) => {
      const t0 = Date.now();
      for (;;) {
        let st = null;
        try { st = await ev(`({ done: document.readyState === 'complete', here: location.href.startsWith(${JSON.stringify(origin + "/")}), probe: !!window.__hubClicks,
          status: ((performance.getEntriesByType('navigation')[0] || {}).responseStatus) || 0 })`); } catch { /* between documents */ }
        if (st && st.done && st.here) {
          if (st.status >= 400) throw new Error(`${what}: HTTP ${st.status}`);
          if (!st.probe) throw new Error(`${what}: the probe's script did not run in the page`);
          return;
        }
        if (Date.now() - t0 > opts.timeoutMs) throw new Error(`${what}: not loaded in ${opts.timeoutMs} ms`);
        await sleep(100);
      }
    };
    // The answer to « go to about:blank » comes before the page has gone, one that asks first above all, and a navigation asked meanwhile is never answered.
    const emptied = async () => {
      for (const t0 = Date.now(); !(await ev("location.href === 'about:blank'").catch(() => false));) {
        if (Date.now() - t0 > 15_000) throw new Error(`${row.label}: the page did not go when left`);
        await sleep(20);
      }
    };
    const load = async (): Promise<Unit[]> => {
      await s("Page.navigate", { url: "about:blank" });
      await emptied();
      // A first visit each time: what a click before stored (a group left open, a view chosen) is cleared.
      // Through the page's own session, so the page's context is the one cleared (the browser's session clears the
      // default context's).
      const storage = { origin, storageTypes: "local_storage,session_storage,indexeddb,cache_storage" };
      try { await s("Storage.clearDataForOrigin", storage); } catch { try { await cdp.send("Storage.clearDataForOrigin", storage); } catch { /* an older browser */ } }
      const nav = await s("Page.navigate", { url });
      if (nav.errorText) throw new Error(`${page.url}: ${nav.errorText}`);
      await ready(page.url);
      await sleep(opts.settleMs);
      for (const step of page.steps || []) {
        const { wait, hover, click, follow } = step as { wait?: number; hover?: string; click?: string; follow?: string };
        if (wait) { await sleep(wait); continue; }
        const sel = hover || click || follow;
        // The first one shown (a screen that is hidden may hold one too), waited for: a busy machine draws late.
        const find = () => ev(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(sel)})]; const e = ${follow ? "all[0]" : "all.find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(x).visibility !== 'hidden'; })"}; if (!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect();
          const href = e.href || e.getAttribute('href') || ''; const to = href ? new URL(href, location.href) : null;
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, href: to ? to.href : '', same: !!to && to.href.split('#')[0] === location.href.split('#')[0] }; })()`);
        let pt = await find();
        for (const t0 = Date.now(); !pt && Date.now() - t0 < 5000;) { await sleep(100); pt = await find(); }
        if (!pt) throw new Error(`${row.label}: step ${JSON.stringify(step)}: no element ${sel}${follow ? "" : " shown"}`);
        if (follow) {
          if (!pt.href) throw new Error(`${row.label}: step ${JSON.stringify(step)}: ${sel} has no href`);
          await ev(`location.href = ${JSON.stringify(pt.href)}; true`);
          if (!pt.same) { await sleep(50); await ready(pt.href); }
        } else {
          await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
          if (click) {
            await s("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
            await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
          }
        }
        await sleep(opts.settleMs);
      }
      await ev("(() => { const c = window.__hubClicks; return new Promise((r) => { const t0 = Date.now(); const k = () => (Date.now() - c.last > 200 || Date.now() - t0 > 2000) ? r(true) : setTimeout(k, 50); k(); }); })()");
      let found = await ev(findUnits(page.scope, INTERACTIVE));
      // drawn from an answer that a busy machine gives late
      for (const t0 = Date.now(); found.error && Date.now() - t0 < 10_000;) { await sleep(100); found = await ev(findUnits(page.scope, INTERACTIVE)); }
      if (found.error) throw new Error(`${row.label}: ${found.error}`);
      return found.units;
    };
    if (opts.phoneFaults) {
      await s("Emulation.setDeviceMetricsOverride", { ...PHONE, deviceScaleFactor: 1, mobile: true });
      await s("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }); // (pointer: coarse), as a finger
      await load();
      row.phone = [...(await ev(phoneFaults(page.scope))), ...(await ev(cutMenu(page.scope))).map((m: string) => `the menu hides « ${m} »`)];
      return row;
    }
    let units = await load();
    // What the caller reads of the page, once, at rest (before any click opens or closes a part).
    for (const [key, expression] of Object.entries(hooks.read?.(page) ?? {})) { const v = await ev(expression); if (v !== null && v !== undefined) row[key] = v; }
    row.units = units.length;
    if (opts.phone) {
      // Laid out at a phone's width, read, then loaded again: a page's own answer to a resize never reaches the clicks.
      const size = (width: number, height: number) => s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await size(PHONE.width, PHONE.height);
      try { await sleep(Math.min(opts.settleMs, 300)); row.cut_menu = await ev(cutMenu(page.scope)); } finally { await size(opts.width, opts.height); }
      units = await load();
    }
    if (opts.shots) {
      // The page at rest, its steps played, before any click: what the review sees (the pointer left where the steps
      // put it, so a card a click pinned is shown open).
      try {
        const file = shotName(target, row.label, opts.shots.used);
        const cap = await s("Page.captureScreenshot", { format: "png", captureBeyondViewport: !!opts.shots.fullPage });
        const png = Buffer.from(cap.data, "base64");
        writeFileSync(join(opts.shots.dir, file), png);
        row.shot = { file, sha256: createHash("sha256").update(png).digest("hex"), width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
      } catch (e) { row.shot_error = said(e); }
    }
    if (opts.typing || opts.slowMs) {
      await s("Network.enable", { maxPostDataSize: 65536 });
      const rest = () => ev(`(() => { const c = window.__hubClicks; return new Promise((r) => { const t0 = Date.now(); const k = () => (Date.now() - c.last > 200 || Date.now() - t0 > 2000) ? r(true) : setTimeout(k, 40); k(); }); })()`);
      let from = ""; // the document clicked in
      const MARK = "window.__hubDocument";
      const where = async (): Promise<"same" | "again" | "left" | "asked"> => {
        for (const t0 = Date.now(); ;) {
          let st: { same: boolean; done: boolean; path: string; search: string } | null = null;
          try { st = await ev(`({ same: !!${MARK}, done: document.readyState === 'complete' && !!window.__hubClicks, path: location.origin + location.pathname, search: location.search })`); } catch { /* between documents */ }
          if (st?.same) return "same";
          if (asked) return "asked";
          if (st && st.path !== from && st.done) return "left";
          if (st?.done) {
            if (st.search) sent.push({ id: "", body: st.search.slice(1), ok: true, done: true }); // a form sent in the address
            await sleep(opts.settleMs); await rest();
            return "again";
          }
          if (Date.now() - t0 > (st && st.path !== from ? 5000 : opts.timeoutMs)) return "left"; // the same page may load late
          await sleep(50);
        }
      };
      const mark = async () => { asked = false; from = await ev(`(${MARK} = true, location.origin + location.pathname)`); };
      const hit = async () => {
        await mark();
        let pt: Point = await ev(pointFor(0, INTERACTIVE));
        if (pt.opened) { await sleep(opts.settleMs); pt = await ev(pointFor(0, INTERACTIVE)); }
        if (pt.gone || pt.hidden || pt.covered) return false;
        await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
        await s("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
        await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
        return true;
      };
      const click = async (during: () => Promise<unknown>) => {
        await rest();
        if (!(await hit())) return false;
        await sleep(opts.clickMs);
        for (const t0 = Date.now(); sent.some((q) => !q.done) && Date.now() - t0 < 3000;) { await during(); await sleep(50); }
        try { await rest(); } catch { /* the page was left */ }
        return true;
      };
      if (opts.slowMs) {
        if (!hooks.slow) throw new Error("slow_ms: nothing slows this server");
        row.slow = await slowPass({ ev, rest, hit, sent, slow: hooks.slow, slowMs: opts.slowMs, scope: page.scope, resets: page.resets, leaves: opts.leaves, budgetMs: opts.typingMs,
          load: async () => { await load(); await mark(); }, 
          // the browser lets a page ask only once someone has touched it
          leave: async () => {
            asked = false;
            await s("Runtime.evaluate", { expression: "1", userGesture: true });
            await s("Page.navigate", { url: "about:blank" });
            await emptied();
            return asked;
          },
          here: async () => { const now = await where(); return now === "same" || now === "again"; }, onStart: (found) => { row.slow = found; hooks.started?.(row); } });
        return row;
      }
      row.typing = await typingPass({ ev, load, rest, where, click, sent, loading: () => loading, scope: page.scope, resets: page.resets, budgetMs: opts.typingMs, onStart: (found) => { row.typing = found; hooks.started?.(row); } });
      await s("Network.disable");
      if (opts.typing === "only") return row;
      if (row.typing.clicked) units = await load();
      started = Date.now(); // the clicks keep their own budget
    }
    // The kinds, in page order; each clicked up to per_kind times.
    const kinds = new Map<string, Omit<Kind, "outcome"> & { outcomes: string[]; at: number[] }>();
    for (const u of units) {
      if (!kinds.has(u.kind)) kinds.set(u.kind, { kind: u.kind, tag: u.tag, why: u.why, interactive: u.interactive, count: 0, sampled: 0, dead: 0, outcomes: [], text: u.text, path: u.path, at: [] });
      const k = kinds.get(u.kind)!;
      k.count++;
      for (const w of u.why) if (!k.why.includes(w)) k.why.push(w);
      k.at.push(u.i);
    }
    row.kinds = kinds.size;
    let fresh = true;
    for (const k of kinds.values()) {
      for (const i of k.at) {
        if (k.sampled >= opts.perKind) break;
        if (Date.now() - started > opts.budgetMs) { row.partial = `the page's budget (${opts.budgetMs} ms) ran out after ${row.clicked} click(s)`; break; }
        let pt: Point = await ev(pointFor(i, INTERACTIVE));
        if (pt.opened) { await sleep(opts.settleMs); pt = await ev(pointFor(i, INTERACTIVE)); }
        if ((pt.gone || pt.hidden) && !fresh) {
          // A click before changed the page: back to it at rest, the same unit found again by its place in the list.
          units = await load(); fresh = true;
          pt = await ev(pointFor(i, INTERACTIVE));
          if (pt.opened) { await sleep(opts.settleMs); pt = await ev(pointFor(i, INTERACTIVE)); }
        }
        if (pt.covered) { k.outcomes.push("covered"); continue; }
        if (pt.gone || pt.hidden) { k.outcomes.push(pt.gone ? "gone" : "hidden"); continue; }
        // The pointer away and the page quiet first, so what the unit before set going (a card closing 160 ms after the
        // pointer left) is never credited to this one. Then hover and let the page settle (a card that opens on hover
        // is the hover's, not the click's), then click.
        await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
        await ev(`(() => { const c = window.__hubClicks; return new Promise((r) => { const t0 = Date.now(); const k = () => (Date.now() - c.last > ${QUIET_MS} || Date.now() - t0 > 2500) ? r(true) : setTimeout(k, 40); k(); }); })()`);
        const rest = await ev("(() => { const c = window.__hubClicks; return c.dom + c.aria; })()");
        await s("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
        await sleep(opts.hoverMs);
        const before = await ev(`(() => { const c = window.__hubClicks; const e = c.units[${i}]; return new Promise((r) => { const t0 = Date.now(); const k = () => (Date.now() - c.last > ${QUIET_MS} || Date.now() - t0 > 2500)
          ? r({ href: location.href, dom: c.dom, aria: c.aria, open: c.open, still: !!(e && e.isConnected && (h => h && (h === e || e.contains(h)))(document.elementFromPoint(${pt.x}, ${pt.y}))) }) : setTimeout(k, 40); k(); }); })()`);
        if (!before.still) {
          // What the hover opened now lies over the unit (the hub's floating card grows out of its icon): the hover is
          // its action. Nothing changed and something else is there: not clicked.
          if (before.dom + before.aria > rest) { k.sampled++; row.clicked++; k.outcomes.push("hover"); fresh = false; }
          else k.outcomes.push("obscured");
          continue;
        }
        const e0 = { ...events }, t0 = others.size;
        await s("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
        await s("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
        await sleep(opts.clickMs);
        let after = null;
        try { after = await ev("(() => { const c = window.__hubClicks; return c ? { href: location.href, dom: c.dom, aria: c.aria, open: c.open } : null; })()"); } catch { after = null; }
        let outcome = "none";
        if (!after) outcome = "navigation";
        else if (after.href !== before.href) outcome = after.href.split("#")[0] === before.href.split("#")[0] ? "hash" : "navigation";
        else if (events.nav > e0.nav) outcome = "navigation";
        else if (after.open > before.open || others.size > t0) outcome = "new-tab";
        else if (events.dialog > e0.dialog) outcome = "dialog";
        else if (events.download > e0.download) outcome = "download";
        else if (events.chooser > e0.chooser) outcome = "file-chooser";
        else if (after.aria > before.aria) outcome = "aria";
        else if (after.dom > before.dom) outcome = "dom";
        k.sampled++; row.clicked++;
        k.outcomes.push(outcome);
        if (outcome === "none") k.dead++;
        if (outcome !== "none") fresh = false;
        for (const t of others) { try { await cdp.send("Target.closeTarget", { targetId: t }); } catch { /* gone */ } }
        others.clear();
        if (outcome === "navigation" || outcome === "hash" || outcome === "new-tab" || outcome === "dialog" || !after) { units = await load(); fresh = true; }
        else if (outcome !== "none") { await s("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await s("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(80); }
      }
      if (row.partial) break;
    }
    for (const k of kinds.values()) {
      const out: Kind = { kind: k.kind, tag: k.tag, why: k.why, interactive: k.interactive, count: k.count, sampled: k.sampled, dead: k.dead,
        outcome: k.outcomes.find((o) => !SKIPS.includes(o) && o !== "none") || (k.outcomes.includes("none") ? "none" : "not clicked" + (k.outcomes[0] ? ` (${k.outcomes[0]})` : "")), text: k.text, path: k.path };
      if (k.dead) row.dead.push(out);
      else if (!k.interactive && k.sampled) row.bare.push(out);
      // Never clicked though it was there to click (hidden, gone or under another element by now): not passed, said.
      // A container its own controls cover wholly (covered) has no dead area: that one passes.
      else if (!k.sampled && k.outcomes.some((o) => o !== "covered")) row.unclicked.push(out);
      else row.live.push(out);
    }
  } catch (e) {
    row.error = said(e);
  } finally {
    cdp.unlisten(listener);
    try { await cdp.send("Target.closeTarget", { targetId }); } catch { /* gone */ }
    for (const t of others) { try { await cdp.send("Target.closeTarget", { targetId: t }); } catch { /* gone */ } }
    if (browserContextId) { try { await cdp.send("Target.disposeBrowserContext", { browserContextId }); } catch { /* gone */ } }
  }
  return row;
}

/** The whole request: each target served in turn, each page probed. */
export async function probe<P extends PageSpec>(req: ProbeRequest<P>, hooks: Hooks<P> = {}): Promise<ProbeAnswer> {
  const answer: ProbeAnswer = { kind: KIND, ok: false, browser: null, targets: [] };
  if (!req.browser || !existsSync(req.browser)) { answer.error = `no browser at ${req.browser || "(none given)"}`; return answer; }
  const opts: Options = { theme: req.theme || "light", width: req.width || 1280, height: req.height || 900, timeoutMs: req.timeout_ms || 20000,
    phone: !!req.phone_menu, phoneFaults: !!req.phone_faults, settleMs: req.settle_ms ?? 600, hoverMs: req.hover_ms ?? 120, clickMs: req.click_ms ?? 600, perKind: req.per_kind || 2, budgetMs: req.page_budget_ms || 120000,
    typing: req.typing || false, typingMs: req.typing_budget_ms || 30000, slowMs: req.slow_ms ?? 0, leaves: !!req.leaves, shots: null };
  if (req.shots && req.shots.dir) {
    const dir = resolve(req.shots.dir);
    try { mkdirSync(dir, { recursive: true }); } catch (e) { answer.error = `shots: ${dir}: ${said(e)}`; return answer; }
    opts.shots = { dir, fullPage: !!req.shots.full_page, used: new Set() };
    answer.shots = { dir };
  }
  // The whole run ends by total_ms (default 10 min): a browser that hangs or a machine too slow is an error that says
  // so, never a run that waits for ever nor a pass.
  const totalMs = req.total_ms || 600000, end = Date.now() + totalMs;
  // a page's typing pass stops before the run does, so that what it found is said
  const inTime = () => ({ ...opts, typingMs: Math.max(1000, Math.min(opts.typingMs, end - Date.now() - Math.min(20_000, totalMs / 4))) });
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, ko) => { timer = setTimeout(() => ko(new Error(`the probe did not end in ${totalMs} ms (a slow machine or a hung browser): run one target alone`)), totalMs); });
  let cdp: Cdp;
  try {
    try { cdp = await Promise.race([launch(req.browser, { width: opts.width, height: opts.height }), deadline]); }
    catch (e) { answer.error = said(e); return answer; }
    answer.browser = cdp.version;
    let current: PageRow | null = null;
    const following: Hooks<P> = { ...hooks, started: (row) => { current = row; hooks.started?.(row); } };
    const run = async () => {
      await cdp.send("Target.setDiscoverTargets", { discover: true });
      for (const t of req.targets || []) {
        const out: ProbeAnswer["targets"][number] = { name: t.name, pages: [] };
        answer.targets.push(out);
        const { server, origin } = t.origin ? { server: null, origin: liveOrigin(t.origin) } : await serve(t.mounts || []);
        if (t.origin) await seed(origin, t.seed);
        try { for (const p of t.pages || []) { out.pages.push(await probePage(cdp, origin, p, inTime(), following, t.name)); current = null; } }
        finally { if (server) server.close(); }
      }
    };
    try { await Promise.race([run(), deadline]); answer.ok = true; }
    catch (e) {
      answer.error = said(e);
      // Copies: the page under way still runs until the browser is closed, and would write its own end over what is given.
      answer.targets = structuredClone(answer.targets);
      const cut = structuredClone(current as PageRow | null);
      const pass = cut?.slow ?? cut?.typing;
      if (cut && pass) { pass.partial ??= `cut short after ${pass.clicked} click(s)`; answer.targets.at(-1)!.pages.push(cut); }
    }
    finally { await cdp.close(); }
  } finally { clearTimeout(timer); }
  return answer;
}

/** A phone's width, the narrowest one the pages are drawn for. */
export const PHONE = { width: 390, height: 844 };

/** The page's script that names each menu entry a phone does not show: out of the window, or cut by a box that scrolls sideways. */
export function cutMenu(scope?: string): string {
  return `(() => {
    const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : "document"} || document, cut = [];
    for (const e of root.querySelectorAll('nav a, nav button, [role="navigation"] a, [role="navigation"] button, [role="tab"], .tabs > a, .tabs > button')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden' || e.closest('dialog:not([open]), [inert], [hidden], [aria-hidden="true"]')) continue;
      let left = 0, right = innerWidth;
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX === 'visible') continue;
        const b = p.getBoundingClientRect(); left = Math.max(left, b.left); right = Math.min(right, b.right);
      }
      const t = (e.getAttribute('aria-label') || e.textContent).trim().replace(/\\s+/g, ' ').slice(0, 40);
      if ((r.left < left - 1 || r.right > right + 1) && !cut.includes(t)) cut.push(t);
    }
    return cut;
  })()`;
}

/** A page's screenshot file name: its target and label, lowercase, a number added when the name is taken. */
export function shotName(target: string, label: string, used = new Set<string>()): string {
  const base = `${target || "page"}-${label || "page"}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "page";
  let name = `${base}.png`;
  for (let n = 2; used.has(name); n++) name = `${base}-${n}.png`;
  used.add(name);
  return name;
}

/** The origin of an app already running on this machine: 127.0.0.1 only, the one host the probe's browser resolves. */
export function liveOrigin(value: string): string {
  let u: URL | null = null;
  try { u = new URL(value); } catch { /* said below */ }
  if (!u || u.protocol !== "http:" || u.hostname !== "127.0.0.1" || !u.port) throw new Error(`origin ${value}: only an app running on this machine, http://127.0.0.1:<port>`);
  return u.origin;
}

/** An app's examples, sent to it before its pages are opened. Throws on the first one refused. */
export async function seed(origin: string, requests?: readonly Example[]): Promise<void> {
  for (const r of requests || []) {
    const res = await fetch(origin + r.path, { method: r.method || "POST", headers: { "content-type": "application/json", origin }, body: r.body === undefined ? undefined : JSON.stringify(r.body) });
    if (!res.ok) throw new Error(`seed ${r.method || "POST"} ${r.path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}
