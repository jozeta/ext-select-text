// Decides when to re-scan the page after it changes (no DOM, testable in Node).
//
// - debounce: wait this long after the last change, so a burst of changes
//   (a React re-render, a batch of new rows) becomes one scan.
// - maxWait: but never wait longer than this after the first change, so a
//   page that changes constantly (a ticking clock) still gets scanned.
// - minGap / costFactor: after a scan, wait at least max(minGap, costFactor x
//   how long the scan took). A heavy page that takes 50 ms to scan is scanned
//   at most every 500 ms; one taking 200 ms at most every 2 s.
(function (root) {
  'use strict';

  function createScheduler(run, options = {}) {
    const {
      debounce = 300,
      maxWait = 1000,
      minGap = 500,
      costFactor = 10,
      now = () => performance.now(),
      setTimer = (fn, ms) => setTimeout(fn, ms),
      clearTimer = (id) => clearTimeout(id),
    } = options;

    let timer = null;
    let firstChangeAt = null;
    let nextAllowedAt = 0;

    function fire() {
      timer = null;
      firstChangeAt = null;
      const start = now();
      try {
        run();
      } finally {
        const end = now();
        nextAllowedAt = end + Math.max(minGap, (end - start) * costFactor);
      }
    }

    function notify() {
      const t = now();
      if (firstChangeAt === null) firstChangeAt = t;
      const due = Math.max(Math.min(t + debounce, firstChangeAt + maxWait), nextAllowedAt);
      if (timer !== null) clearTimer(timer);
      timer = setTimer(fire, due - t);
    }

    function cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      firstChangeAt = null;
    }

    function flush() {
      cancel();
      fire();
    }

    return { notify, cancel, flush, isPending: () => timer !== null };
  }

  const api = { createScheduler };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SelectTextScheduler = api;
  }
})(globalThis);
