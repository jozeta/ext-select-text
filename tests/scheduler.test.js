const test = require('node:test');
const assert = require('node:assert/strict');
const { createScheduler } = require('../scheduler.js');

// Fake clock + timers so timing is deterministic.
function fakeClock() {
  let now = 0;
  let timers = [];
  let nextId = 1;
  return {
    now: () => now,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ id, at: now + Math.max(0, ms), fn }); return id; },
    clearTimer: (id) => { timers = timers.filter((t) => t.id !== id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
    set: (t) => { now = t; },
  };
}

function setup(opts = {}, runCost = 0) {
  const clock = fakeClock();
  const runs = [];
  const s = createScheduler(() => {
    runs.push(clock.now());
    clock.set(clock.now() + runCost); // simulate how long a scan takes
  }, { debounce: 300, maxWait: 1000, minGap: 500, costFactor: 10, ...opts, ...clock });
  return { clock, runs, s };
}

test('a single change runs once after the debounce', () => {
  const { clock, runs, s } = setup();
  s.notify();
  clock.advance(299);
  assert.deepEqual(runs, []);
  clock.advance(1);
  assert.deepEqual(runs, [300]);
  clock.advance(5000);
  assert.equal(runs.length, 1);
});

test('a burst of changes is batched into one run', () => {
  const { clock, runs, s } = setup();
  for (let i = 0; i < 10; i++) { s.notify(); clock.advance(50); }
  clock.advance(1000);
  assert.equal(runs.length, 1);
});

test('constant changes still run at least every maxWait', () => {
  const { clock, runs, s } = setup();
  for (let i = 0; i < 100; i++) { s.notify(); clock.advance(100); } // 10 s of changes
  // first run at 1000 ms (maxWait), then limited by maxWait / minGap
  assert.equal(runs[0], 1000);
  assert.ok(runs.length >= 5 && runs.length <= 10, `runs: ${runs.length}`);
});

test('slow scans back off: next run waits costFactor x scan time', () => {
  const { clock, runs, s } = setup({}, 200); // each scan takes 200 ms -> 2000 ms gap
  for (let i = 0; i < 100; i++) { s.notify(); clock.advance(100); } // 10 s (+ scan time)
  for (let i = 1; i < runs.length; i++) {
    assert.ok(runs[i] - runs[i - 1] >= 2200, `gap ${runs[i] - runs[i - 1]}`);
  }
});

test('cancel drops a pending run', () => {
  const { clock, runs, s } = setup();
  s.notify();
  s.cancel();
  clock.advance(5000);
  assert.deepEqual(runs, []);
});

test('flush runs immediately and clears the pending run', () => {
  const { clock, runs, s } = setup();
  s.notify();
  s.flush();
  assert.deepEqual(runs, [0]);
  clock.advance(5000);
  assert.equal(runs.length, 1);
});
