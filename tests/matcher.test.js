const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareNeedle, findMatches, isWordChar } = require('../matcher.js');

const starts = (ms) => ms.map((m) => m.start);

test('prepareNeedle trims and enforces minimum length', () => {
  assert.equal(prepareNeedle('  foo  ', 3), 'foo');
  assert.equal(prepareNeedle('fo', 3), null);
  assert.equal(prepareNeedle('   ', 1), null);
  assert.equal(prepareNeedle('', 0), null);
  assert.equal(prepareNeedle(undefined, 3), null);
});

test('finds every occurrence, case-insensitive by default', () => {
  const text = 'Error: error. ERROR!';
  assert.deepEqual(starts(findMatches(text, 'error')), [0, 7, 14]);
});

test('case-sensitive option', () => {
  const text = 'Error: error. ERROR!';
  assert.deepEqual(starts(findMatches(text, 'error', { caseSensitive: true })), [7]);
});

test('matches inside words when wholeWord is off', () => {
  assert.deepEqual(starts(findMatches('log login catalog', 'log')), [0, 4, 14]);
});

test('regex special characters are treated literally', () => {
  assert.deepEqual(starts(findMatches('a.b axb a.b', 'a.b')), [0, 8]);
  assert.deepEqual(starts(findMatches('f(x) f(x)', 'f(x)')), [0, 5]);
});

test('whitespace in the needle matches any whitespace run', () => {
  const ms = findMatches('hello world\nhello\n  world', 'hello world');
  assert.deepEqual(ms, [
    { start: 0, end: 11 },
    { start: 12, end: 25 },
  ]);
});

test('offsets stay correct with characters that change length when lowercased', () => {
  // 'İ'.toLowerCase() is 2 code units; a lowercase-then-indexOf approach would drift.
  const text = 'İİ abc abc';
  assert.deepEqual(starts(findMatches(text, 'abc')), [3, 7]);
});

test('respects the limit', () => {
  assert.equal(findMatches('aaa '.repeat(50), 'aaa', { limit: 10 }).length, 10);
});

test('empty input returns no matches', () => {
  assert.deepEqual(findMatches('', 'abc'), []);
  assert.deepEqual(findMatches('abc', ''), []);
});

// --- Whole-word matching (depends on your isWordChar) ---

test('isWordChar: letters and digits are word characters', () => {
  for (const ch of ['a', 'Z', '7', 'å', 'ö', 'é']) assert.equal(isWordChar(ch), true, ch);
});

test('isWordChar: spaces, punctuation and empty are not', () => {
  for (const ch of ['', ' ', '\n', '.', ',', '!', '(']) assert.equal(isWordChar(ch), false, JSON.stringify(ch));
});

test('wholeWord only matches standalone words', () => {
  assert.deepEqual(starts(findMatches('log login catalog log.', 'log', { wholeWord: true })), [0, 18]);
});

test('the whole selection is matched literally, punctuation included', () => {
  const text = 'log-in, log in, login, log-in!';
  assert.deepEqual(starts(findMatches(text, 'log-in')), [0, 23]);
  assert.deepEqual(starts(findMatches(text, 'log-in', { wholeWord: true })), [0, 23]);
  assert.deepEqual(starts(findMatches("don't dont don't", "don't")), [0, 11]);
});

test('wholeWord: underscore joins words, hyphen does not', () => {
  assert.deepEqual(starts(findMatches('log_file log-file', 'log', { wholeWord: true })), [9]);
});

test('wholeWord works with Swedish letters', () => {
  // "är" inside "värld" must not match as a whole word.
  assert.deepEqual(starts(findMatches('är värld är', 'är', { wholeWord: true })), [0, 9]);
});
