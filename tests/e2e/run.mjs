// End-to-end tests: loads the real unpacked extension into headless Chrome for
// Testing and drives the popup and a fixture page over the DevTools protocol.
//
//   node tests/e2e/run.mjs                 # run the tests
//   node tests/e2e/run.mjs --screenshots   # also refresh docs/screenshots/*.png
//
// Needs Chrome for Testing (see browser.mjs). No npm dependencies.
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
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
console.log(`Browser: ${browser.version}`);
if (browser.skipped.length) console.log(`  (skipped, can't load local pages: ${browser.skipped.join(', ')})`);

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
  // The popup normally asks for the active tab; tests pass the page's tab id.
  const sw = await browser.worker(id);
  const tabId = await sw.evaluate(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)`);
  const popupUrl = `chrome-extension://${id}/popup.html?tabId=${tabId}`;
  const popup = await browser.newTab(popupUrl);
  await page.send('Page.bringToFront');
  const badge = () => sw.evaluate(`chrome.action.getBadgeText({ tabId: ${tabId} })`);
  const allTexts = async () => Object.values(await page.evaluate(highlightsExpr)).flat();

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

  await step('popup shows the manifest version', async () => {
    const shown = await popup.evaluate(`document.getElementById('version').textContent`);
    assert.equal(shown, 'v' + JSON.parse(readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8')).version);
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
    console.log('  (page screenshot written to docs/screenshots/)');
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
  // ---------- New in 0.2.0 ----------

  const rowByText = (text, selector) => `(async () => {
    const li = [...document.querySelectorAll('#watchList li')]
      .find((l) => l.querySelector('.text').textContent === ${JSON.stringify(text)});
    li.querySelector(${JSON.stringify(selector)}).click();
    ${settle(300)}
  })()`;

  console.log('Shadow DOM and frames');

  await step('watch entries are found in open and closed shadow roots', async () => {
    await popup.evaluate(popupAdd('fjord light'));
    await page.send('Page.bringToFront');
    const texts = await allTexts();
    assert.equal(texts.filter((t) => t === 'fjord light').length, 2);
  });

  await step('watch entries are found in a same-origin iframe', async () => {
    const n = await page.evaluate(`(async () => {
      ${settle(300)}
      const w = document.getElementById('sameFrame').contentWindow;
      let n = 0;
      for (const [, h] of w.CSS.highlights) n += h.size;
      return n;
    })()`);
    assert.equal(n, 1);
  });

  await step('the badge counts matches in every frame, cross-origin too (2 + 1 + 1)', async () => {
    await wait(300);
    assert.equal(await badge(), '4');
  });

  await step('selecting text inside a shadow root highlights matches in other shadow roots', async () => {
    await page.evaluate(`(() => {
      const t = document.getElementById('openCard').shadowRoot.querySelector('p').firstChild;
      const r = new Range(); r.setStart(t, 18); r.setEnd(t, t.data.length);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    })()`);
    const h = await page.evaluate(highlightsExpr);
    assert.deepEqual(h['ext-select-text'], ['fjord light', 'fjord light']);
    assert.equal(await badge(), '2'); // selection matches win over watch-list matches
    await page.evaluate('getSelection().removeAllRanges()');
  });

  console.log('Match count and jumping between matches');

  await step('next / previous walk the selection matches and wrap around', async () => {
    await page.evaluate(selectExpr('li', 0, 3)); // "log" x4
    await page.evaluate(highlightsExpr);
    const go = (cmd) => sw.evaluate(`handleCommand('${cmd}', { id: ${tabId} })`);
    assert.deepEqual(await go('next-match'), { index: 1, count: 4 });
    assert.deepEqual(await go('next-match'), { index: 2, count: 4 });
    assert.deepEqual(await go('previous-match'), { index: 1, count: 4 });
    assert.deepEqual(await go('previous-match'), { index: 4, count: 4 });
    const current = await page.evaluate(`[...CSS.highlights.get('ext-select-text-current')].map((r) => r.toString())`);
    assert.deepEqual(current, ['log']);
  });

  await step('without a selection, jumping walks the watch-list matches', async () => {
    await page.evaluate('getSelection().removeAllRanges()');
    await page.evaluate(highlightsExpr);
    const r = await sw.evaluate(`handleCommand('next-match', { id: ${tabId} })`);
    assert.equal(r.count, 2); // top page only: the two shadow-root matches
  });

  console.log('Pause and per-site exclusions');

  await step('the main switch pauses all highlighting and resumes it', async () => {
    await popup.evaluate(popupSet('enabled', false));
    await page.send('Page.bringToFront');
    assert.deepEqual(await page.evaluate(highlightsExpr), {});
    assert.equal(await badge(), '');
    await popup.evaluate(popupSet('enabled', true));
    await page.send('Page.bringToFront');
    assert.ok((await allTexts()).includes('fjord light'));
  });

  await step('"Highlight on this site" excludes the site, including its iframes', async () => {
    assert.equal(await popup.evaluate(`document.getElementById('siteLabel').textContent`), 'Highlight on 127.0.0.1');
    await popup.evaluate(popupSet('siteEnabled', false));
    await page.send('Page.bringToFront');
    assert.deepEqual(await page.evaluate(highlightsExpr), {});
    await wait(300);
    assert.equal(await badge(), '');
    const listed = await popup.evaluate(`[...document.querySelectorAll('#excludedList li span')].map((s) => s.textContent)`);
    assert.deepEqual(listed, ['127.0.0.1']);
  });

  await step('removing a site from the excluded list turns it back on', async () => {
    await popup.evaluate(`(async () => { document.querySelector('[data-action="unexclude"]').click(); ${settle(300)} })()`);
    await page.send('Page.bringToFront');
    assert.ok((await allTexts()).includes('fjord light'));
    assert.equal(await popup.evaluate(`document.getElementById('siteEnabled').checked`), true);
  });

  console.log('Adding from the page, entry on/off, patterns');

  await step('"Add to watch list" (context menu) adds the text; the open popup updates', async () => {
    const r = await sw.evaluate(`addToWatchList('Advisories')`);
    assert.equal(r.entry.text, 'Advisories');
    assert.deepEqual(await sw.evaluate(`addToWatchList('advisories')`), { error: 'duplicate' });
    await wait(300);
    const rows = await popup.evaluate(`[...document.querySelectorAll('#watchList .text')].map((t) => t.textContent)`);
    assert.ok(rows.includes('Advisories'));
    await page.send('Page.bringToFront');
    assert.ok((await allTexts()).includes('Advisories'));
  });

  await step('the popup offers to add the selected text', async () => {
    await page.evaluate(selectExpr('#p1', 4, 21)); // "quick (brown) fox"
    await popup.send('Page.reload');
    await wait(800);
    const preview = await popup.evaluate(`document.getElementById('addSelection').hidden ? null : document.getElementById('selectionPreview').textContent`);
    assert.equal(preview, 'quick (brown) fox');
    await popup.evaluate(`(async () => { document.getElementById('addSelection').click(); ${settle(300)} })()`);
    const rows = await popup.evaluate(`[...document.querySelectorAll('#watchList .text')].map((t) => t.textContent)`);
    assert.ok(rows.includes('quick (brown) fox'));
    await page.evaluate('getSelection().removeAllRanges()');
  });

  await step('an entry can be turned off and on without deleting it', async () => {
    await popup.evaluate(rowByText('Advisories', '[data-toggle="enabled"]'));
    await page.send('Page.bringToFront');
    assert.ok(!(await allTexts()).includes('Advisories'));
    assert.equal(await popup.evaluate(`document.querySelectorAll('#watchList li.off').length`), 1);
    await popup.evaluate(rowByText('Advisories', '[data-toggle="enabled"]'));
    await page.send('Page.bringToFront');
    assert.ok((await allTexts()).includes('Advisories'));
  });

  await step('pattern entries match with a regular expression', async () => {
    await popup.evaluate(popupAdd('CVE-\\d{4}-\\d+'));
    await popup.evaluate(rowByText('CVE-\\d{4}-\\d+', '[data-toggle="regex"]'));
    await page.send('Page.bringToFront');
    const texts = await allTexts();
    assert.ok(texts.includes('CVE-2024-3094') && texts.includes('cve-2021-44228'));
    assert.ok(!texts.includes('CVE-24-1'));
  });

  await step('an invalid pattern is flagged in the popup and ignored on the page', async () => {
    await popup.evaluate(popupAdd('(unclosed'));
    await popup.evaluate(rowByText('(unclosed', '[data-toggle="regex"]'));
    const flagged = await popup.evaluate(`({
      invalid: document.querySelectorAll('#watchList li.invalid').length,
      status: document.getElementById('status').textContent,
    })`);
    assert.equal(flagged.invalid, 1);
    assert.match(flagged.status, /^Pattern not valid/);
    await page.send('Page.bringToFront');
    assert.ok((await allTexts()).includes('fjord light')); // the rest still works
  });

  console.log('Editing entries');
  await popup.send('Page.bringToFront'); // focus and blur only happen in the visible tab

  const editRow = (from, to, key) => `(async () => {
    const li = [...document.querySelectorAll('#watchList li')]
      .find((l) => l.querySelector('.text').textContent === ${JSON.stringify(from)});
    li.querySelector('[data-action="edit"]').click();
    const input = li.querySelector('input.text.edit');
    input.value = ${JSON.stringify(to)};
    if (${JSON.stringify(key)} === 'blur') input.blur();
    else input.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
    ${settle(350)}
    return {
      editing: !!document.querySelector('#watchList input.text.edit'),
      status: document.getElementById('status').textContent,
      rows: [...document.querySelectorAll('#watchList li')].map((l) => l.querySelector('.text').textContent),
    };
  })()`;

  await step('an entry can be edited in place, keeping its settings', async () => {
    const before = await popup.evaluate(`chrome.storage.sync.get('watchList').then((s) => s.watchList.find((e) => e.text === 'fjord light'))`);
    const r = await popup.evaluate(editRow('fjord light', 'fjord', 'Enter'));
    assert.equal(r.editing, false);
    assert.ok(r.rows.includes('fjord') && !r.rows.includes('fjord light'));
    const after = await popup.evaluate(`chrome.storage.sync.get('watchList').then((s) => s.watchList.find((e) => e.text === 'fjord'))`);
    assert.deepEqual(after, { ...before, text: 'fjord' });
    await page.send('Page.bringToFront');
    const texts = await allTexts();
    assert.ok(texts.includes('fjord') && !texts.includes('fjord light'));
  });

  await step('editing to a duplicate is refused and Esc keeps the old text', async () => {
    await popup.send('Page.bringToFront');
    const r = await popup.evaluate(editRow('fjord', 'ADVISORIES', 'Enter'));
    assert.equal(r.editing, true); // still editing, nothing lost
    assert.equal(r.status, 'That text is already on the list');
    const r2 = await popup.evaluate(`(async () => {
      document.querySelector('#watchList input.text.edit')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      ${settle(200)}
      return [...document.querySelectorAll('#watchList .text')].map((t) => t.textContent);
    })()`);
    assert.ok(r2.includes('fjord'));
  });

  await step('clearing the text and clicking away leaves the entry unchanged', async () => {
    await popup.send('Page.bringToFront');
    const r = await popup.evaluate(editRow('fjord', '   ', 'blur'));
    assert.equal(r.editing, false);
    assert.match(r.status, /can't be empty.*Not changed\./);
    assert.ok(r.rows.includes('fjord'));
  });

  await step('the watch-list info icon opens a help panel that fits in the popup', async () => {
    await popup.send('Page.bringToFront');
    const r = await popup.evaluate(`(async () => {
      document.getElementById('watchInfoButton').focus();
      ${settle(100)}
      const panel = document.getElementById('watchHelp');
      const rect = panel.getBoundingClientRect();
      const open = {
        visible: getComputedStyle(panel).display !== 'none',
        expanded: document.getElementById('watchInfoButton').getAttribute('aria-expanded'),
        fits: rect.top >= 0 && rect.bottom <= document.documentElement.clientHeight,
        hasExamples: panel.textContent.includes('colou?r') && panel.textContent.includes('CVE-'),
      };
      document.getElementById('watchInfoButton').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      ${settle(100)}
      open.closedAfterEsc = getComputedStyle(panel).display === 'none';
      return open;
    })()`);
    assert.deepEqual(r, { visible: true, expanded: 'true', fits: true, hasExamples: true, closedAfterEsc: true });
  });

  console.log('Badge across frames and navigation');
  {
    await sw.evaluate(`addToWatchList('badgeword')`);
    const tab = await browser.newTab(`${server.url}/tests/fixtures/badge-frames.html`);
    await tab.send('Page.bringToFront');
    await wait(1500);
    const badgeTab = await sw.evaluate(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)`);
    const tabBadge = () => sw.evaluate(`chrome.action.getBadgeText({ tabId: ${badgeTab} })`);

    await step('removing an iframe drops its matches from the badge (1 + 2, then 1)', async () => {
      assert.equal(await tabBadge(), '3');
      await tab.evaluate(`document.getElementById('fr').remove()`);
      await wait(800);
      assert.equal(await tabBadge(), '1');
    });

    await step('going Back to a page (back/forward cache) brings its badge back', async () => {
      await tab.evaluate(`location.href = 'badge-a.html'`);
      await wait(1500);
      assert.equal(await tabBadge(), '2');
      await tab.evaluate(`document.getElementById('toB').click()`);
      await wait(1500);
      assert.equal(await tabBadge(), '');
      await tab.evaluate('history.back()');
      await wait(1500);
      assert.equal(await tab.evaluate('location.pathname'), '/tests/fixtures/badge-a.html');
      assert.equal(await tabBadge(), '2');
    });

    await sw.evaluate(`chrome.storage.sync.get('watchList').then(({ watchList }) =>
      chrome.storage.sync.set({ watchList: watchList.filter((e) => e.text !== 'badgeword') }))`);
    await wait(300);
  }

  if (takeScreenshots) {
    await popup.send('Page.bringToFront');
    await popup.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 900, deviceScaleFactor: 2, mobile: false });
    await popup.evaluate(rowByText('(unclosed', '[data-action="remove"]'));
    await popup.evaluate(rowByText('quick (brown) fox', '[data-action="remove"]'));
    await popup.evaluate(editRow('fjord', 'fjord light', 'Enter'));
    for (const scheme of ['light', 'dark']) {
      await popup.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await popup.evaluate(`document.getElementById('status').textContent = ''`);
      await wait(300);
      const h = await popup.evaluate(`Math.ceil(document.querySelector('main').getBoundingClientRect().bottom)`);
      writeFileSync(join(shotsDir, `popup-${scheme}.png`), await popup.screenshot({ x: 0, y: 0, width: 340, height: h }));
    }
    await popup.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    // Chrome caps popups at 600px tall; scroll the watch list into view like a user would.
    await popup.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 600, deviceScaleFactor: 2, mobile: false });
    await popup.evaluate(`(async () => {
      document.getElementById('watch-heading').scrollIntoView({ block: 'center' });
      document.getElementById('watchInfoButton').click(); ${settle(200)}
    })()`);
    writeFileSync(join(shotsDir, 'popup-help.png'), await popup.screenshot({ x: 0, y: await popup.evaluate('scrollY'), width: 340, height: 600 }));
    console.log('  (popup screenshots written to docs/screenshots/)');
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
