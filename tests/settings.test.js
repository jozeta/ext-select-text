const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, normalizeSettings, watchGroups, newEntryId } = require('../settings.js');

test('watchGroups: empty list gives no groups', () => {
  assert.deepEqual(watchGroups(normalizeSettings({})), []);
});

test('watchGroups: single mode puts every entry in one group with the shared color', () => {
  const s = normalizeSettings({
    watchColor: '#123456',
    watchList: [{ id: 'a', text: 'one', color: '#ff0000' }, { id: 'b', text: 'two' }],
  });
  const groups = watchGroups(s);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, 'ext-select-text-w');
  assert.equal(groups[0].color, '#123456');
  assert.deepEqual(groups[0].entries.map((e) => e.text), ['one', 'two']);
});

test('watchGroups: perEntry mode gives each entry its own group and color', () => {
  const s = normalizeSettings({
    watchColorMode: 'perEntry',
    watchList: [{ id: 'a', text: 'one', color: '#ff0000' }, { id: 'b', text: 'two', color: '#00ff00' }],
  });
  assert.deepEqual(
    watchGroups(s).map((g) => [g.name, g.color, g.entries[0].text]),
    [['ext-select-text-w-a', '#ff0000', 'one'], ['ext-select-text-w-b', '#00ff00', 'two']],
  );
});

test('newEntryId gives safe, unique ids that survive normalization', () => {
  const ids = new Set(Array.from({ length: 200 }, newEntryId));
  assert.equal(ids.size, 200);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]{8}$/);
    assert.equal(normalizeSettings({ watchList: [{ id, text: 'x' }] }).watchList[0].id, id);
  }
});

test('empty or garbage input gives the defaults', () => {
  for (const raw of [undefined, null, 42, 'x', {}]) {
    const s = normalizeSettings(raw);
    assert.equal(s.color, '#FFFF00');
    assert.equal(s.minLength, 3);
    assert.equal(s.caseSensitive, false);
    assert.equal(s.wholeWord, false);
    assert.deepEqual(s.watchList, []);
    assert.equal(s.watchColorMode, 'single');
    assert.equal(s.watchColor, '#FFA500');
  }
  assert.equal(DEFAULTS.color, '#FFFF00');
});

test('valid values are kept', () => {
  const s = normalizeSettings({ color: '#00ff00', minLength: 5, caseSensitive: true, wholeWord: true });
  assert.deepEqual(
    [s.color, s.minLength, s.caseSensitive, s.wholeWord],
    ['#00ff00', 5, true, true],
  );
});

test('invalid color is rejected (no CSS injection)', () => {
  assert.equal(normalizeSettings({ color: 'red; } body { display:none' }).color, '#FFFF00');
  assert.equal(normalizeSettings({ watchColor: '#abc' }).watchColor, '#FFA500');
});

test('minLength is clamped to 1..100 and must be an integer', () => {
  assert.equal(normalizeSettings({ minLength: 0 }).minLength, 1);
  assert.equal(normalizeSettings({ minLength: 1000 }).minLength, 100);
  assert.equal(normalizeSettings({ minLength: '4' }).minLength, 4);
  assert.equal(normalizeSettings({ minLength: 2.5 }).minLength, 3);
  assert.equal(normalizeSettings({ minLength: 'abc' }).minLength, 3);
});

test('booleans must really be booleans', () => {
  assert.equal(normalizeSettings({ caseSensitive: 'true' }).caseSensitive, false);
});

test('watch list entries are validated', () => {
  const s = normalizeSettings({
    watchColorMode: 'perEntry',
    watchList: [
      { id: 'a1', text: '  TODO  ', caseSensitive: true, color: '#ff0000' },
      { id: 'a1', text: 'duplicate id' },
      { text: '   ' },
      { text: 42 },
      null,
      { id: 'bad id!', text: 'x', color: 'javascript:alert(1)' },
    ],
  });
  assert.equal(s.watchColorMode, 'perEntry');
  assert.equal(s.watchList.length, 3);
  assert.deepEqual(s.watchList[0], {
    id: 'a1', text: 'TODO', caseSensitive: true, wholeWord: false, color: '#ff0000',
    enabled: true, regex: false,
  });
  const ids = s.watchList.map((e) => e.id);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, /^[a-z0-9]+$/i);
  assert.equal(s.watchList[2].color, '#FFA500');
});

test('unknown color mode falls back to single', () => {
  assert.equal(normalizeSettings({ watchColorMode: 'rainbow' }).watchColorMode, 'single');
});

test('nextEntryColor picks the first unused palette color', () => {
  const { nextEntryColor, ENTRY_PALETTE } = require('../settings.js');
  assert.equal(nextEntryColor([]), ENTRY_PALETTE[0]);
  assert.equal(nextEntryColor([{ color: ENTRY_PALETTE[0].toLowerCase() }]), ENTRY_PALETTE[1]);
  // a gap left by a removed entry is reused
  assert.equal(nextEntryColor([{ color: ENTRY_PALETTE[1] }, { color: ENTRY_PALETTE[2] }]), ENTRY_PALETTE[0]);
  // all used: cycles instead of failing
  const all = ENTRY_PALETTE.map((color) => ({ color }));
  assert.ok(ENTRY_PALETTE.includes(nextEntryColor(all)));
});

