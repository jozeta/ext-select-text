// End-to-end tests: loads the real unpacked extension into headless Chrome for
// Testing and drives the popup and a fixture page over the DevTools protocol.
//
//   node tests/e2e/run.mjs                 # run the tests
//   node tests/e2e/run.mjs --screenshots   # also refresh docs/screenshots/*.png
//
// Needs Chrome for Testing (see browser.mjs). No npm dependencies.
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, serve, extensionId, wait } from './browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const takeScreenshots = process.argv.includes('--screenshots');
const shotsDir = join(root, 'docs', 'screenshots');

// ---------- Page / popup helpers (run inside the browser) ----------

const settle = (ms = 450) => `await new Promise((r) => setTimeout(r, ${ms}));`;

// Visible highlight ranges by name, e.g. { 'ext-select-text': ['log', ...] }
const highlightsExpr = `(async () => {
  ${settle()}
  const out = {};
  for (const [name, h] of CSS.highlights) {
    const texts = [...h].filter((r) => !r.collapsed).map((r) => r.toString());
    if (texts.length) out[name] = texts;
  }
  return out;
})()`;

const selectExpr = (selector, start, end) => `(() => {
  const t = document.querySelector(${JSON.stringify(selector)}).firstChild;
  const r = new Range(); r.setStart(t, ${start}); r.setEnd(t, ${end ?? 't.data.length'});
  getSelection().removeAllRanges(); getSelection().addRange(r);
})()`;

const selectAllOf = (selector) =>
  `getSelection().selectAllChildren(document.querySelector(${JSON.stringify(selector)}))`;

const popupAdd = (text) => `(async () => {
  document.getElementById('newText').value = ${JSON.stringify(text)};
  document.getElementById('addForm').requestSubmit();
  ${settle(250)}
})()`;

const popupSet = (id, value) => `(async () => {
  const el = document.getElementById(${JSON.stringify(id)});
  if (el.type === 'checkbox') el.checked = ${JSON.stringify(value)}; else el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('change'));
  ${settle(250)}
})()`;

const popupRow = (index, selector) => `(async () => {
  document.querySelectorAll('#watchList li')[${index}].querySelector(${JSON.stringify(selector)}).click();
  ${settle(250)}
})()`;

const popupMode = (mode) => `(async () => {
  const r = document.querySelector('input[name="watchColorMode"][value="${mode}"]');
  r.checked = true; r.dispatchEvent(new Event('change'));
  ${settle(250)}
})()`;

// ---------- Test runner ----------

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✔ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  ✖ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
  }
}

const server = await serve(root);
const browser = await launch({ extDir: root });
const id = extensionId(root);

