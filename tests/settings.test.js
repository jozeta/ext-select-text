const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, normalizeSettings } = require('../settings.js');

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
  });
  const ids = s.watchList.map((e) => e.id);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, /^[a-z0-9]+$/i);
  assert.equal(s.watchList[2].color, '#FFA500');
});

test('unknown color mode falls back to single', () => {
  assert.equal(normalizeSettings({ watchColorMode: 'rainbow' }).watchColorMode, 'single');
});
