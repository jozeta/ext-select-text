// Runs background.js in a fresh VM context with a fake `chrome`, so the badge
// logic can be tested without a browser. A "restart" is a new context that
// shares the same storage.session, like Chrome stopping and starting the worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function fakeSession() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return structuredClone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(items) { Object.assign(data, structuredClone(items)); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

function startWorker(session) {
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  const badge = {};
  const sent = []; // chrome.tabs.sendMessage calls
  const chrome = {
    storage: { session, sync: { get: async (d) => d, set: async () => {} } },
    runtime: { onMessage: on('message'), onInstalled: on('installed') },
    tabs: { onRemoved: on('removed'), sendMessage: async (tabId, msg) => { sent.push([tabId, msg]); } },
    commands: { onCommand: on('command') },
    contextMenus: { create() {}, onClicked: on('menu') },
    action: {
      async setBadgeText({ tabId, text }) { badge[tabId] = text; },
      async setBadgeBackgroundColor() {},
      async setBadgeTextColor() {},
      async setTitle() {},
    },
  };
  const context = vm.createContext({
    chrome,
    console,
    setTimeout,
    structuredClone,
    trustedTypes: { createPolicy: (_n, p) => p },
  });
  context.globalThis = context;
  context.importScripts = (f) => vm.runInContext(read(f), context);
  vm.runInContext(read('background.js'), context);
  // documentId identifies the frame's document, as Chrome's MessageSender does (default: one per frame).
  const send = (tabId, frameId, msg, documentId = `doc-${tabId}-${frameId}`, documentLifecycle = 'active') =>
    listeners.message({ type: 'counts', ...msg }, { tab: { id: tabId }, frameId, documentId, documentLifecycle });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { listeners, badge, send, settle, sent };
}

test('badge: counts of all frames are summed', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 5, top: true });
  w.send(1, 3, { selection: 0, watch: 2 });
  await w.settle();
  assert.equal(w.badge[1], '7');
});

test('badge: counts survive a service-worker restart', async () => {
  const session = fakeSession();
  const first = startWorker(session);
  first.send(1, 0, { selection: 0, watch: 5, top: true });
  first.send(1, 3, { selection: 0, watch: 2 });
  await first.settle();

  // Chrome stops the idle worker; the iframe later reports again.
  const second = startWorker(session);
  second.send(1, 3, { selection: 0, watch: 1 });
  await second.settle();
  assert.equal(second.badge[1], '6', 'the top frame\'s 5 watch matches must not be forgotten');
});

test('badge: a reset from the top frame forgets the previous page\'s frames', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 5, top: true });
  w.send(1, 3, { selection: 0, watch: 2 });
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-next-page'); // a new page's document
  await w.settle();
  assert.equal(w.badge[1], '');
});

test('badge: a closed tab\'s counts are removed from session storage', async () => {
  const session = fakeSession();
  const w = startWorker(session);
  w.send(1, 0, { selection: 0, watch: 5, top: true });
  await w.settle();
  w.listeners.removed(1);
  await w.settle();
  assert.deepEqual(Object.keys(session.data), []);
});

test('reset: sent by a top-frame script at document_start, before any iframe can report', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const starters = manifest.content_scripts.filter((c) => c.run_at === 'document_start');
  assert.equal(starters.length, 1);
  assert.deepEqual(starters[0].js, ['page-start.js']);
  assert.notEqual(starters[0].all_frames, true, 'top frame only');

  const sent = [];
  const context = vm.createContext({
    chrome: { runtime: { sendMessage: async (m) => { sent.push(m); } } },
    document: { prerendering: false, addEventListener() {} },
  });
  vm.runInContext(read('page-start.js'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'counts', selection: 0, watch: 0, top: true, reset: true }]);
});

test('reset: only page-start.js sends it; content.js never does (it could wipe iframe counts)', () => {
  assert.doesNotMatch(read('content.js'), /reset:\s*true/);
});

test('gone: a frame that leaves removes only its own document\'s counts', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 5, top: true });
  w.send(1, 3, { selection: 0, watch: 2 });
  w.send(1, 3, { gone: true });
  await w.settle();
  assert.equal(w.badge[1], '5');
});

test('gone: a late message from the page being left does not wipe the page that came back', async () => {
  const w = startWorker(fakeSession());
  // Back/forward: page A (doc-A) is restored and reports, then page B's pagehide arrives late.
  w.send(1, 0, { selection: 0, watch: 2, top: true }, 'doc-A');
  w.send(1, 0, { gone: true, top: true }, 'doc-B');
  await w.settle();
  assert.equal(w.badge[1], '2');
});