test('entry palette keeps black text readable (contrast >= 7:1)', () => {
  const { ENTRY_PALETTE } = require('../settings.js');
  const { contrastTextColor } = require('../matcher.js');
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const c of ENTRY_PALETTE) {
    assert.equal(contrastTextColor(c), '#000000', c);
    assert.ok((lum(c) + 0.05) / 0.05 >= 7, `${c} contrast ${((lum(c) + 0.05) / 0.05).toFixed(2)}`);
  }
});

// --- On/off, exclusions, entry flags, adding entries ---

test('enabled defaults to true and excludedSites to []', () => {
  const s = normalizeSettings({});
  assert.equal(s.enabled, true);
  assert.deepEqual(s.excludedSites, []);
  assert.equal(normalizeSettings({ enabled: false }).enabled, false);
});

test('normalizeHost accepts hostnames and pasted URLs, rejects junk', () => {
  const { normalizeHost } = require('../settings.js');
  assert.equal(normalizeHost('Example.COM'), 'example.com');
  assert.equal(normalizeHost('https://www.example.com/path?q=1'), 'www.example.com');
  assert.equal(normalizeHost('localhost:8080'), 'localhost');
  assert.equal(normalizeHost('example.com.'), 'example.com');
  for (const bad of ['', '   ', 'exa mple.com', '<script>', 'javascript:alert(1)', 42, null]) {
    assert.equal(normalizeHost(bad), null, String(bad));
  }
});

test('excludedSites are normalized and de-duplicated', () => {
  const s = normalizeSettings({ excludedSites: ['Example.com', 'https://example.com/', 'bad site', 'mail.google.com'] });
  assert.deepEqual(s.excludedSites, ['example.com', 'mail.google.com']);
});

test('isSiteExcluded covers the site and its subdomains only', () => {
  const { isSiteExcluded } = require('../settings.js');
  const list = ['example.com'];
  assert.equal(isSiteExcluded('example.com', list), true);
  assert.equal(isSiteExcluded('www.example.com', list), true);
  assert.equal(isSiteExcluded('notexample.com', list), false);
  assert.equal(isSiteExcluded('example.com.evil.io', list), false);
  assert.equal(isSiteExcluded('', list), false);
});

test('entries get enabled (default true) and regex (default false)', () => {
  const s = normalizeSettings({ watchList: [{ id: 'a', text: 'x' }, { id: 'b', text: 'y', enabled: false, regex: true }] });
  assert.deepEqual(s.watchList.map((e) => [e.enabled, e.regex]), [[true, false], [false, true]]);
});

test('watchGroups leaves out entries that are turned off', () => {
  const s = normalizeSettings({ watchList: [{ id: 'a', text: 'on' }, { id: 'b', text: 'off', enabled: false }] });
  assert.deepEqual(watchGroups(s)[0].entries.map((e) => e.text), ['on']);
  const allOff = normalizeSettings({ watchList: [{ id: 'b', text: 'off', enabled: false }] });
  assert.deepEqual(watchGroups(allOff), []);
});

test('addWatchEntry adds, trims, refuses duplicates and empty text', () => {
  const { addWatchEntry } = require('../settings.js');
  let s = normalizeSettings({});
  const r1 = addWatchEntry(s, '  Hello world  ', () => 'id1');
  assert.equal(r1.entry.text, 'Hello world');
  assert.equal(r1.entry.enabled, true);
  assert.equal(r1.watchList.length, 1);
  s = { ...s, watchList: r1.watchList };
  assert.deepEqual(addWatchEntry(s, 'hello WORLD'), { error: 'duplicate' });
  assert.deepEqual(addWatchEntry(s, '   '), { error: 'empty' });
  assert.deepEqual(addWatchEntry(s, undefined), { error: 'empty' });
});

test('updateWatchEntryText changes the text and keeps everything else', () => {
  const { updateWatchEntryText } = require('../settings.js');
  const s = normalizeSettings({
    watchList: [
      { id: 'a', text: 'fjord', color: '#123456', caseSensitive: true, regex: false, enabled: false },
      { id: 'b', text: 'birch' },
    ],
  });
  const r = updateWatchEntryText(s, 'a', '  fjord light  ');
  assert.deepEqual(r.entry, { ...s.watchList[0], text: 'fjord light' });
  assert.deepEqual(r.watchList.map((e) => e.text), ['fjord light', 'birch']); // order kept
});

test('updateWatchEntryText refuses empty text, duplicates and unknown ids', () => {
  const { updateWatchEntryText } = require('../settings.js');
  const s = normalizeSettings({ watchList: [{ id: 'a', text: 'fjord' }, { id: 'b', text: 'birch' }] });
  assert.deepEqual(updateWatchEntryText(s, 'a', '   '), { error: 'empty' });
  assert.deepEqual(updateWatchEntryText(s, 'a', 'BIRCH'), { error: 'duplicate' });
  assert.deepEqual(updateWatchEntryText(s, 'zzz', 'x'), { error: 'missing' });
  // changing only the case of its own text is allowed
  assert.equal(updateWatchEntryText(s, 'a', 'Fjord').entry.text, 'Fjord');
});

test('README claim: about 60 short entries fit in one storage.sync item (8 KB)', () => {
  const { addWatchEntry } = require('../settings.js');
  let s = normalizeSettings({});
  for (let n = 0; n < 60; n++) {
    const r = addWatchEntry(s, `word${n}`);
    assert.ok(!r.error, r.error);
    s = { ...s, watchList: r.watchList };
  }
  const bytes = 'watchList'.length + JSON.stringify(s.watchList).length;
  assert.ok(bytes <= 8192, `60 short entries take ${bytes} bytes`);
  // and the README must say so
  const readme = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /about 60 short entries/);
});
