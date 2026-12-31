// The kit's controls in each of their states, in each of an app's palettes, by day and by night, read in this machine's own
// browser. A check of a page sees it at rest: a button under the pointer, held down, or a field that is off is never read
// there. Nothing is drawn again here: the rules of ui/base.css that say :hover, :focus-visible, :active and :disabled are
// played on an attribute (data-preview), so a state the kit gains is read without a line added. Each fault is a short text:
//   - a text under 4.5 to 1 on what is behind it (axe-core, the kit's own copy), a field's example words too;
//   - the edge of a field, or the frame that follows the keyboard, under 3 to 1 (WCAG 1.4.11), or no frame at all;
//   - a control that looks the same held down, or turned off, as at rest.
// What it does not see: the app's own controls, a real page around them, a colour under a picture.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findBrowser, launch, serve, type Cdp } from "./browser.ts";

export { findBrowser } from "./browser.ts";

export interface StatesProbe {
  /** The kit's ui folder, as the app holds it: tokens.css, base.css and vendor/axe-core/axe.js. */
  ui: string;
  /** The app's colours, web/look.css. Without it, the kit's own. */
  look?: string;
  /** The browser to use, else the machine's own (findBrowser). */
  browser?: string;
}

const STATES = { "": "at rest", hover: "under the pointer", "focus-visible": "reached by the keyboard", active: "held down", disabled: "turned off" };
// [its name, its markup, the states it does not have]
const PIECES: [string, string, string[]?][] = [
  ["button", '<button type="button">Cancel</button>'],
  ["main button", '<button type="button" class="btn primary">Save</button>'],
  ["chosen button", '<span class="seg" role="group" aria-label="Period"><button type="button" aria-pressed="true">Week</button><button type="button" aria-pressed="false">Month</button></span>'],
  ["open tab", '<span role="tablist" aria-label="Views"><span role="tab" tabindex="0" aria-selected="true">List</span><span role="tab" tabindex="-1" aria-selected="false">Map</span></span>', ["disabled"]],
  ["link", '<a href="#a">See the recipe</a>', ["disabled"]],
  ["top bar", '<nav class="ui-bar" aria-label="Pages"><a href="#a" aria-current="page">Stock</a><a href="#b">List</a></nav>', ["disabled"]],
  ["field", '<input aria-label="Name" value="Lentils" placeholder="Such as lentils">'],
  ["list", '<select aria-label="Place"><option>Kitchen</option></select>'],
  ["field in error", '<input aria-label="Count" aria-invalid="true" value="many">'],
  ["success", '<span data-ui-state="ok">Saved</span>', ["hover", "focus-visible", "active", "disabled"]],
  ["failure", '<span data-ui-state="error">Not saved</span>', ["hover", "focus-visible", "active", "disabled"]],
];

