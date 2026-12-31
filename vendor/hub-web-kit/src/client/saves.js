// A page's changes, saved one after the other: each one waits for the answer to the one before it. A browser module in
// plain JavaScript, served as it is.
//
//   const saves = createSaves();                                as the page starts, one for the page
//   saves.run(() => api.patch(id, { name }))                    sent when its turn comes; answers what it answers
//   saves.run(() => api.patch(id, { shape: larger(plan) }))     worked out then too, from what the last answer said
//
// Without it, on a slow server or a phone far from it, two changes are under way at once: the second one says again what
// the first had changed (a whole record sent), is worked out from what the page held before it, or arrives first.
//
// Work out what depends on the last answer inside run(), and read a field's value before it: by its turn, the page may have
// been drawn again. A change that fails rejects its own run(), as the app's call does, and those behind it still go: an app
// whose changes build on each other checks inside run() that the one before it was saved. One whose answer never comes holds
// the others back: give the calls a time limit. And never wait for a run() inside another one: it waits for that one.
//
// Changes wait in the page alone, so one that is closed loses them. While any does, the browser asks before it closes the
// page, or loads another in its place. A phone that ends the page in the background asks nothing: an app that must keep its
// changes then takes the outbox (./outbox.js) or the records (./records.js).
//
//   saves.track(promise)     a change sent some other way counts too: the browser asks while it is not over
//   saves.waiting()          how many are not over
//   saves.idle()             resolves once none is

/** @param {{ window?: Pick<Window, "addEventListener" | "removeEventListener"> }} [options] */
export function createSaves({ window: page = globalThis.window } = {}) {
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  let count = 0;
  /** @type {(() => void)[]} */
  let idlers = [];
  const ask = (/** @type {any} */ e) => { e.preventDefault(); e.returnValue = true; }; // older browsers read returnValue

  function over() {
    count -= 1;
    if (count) return;
    // held only while something waits: a page that listens for nothing comes back at once with the browser's « back »
    page.removeEventListener("beforeunload", ask);
    const told = idlers;
    idlers = [];
    for (const tell of told) tell();
  }

  /** @template T @param {T | Promise<T>} sent @returns {Promise<T>} */
  function track(sent) {
    const change = Promise.resolve(sent);
    if (!count) page.addEventListener("beforeunload", ask);
    count += 1;
    // the promise given back is the one that fails: a failure no one looks at is still told to the page's own error handler
    return change.then((v) => { over(); return v; }, (e) => { over(); throw e; });
  }

  return {
    track,
    /** @template T @param {() => T | Promise<T>} work @returns {Promise<T>} */
    run(work) {
      const mine = last.then(work);
      last = mine.catch(() => {});
      return track(mine);
    },
    waiting: () => count,
    /** @returns {Promise<void>} */
    idle: () => (count ? new Promise((tell) => { idlers.push(() => tell()); }) : Promise.resolve()),
  };
}