try {
  console.log('Selection highlighting');
  const page = await browser.newTab(`${server.url}/tests/fixtures/page.html`);
  await page.send('Page.bringToFront');

  await step('a whole paragraph matches its copy across <b>, <i> and <br>', async () => {
    await page.evaluate(selectAllOf('#p1'));
    const h = await page.evaluate(highlightsExpr);
    assert.equal(h['ext-select-text']?.length, 2);
    assert.match(h['ext-select-text'][1], /^THE QUICK \(BROWN\) FOX/);
  });

  await step('hidden text and textareas are ignored', async () => {
    const h = await page.evaluate(highlightsExpr);
    assert.ok(!h['ext-select-text'].some((t) => t.includes('hidden') || t.includes('textarea')));
  });

  await step('matching ignores case by default', async () => {
    await page.evaluate(selectExpr('li', 0, 3)); // "log"
    const h = await page.evaluate(highlightsExpr);
    assert.deepEqual(h['ext-select-text'], ['log', 'log', 'log', 'log']);
  });

  await step('selections shorter than the minimum are not highlighted', async () => {
    await page.evaluate(selectExpr('li', 0, 2));
    assert.deepEqual(await page.evaluate(highlightsExpr), {});
  });

  await step('clearing the selection clears the highlights', async () => {
    await page.evaluate(selectAllOf('#p1'));
    await page.evaluate('getSelection().removeAllRanges()');
    assert.deepEqual(await page.evaluate(highlightsExpr), {});
  });

  console.log('Settings popup');
  const popup = await browser.newTab(`chrome-extension://${id}/popup.html`);
  await page.send('Page.bringToFront');

  await step('popup shows the defaults', async () => {
    const v = await popup.evaluate(`({
      color: document.getElementById('color').value,
      minLength: document.getElementById('minLength').value,
      caseSensitive: document.getElementById('caseSensitive').checked,
      wholeWord: document.getElementById('wholeWord').checked,
      empty: !document.getElementById('emptyList').hidden,
    })`);
    assert.deepEqual(v, { color: '#ffff00', minLength: '3', caseSensitive: false, wholeWord: false, empty: true });
  });

  await step('changing two settings quickly saves both', async () => {
    await popup.evaluate(`(async () => {
      const c = document.getElementById('color'); c.value = '#00ff00'; c.dispatchEvent(new Event('change'));
      const w = document.getElementById('wholeWord'); w.checked = true; w.dispatchEvent(new Event('change'));
      ${settle(300)}
    })()`);
    const stored = await popup.evaluate(`chrome.storage.sync.get(['color', 'wholeWord'])`);
    assert.deepEqual(stored, { color: '#00ff00', wholeWord: true });
  });

  await step('settings apply live to open tabs (whole words + color)', async () => {
    await page.evaluate(selectExpr('li', 0, 3)); // "log" in "login"
    await page.evaluate(selectExpr('li:nth-child(2)', 0, 3)); // "log" in "log-in"
    const h = await page.evaluate(highlightsExpr);
    assert.deepEqual(h['ext-select-text'], ['log']); // only the standalone one in "log-in"
    const css = await page.evaluate(`document.querySelector('style[data-ext-select-text]').textContent`);
    assert.match(css, /::highlight\(ext-select-text\) \{ background-color: #00ff00/);
  });

  await step('minimum characters is clamped to 100', async () => {
    await popup.evaluate(popupSet('minLength', '999'));
    assert.equal(await popup.evaluate(`document.getElementById('minLength').value`), '100');
  });

  await step('reset restores the selection defaults', async () => {
    await popup.evaluate(`(async () => { document.getElementById('reset').click(); ${settle(300)} })()`);
    const stored = await popup.evaluate(`chrome.storage.sync.get(['color', 'minLength', 'caseSensitive', 'wholeWord'])`);
    assert.deepEqual(stored, { color: '#FFFF00', minLength: 3, caseSensitive: false, wholeWord: false });
  });

  console.log('Watch list');
  await page.evaluate('getSelection().removeAllRanges()');

  await step('entries are added, and duplicates are refused', async () => {
    for (const t of ['quick (brown) fox', 'LOG', 'är']) await popup.evaluate(popupAdd(t));
    await popup.evaluate(popupAdd('log'));
    assert.equal(await popup.evaluate(`document.getElementById('status').textContent`), 'Already on the list');
    assert.equal(await popup.evaluate(`document.querySelectorAll('#watchList li').length`), 3);
  });

  await step('entries are highlighted with no selection, in one shared color', async () => {
    const h = await page.evaluate(highlightsExpr);
    assert.deepEqual(Object.keys(h), ['ext-select-text-w']);
    assert.equal(h['ext-select-text-w'].length, 2 + 4 + 3);
  });

  await step('per-entry match case and whole words', async () => {
    await popup.evaluate(popupRow(1, '[data-toggle="caseSensitive"]')); // LOG: no lowercase match
    await popup.evaluate(popupRow(2, '[data-toggle="wholeWord"]')); // är: not inside "värld"
    const h = await page.evaluate(highlightsExpr);
    assert.equal(h['ext-select-text-w'].filter((t) => /log/i.test(t)).length, 0);
    assert.equal(h['ext-select-text-w'].filter((t) => t === 'är').length, 2);
    await popup.evaluate(popupRow(1, '[data-toggle="caseSensitive"]')); // back off
  });

  await step('per-entry colors give each entry its own highlight', async () => {
    await popup.evaluate(popupMode('perEntry'));
    const h = await page.evaluate(highlightsExpr);
    const names = Object.keys(h);
    assert.equal(names.length, 3);
    assert.ok(names.every((n) => /^ext-select-text-w-[a-z0-9]+$/.test(n)));
  });

  if (takeScreenshots) {
    mkdirSync(shotsDir, { recursive: true });
    // Popup in both color schemes
    await popup.evaluate(popupRow(1, '[data-action="remove"]')); // drop LOG
    await popup.evaluate(popupAdd('log'));
    await popup.evaluate(popupAdd('lazy dogs'));
    await popup.evaluate(popupRow(0, '[data-action="remove"]')); // drop "quick (brown) fox"
    await popup.send('Page.bringToFront'); // transitions only finish in the visible tab
    await popup.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 640, deviceScaleFactor: 2, mobile: false });
    for (const scheme of ['light', 'dark']) {
      await popup.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await popup.evaluate(`document.getElementById('status').textContent = ''`);
      await wait(300);
      const h = await popup.evaluate(`Math.ceil(document.querySelector('main').getBoundingClientRect().bottom)`);
      writeFileSync(join(shotsDir, `popup-${scheme}.png`), await popup.screenshot({ x: 0, y: 0, width: 340, height: h }));
    }
    // Page with a selection on top of the watch list
    await page.send('Page.bringToFront');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 420, deviceScaleFactor: 2, mobile: false });
    await page.evaluate(`document.querySelector('textarea').style.display = 'none'`);
    await page.evaluate(selectExpr('#p1', 4, 21)); // "quick (brown) fox"
    await page.evaluate(highlightsExpr);
    writeFileSync(join(shotsDir, 'page.png'), await page.screenshot({ x: 0, y: 0, width: 760, height: 400 }));
    await page.send('Emulation.clearDeviceMetricsOverride');
    await page.evaluate(`document.querySelector('textarea').style.display = ''`);
    await page.evaluate('getSelection().removeAllRanges()');
    console.log('  (screenshots written to docs/screenshots/)');
  }

  console.log('Pages that change after loading');

  await step('background tabs are not re-scanned until shown', async () => {
    await popup.evaluate(popupAdd('needle phrase'));
    await popup.send('Page.bringToFront');
    await page.evaluate(`(() => {
      const p = document.createElement('p'); p.id = 'added';
      p.innerHTML = 'Loaded later: a <b>needle</b> phrase and NEEDLE PHRASE again.';
      document.body.appendChild(p);
    })()`);
    await wait(1500);
    const h = await page.evaluate(highlightsExpr);
    assert.ok(!Object.values(h).flat().some((t) => /needle/i.test(t)));
  });

  await step('new content is highlighted within ~1.5 s, even on a constantly changing page', async () => {
    await page.evaluate(`(() => {
      const clock = document.createElement('p'); clock.id = 'clock'; document.body.appendChild(clock);
      window.__tick = setInterval(() => { clock.textContent = 'tick ' + Date.now(); }, 50);
    })()`);
    await page.send('Page.bringToFront');
    let found = 0;
    for (let i = 0; i < 15 && found !== 2; i++) {
      await wait(100);
      const h = await page.evaluate(highlightsExpr);
      found = Object.values(h).flat().filter((t) => /needle\s+phrase/i.test(t)).length;
    }
    assert.equal(found, 2);
  });

  await step('removed content loses its highlights', async () => {
    await page.evaluate(`document.getElementById('added').remove()`);
    await wait(1200);
    const h = await page.evaluate(highlightsExpr);
    assert.ok(!Object.values(h).flat().some((t) => /needle/i.test(t)));
    await page.evaluate('clearInterval(window.__tick)');
  });

  await step('removing every entry clears all watch highlights', async () => {
    await popup.evaluate(`(async () => {
      while (document.querySelector('#watchList [data-action="remove"]')) {
        document.querySelector('#watchList [data-action="remove"]').click();
        ${settle(200)}
      }
    })()`);
    await page.send('Page.bringToFront');
    assert.deepEqual(await page.evaluate(highlightsExpr), {});
    assert.equal(await popup.evaluate(`document.getElementById('emptyList').hidden`), false);
  });
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
