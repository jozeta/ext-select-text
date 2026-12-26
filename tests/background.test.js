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
  const chrome = {
    storage: { session, sync: { get: async (d) => d, set: async () => {} } },
    runtime: { onMessage: on('message'), onInstalled: on('installed') },
    tabs: { onRemoved: on('removed'), sendMessage: async () => null },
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
  const send = (tabId, frameId, msg) => listeners.message({ type: 'counts', ...msg }, { tab: { id: tabId }, frameId });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { listeners, badge, send, settle };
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
  w.send(1, 0, { selection: 0, watch: 0, top: true, reset: true });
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
  const context = vm.createContext({ chrome: { runtime: { sendMessage: async (m) => { sent.push(m); } } } });
  vm.runInContext(read('page-start.js'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'counts', selection: 0, watch: 0, top: true, reset: true }]);
});

test('reset: content.js sends it only on a back/forward-cache restore, never on a normal load', () => {
  // A reset at document_idle could wipe counts iframes already reported; page-start.js does that
  // job at document_start. The one reset left in content.js is in the pageshow (persisted) handler.
  const src = read('content.js');
  assert.equal(src.match(/reset:\s*true/g)?.length, 1);
  const handler = src.slice(src.indexOf("addEventListener('pageshow'"));
  assert.ok(handler.indexOf('event.persisted') < handler.indexOf('reset: true'), 'inside the persisted pageshow handler');
  assert.ok(src.indexOf("addEventListener('pageshow'") < src.indexOf('reset: true'));
});