test('gone: messages after the tab closed leave nothing in session storage', async () => {
  const session = fakeSession();
  const w = startWorker(session);
  w.send(1, 0, { selection: 0, watch: 5, top: true });
  w.send(1, 3, { selection: 0, watch: 2 });
  await w.settle();
  w.listeners.removed(1);
  w.send(1, 0, { gone: true, top: true });
  w.send(1, 3, { gone: true });
  await w.settle();
  assert.deepEqual(Object.keys(session.data), []);
});

test('top document: when frame 0 comes from a new document, stale frames go and all frames recount', async () => {
  const w = startWorker(fakeSession());
  // Page B: reset at document_start, an iframe with 3 matches. B's renderer then dies, so no "gone".
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-B');
  w.send(1, 7, { selection: 0, watch: 3 }, 'doc-B7');
  await w.settle();
  assert.equal(w.badge[1], '3');
  // Back: page A comes back from the cache and its top frame reports, flagged as restored.
  w.send(1, 0, { selection: 0, watch: 2, top: true, restored: true }, 'doc-A');
  await w.settle();
  assert.equal(w.badge[1], '2', 'B\'s iframe is no longer counted');
  assert.deepEqual(JSON.parse(JSON.stringify(w.sent)), [[1, { type: 'recount' }]]);
});

test('top document: the same top document reporting again asks for no recount', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-A');
  w.send(1, 0, { selection: 0, watch: 2, top: true }, 'doc-A');
  w.send(1, 4, { selection: 0, watch: 1 }, 'doc-A4');
  await w.settle();
  assert.equal(w.badge[1], '3');
  assert.deepEqual(w.sent, []);
});

test('top document: survives a service-worker restart', async () => {
  const session = fakeSession();
  const first = startWorker(session);
  first.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-A');
  first.send(1, 4, { selection: 0, watch: 1 }, 'doc-A4');
  await first.settle();
  const second = startWorker(session);
  second.send(1, 0, { selection: 0, watch: 2, top: true }, 'doc-A');
  await second.settle();
  assert.equal(second.badge[1], '3', 'same top document after the restart: the iframe stays');
  assert.deepEqual(second.sent, []);
});

test('top document: a late report from the page being left is ignored', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-A');
  w.send(1, 0, { selection: 0, watch: 1, top: true }, 'doc-A');
  // Navigation to B: B's reset arrives first, then A's debounced selection count arrives late.
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-B');
  w.send(1, 0, { selection: 4, watch: 1, top: true }, 'doc-A');
  await w.settle();
  assert.equal(w.badge[1], '', 'page B has no matches; A\'s late 4 must not show');
  assert.deepEqual(w.sent, []);
});

test('top document: with no top page known yet, the first report is adopted', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 3, top: true }, 'doc-A');
  await w.settle();
  assert.equal(w.badge[1], '3');
});

test('prerender: a page Chrome prerenders in the background never touches the live page\'s badge', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-A');
  w.send(1, 0, { selection: 0, watch: 5, top: true }, 'doc-A');
  // The prerendered page (frame 9) sends a reset and its own counts.
  w.send(1, 9, { selection: 0, watch: 0, top: true, reset: true }, 'doc-P', 'prerender');
  w.send(1, 9, { selection: 0, watch: 3, top: true }, 'doc-P', 'prerender');
  await w.settle();
  assert.equal(w.badge[1], '5');
});

test('prerender: when the prerendered page is opened, it is adopted and every frame recounts', async () => {
  const w = startWorker(fakeSession());
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true }, 'doc-A');
  w.send(1, 0, { selection: 0, watch: 5, top: true }, 'doc-A');
  // Activation: the page is now frame 0 and page-start.js announces it.
  w.send(1, 0, { selection: 0, watch: 0, top: true, restored: true }, 'doc-P');
  await w.settle();
  assert.equal(w.badge[1], '');
  assert.deepEqual(JSON.parse(JSON.stringify(w.sent)), [[1, { type: 'recount' }]]);
  w.send(1, 0, { selection: 12, watch: 0, top: true }, 'doc-P');
  await w.settle();
  assert.equal(w.badge[1], '12');
});

test('prerender: page-start.js waits until the page is opened, then announces it as restored', () => {
  const sent = [];
  const listeners = {};
  const context = vm.createContext({
    chrome: { runtime: { sendMessage: async (m) => { sent.push(m); } } },
    document: { prerendering: true, addEventListener: (type, fn) => { listeners[type] = fn; } },
  });
  vm.runInContext(read('page-start.js'), context);
  assert.equal(sent.length, 0, 'nothing while prerendering');
  listeners.prerenderingchange();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'counts', selection: 0, watch: 0, top: true, restored: true }]);
});