/** The palettes a look.css names, in its order; one without a name when it only writes :root. */
export function palettes(css: string): string[] {
  const named = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\[data-palette=["']?([a-z0-9-]+)["']?\]/g)].map((m) => m[1]!);
  return named.length ? [...new Set(named)] : [""];
}

// Run in the page: the states pinned, the pieces laid, the faults named.
const READ = `(async (STATES, PIECES, looks) => {
  for (const sheet of document.styleSheets) {
    if (!sheet.href || !sheet.href.endsWith('/ui/base.css')) continue;
    const walk = (list) => {
      for (let i = list.cssRules.length - 1; i >= 0; i--) {
        const r = list.cssRules[i];
        if (!r.selectorText) { if (r.cssRules) walk(r); continue; }
        const twin = r.selectorText.replace(/:(hover|focus-visible|active|disabled)\\b/g, '[data-preview="$1"]');
        if (twin !== r.selectorText) list.insertRule(twin + ' { ' + r.style.cssText + ' }', i + 1);
      }
    };
    walk(sheet);
  }
  const main = document.querySelector('main');
  for (const [id, name] of looks) for (const scheme of ['light', 'dark']) {
    const box = document.createElement('section');
    box.style.cssText = 'padding:16px;background:var(--ui-bg);color:var(--ui-ink);color-scheme:' + scheme;
    if (id !== null) box.setAttribute('data-states-look', '');
    if (id) box.dataset.palette = id;
    box.dataset.name = name + ', by ' + (scheme === 'light' ? 'day' : 'night');
    for (const [piece, html, without = []] of PIECES) for (const [state, words] of Object.entries(STATES)) {
      if (without.includes(state)) continue;
      const cell = document.createElement('p');
      cell.dataset.piece = piece; cell.dataset.state = state; cell.dataset.case = piece + ' ' + words;
      cell.innerHTML = html;
      const el = cell.querySelector('button, a, input, select, [role=tab]');
      if (el && state) { el.dataset.preview = state; if (state === 'disabled') el.disabled = true; }
      box.append(cell);
    }
    main.append(box);
  }
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data]; };
  const light = (c) => c.slice(0, 3).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
  const out = [];
  const say = (el, what) => out.push(el.closest('section').dataset.name + ': ' + el.closest('[data-case]').dataset.case + ', ' + what);
  const two = (n) => (Math.floor(n * 100) / 100).toFixed(2);

  const run = await axe.run(main, { runOnly: ['color-contrast'], resultTypes: ['violations'] });
  for (const v of run.violations) for (const n of v.nodes) {
    const d = (n.any[0] || {}).data || {};
    say(document.querySelector(n.target[0]), 'its text is ' + d.contrastRatio + ' to 1, for 4.5 (' + d.fgColor + ' on ' + d.bgColor + ')');
  }
  for (const el of main.querySelectorAll('input[placeholder]:not([data-preview])')) {
    const r = ratio(rgba(getComputedStyle(el, '::placeholder').color), behind(el));
    if (r < 4.5) say(el, 'its example words are ' + two(r) + ' to 1, for 4.5');
  }
  for (const el of main.querySelectorAll('[data-preview="focus-visible"]')) {
    const s = getComputedStyle(el);
    if (s.outlineStyle === 'none' || !parseFloat(s.outlineWidth)) { say(el, 'no frame shows where the keyboard is'); continue; }
    const r = ratio(rgba(s.outlineColor), behind(parseFloat(s.outlineOffset) < 0 ? el : el.parentElement));
    if (r < 3) say(el, 'its frame is ' + two(r) + ' to 1, for 3');
  }
  for (const el of main.querySelectorAll('input:not([data-preview]), select:not([data-preview])')) {
    const s = getComputedStyle(el), r = ratio(rgba(s.borderTopColor), behind(el.parentElement));
    if (!parseFloat(s.borderTopWidth) || r < 3) say(el, 'its edge is ' + two(parseFloat(s.borderTopWidth) ? r : 1) + ' to 1, for 3');
  }
  const face = (el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.color, s.borderTopColor, s.opacity, s.filter, s.translate, s.transform, s.boxShadow].join('|'); };
  for (const [state, pieces] of [['active', ['button', 'main button']], ['disabled', ['button', 'main button', 'field', 'list']]])
    for (const el of main.querySelectorAll('[data-preview="' + state + '"]')) {
      const { piece } = el.closest('[data-case]').dataset;
      if (!pieces.includes(piece)) continue;
      const rest = [...el.closest('section').querySelectorAll('[data-state=""]')].find((c) => c.dataset.piece === piece).firstElementChild;
      if (face(el) === face(rest)) say(el, 'it looks as it does at rest');
    }
  return { out, cases: main.querySelectorAll('[data-case]').length };
})`;

/** Every fault of the kit's controls in their states, `[]` when there is none. It throws where there is no browser, and
 *  when the page could not be read: a check that read nothing never passes. */
export async function statesFaults({ ui, look, browser = findBrowser() }: StatesProbe): Promise<string[]> {
  if (!browser) throw new Error("no Chrome, Chromium or Edge on this machine (findBrowser)");
  for (const f of ["tokens.css", "base.css", "vendor/axe-core/axe.js"]) if (!existsSync(join(ui, f))) throw new Error(`${join(ui, f)} is not there`);
  const css = look === undefined ? null : readFileSync(look, "utf8");
  // An app's :root is played on its own part of the page, so the kit's colours stay beside it.
  const looks: [string | null, string][] = [[null, "the kit's colours"], ...(css === null ? [] : palettes(css).map((p): [string, string] => [p, p || "the app's colours"]))];
  const dir = mkdtempSync(join(tmpdir(), "hub-states-"));
  let served: { server: Server; origin: string } | undefined, cdp: Cdp | undefined;
  try {
    writeFileSync(join(dir, "look.css"), (css ?? "").replace(/:root\b/g, "[data-states-look]"));
    writeFileSync(join(dir, "index.html"), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>States</title>
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/base.css"><link rel="stylesheet" href="/look.css">
<style>* { transition: none !important; animation: none !important }</style><script src="/ui/vendor/axe-core/axe.js"></script></head><body><main></main></body></html>`);
    served = await serve([{ prefix: "/", dir }, { prefix: "/ui", dir: ui }]);
    cdp = await launch(browser);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    const loaded = cdp.once("Page.loadEventFired", sessionId, 60_000);
    await Promise.all([loaded, cdp.send("Page.navigate", { url: `${served.origin}/` }, sessionId)]);
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression: `${READ}(${JSON.stringify(STATES)}, ${JSON.stringify(PIECES)}, ${JSON.stringify(looks)})`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (exceptionDetails) throw new Error(`the states were not read: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    const { out, cases } = result.value as { out: string[]; cases: number };
    if (!cases) throw new Error("the states were not read: no control was laid");
    return out;
  } finally {
    await cdp?.close();
    served?.server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
