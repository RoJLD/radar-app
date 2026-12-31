// What makes a page hard to use on a phone, read in the page itself (./probe.ts lays it out at a phone's width, with a
// finger for a pointer). Nothing is clicked. Each fault is a short text:
//   - no viewport tag: a phone then draws the page 980 px wide and shrinks it;
//   - the page scrolls sideways;
//   - a sentence squeezed into a third of the screen, as beside a side bar that stayed open;
//   - a block that goes past the edge, or a control cut by it, unless it is in a box that scrolls sideways;
//   - a control too small for a finger: under 24 px one way (WCAG 2.5.8), or under 44 px both ways (--ui-target). A
//     link inside a sentence keeps its size, a box to tick counts with its label.
// What it does not see: a text too pale or too small, a menu that hides what matters, a real phone's keyboard.

export const FINGER = 44, FINGER_LEAST = 24;

/** The page's script that names its faults, 20 at most. */
export function phoneFaults(scope?: string): string {
  return `(() => {
    const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : "document.body"} || document.body;
    const wide = document.documentElement.clientWidth, out = [], past = [];
    const said = (e) => {
      const text = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || e.id || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
      return e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : '') + (text ? ' « ' + text + ' »' : '');
    };
    const shown = (e, r) => r.width >= 2 && r.height >= 2 && getComputedStyle(e).visibility !== 'hidden'
      && !e.closest('dialog:not([open]), [inert], [hidden], [aria-hidden="true"]');
    // The nearest box around e that holds back what is wider than itself: it scrolls, or it cuts.
    const held = (e) => {
      for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const x = getComputedStyle(p).overflowX, b = p.getBoundingClientRect();
        if (x === 'visible' || b.right > wide + 1 || b.left < -1) continue;
        return x === 'auto' || x === 'scroll' ? 'scrolls' : 'cuts';
      }
      return null;
    };
    const CONTROL = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"]';
    const all = [root, ...root.querySelectorAll('*')].filter((e) => !(e.closest('svg') && e.tagName.toLowerCase() !== 'svg'));

    if (!document.querySelector('meta[name="viewport"][content*="width"]')) out.push('no <meta name="viewport" content="width=device-width, initial-scale=1">');
    const over = document.documentElement.scrollWidth - wide;
    if (over > 1) out.push('the page scrolls sideways, ' + over + ' px');

    for (const e of all) {
      const r = e.getBoundingClientRect();
      if (!shown(e, r)) continue;
      // Its own words, not its children's: a card is judged by its sentences.
      const words = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\\s+/g, ' ').trim();
      if (words.length >= 60 && getComputedStyle(e).display !== 'inline' && r.width < wide * 0.35) out.push(said(e) + ' has ' + Math.round(r.width) + ' px of the ' + wide + ' for a whole sentence');
      // Past an edge, and partly on the screen: a drawer kept wholly outside is closed.
      const px = Math.round(Math.max(r.right - wide, -r.left));
      if (px > 1 && r.left < wide && r.right > 0 && !past.some((p) => p.contains(e))) {
        const by = held(e);
        // A halo behind the page: no word, no finger. Where it widens the page, that is said above.
        if (getComputedStyle(e).pointerEvents === 'none' && !(e.textContent || '').trim() && !e.querySelector(CONTROL)) continue;
        if (by === null || (by === 'cuts' && e.matches(CONTROL))) { past.push(e); out.push(said(e) + ' goes ' + px + ' px past the edge'); }
      }
    }
    for (const e of all) {
      if (!e.matches(CONTROL) || e.matches('input[type="hidden"], :disabled')) continue;
      let r = e.getBoundingClientRect();
      if (!shown(e, r)) continue;
      if (e.matches('a') && getComputedStyle(e).display === 'inline' && (e.parentElement.textContent || '').trim().length > (e.textContent || '').trim().length) continue;
      let w = r.width, h = r.height;
      for (const l of e.labels || []) { const b = l.getBoundingClientRect(); w = Math.max(w, b.width); h = Math.max(h, b.height); }
      if (Math.min(w, h) < ${FINGER_LEAST} - 0.5 || Math.max(w, h) < ${FINGER} - 0.5) out.push(said(e) + ' is ' + Math.round(w) + ' x ' + Math.round(h) + ' px, small for a finger');
    }
    return out.length > 20 ? [...out.slice(0, 20), 'and ' + (out.length - 20) + ' more'] : out;
  })()`;
}
