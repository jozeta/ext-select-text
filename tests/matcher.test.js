const test = require('node:test');
const assert = require('node:assert/strict');
const {
  prepareNeedle,
  findMatches,
  isWordChar,
  contrastTextColor,
  isValidColor,
  regexError,
} = require('../matcher.js');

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

test('a whole paragraph matches regardless of case, punctuation and line breaks', () => {
  const page =
    'Intro. The quick (brown) fox — "jumps" over 3.5 lazy dogs?\nYes!  End.\n\n' +
    'Later: THE QUICK (BROWN) FOX — "JUMPS"\n   OVER 3.5 LAZY\tDOGS? YES! end.';
  const selection = '\nThe quick (brown) fox — "jumps" over\n3.5 lazy dogs? Yes! End.\n';
  const needle = prepareNeedle(selection, 3);
  const ms = findMatches(page, needle);
  assert.equal(ms.length, 2);
  assert.equal(page.slice(ms[0].start, ms[0].end).startsWith('The quick'), true);
  assert.equal(page.slice(ms[1].start, ms[1].end).endsWith('end.'), true);
});

test('non-breaking spaces count as whitespace', () => {
  assert.deepEqual(starts(findMatches('a b c a b', 'a b')), [0, 6]);
});

test('contrastTextColor picks readable text over the highlight', () => {
  assert.equal(contrastTextColor('#FFFF00'), '#000000');
  assert.equal(contrastTextColor('#ffffff'), '#000000');
  assert.equal(contrastTextColor('#000080'), '#ffffff');
  assert.equal(contrastTextColor('not a color'), '#000000');
});

test('isValidColor only accepts #rrggbb', () => {
  assert.equal(isValidColor('#FFFF00'), true);
  assert.equal(isValidColor('#fff'), false);
  assert.equal(isValidColor('red; background: url(x)'), false);
  assert.equal(isValidColor(undefined), false);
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

// --- Regex entries ---

test('regex entries match patterns', () => {
  const text = 'See CVE-2024-3094 and cve-2021-44228, not CVE-24-1.';
  const ms = findMatches(text, 'CVE-\\d{4}-\\d+', { regex: true });
  assert.deepEqual(ms.map((m) => text.slice(m.start, m.end)), ['CVE-2024-3094', 'cve-2021-44228']);
  const cs = findMatches(text, 'CVE-\\d{4}-\\d+', { regex: true, caseSensitive: true });
  assert.equal(cs.length, 1);
});

test('regex entries respect whole words', () => {
  const ms = findMatches('cat catalog bobcat cat.', 'cat\\w*', { regex: true, wholeWord: true });
  assert.deepEqual(starts(ms), [0, 4, 19]);
});

test('empty regex matches are skipped and never loop forever', () => {
  assert.deepEqual(findMatches('bbb', 'a*', { regex: true }), []);
  assert.deepEqual(starts(findMatches('baab', 'a*', { regex: true })), [1]);
  assert.deepEqual(findMatches('😀😀', '(?:)', { regex: true }), []);
});

test('invalid regex gives no matches, and regexError explains why', () => {
  assert.deepEqual(findMatches('abc', '(', { regex: true }), []);
  assert.match(regexError('('), /Invalid regular expression|Unterminated group/);
  assert.equal(regexError('\\d+'), null);
  assert.equal(regexError(''), 'Empty pattern');
});

test('non-regex needles stay literal even with regex characters', () => {
  assert.deepEqual(starts(findMatches('a.c abc', 'a.c')), [0]);
});

// The pattern examples shown in the popup's watch-list help must really work.
test('help popover pattern examples match what they promise', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'popup.html'), 'utf8');
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const examples = [...html.matchAll(/<tr><td><code>(.*?)<\/code><\/td>/g)].map((m) => decode(m[1]));
  const cases = {
    'colou?r': { text: 'color colour colr', want: ['color', 'colour'] },
    'log(in|out)': { text: 'login logout logs', want: ['login', 'logout'] },
    '\\bcat\\b': { text: 'cat catalog bobcat cat.', want: ['cat', 'cat'] },
    'the \\w+ fox': { text: 'the red fox and the quick fox', want: ['the red fox', 'the quick fox'] },
    'error.*failed': { text: 'An error occurred and the job failed. ok', want: ['error occurred and the job failed'] },
    'CVE-\\d{4}-\\d+': { text: 'CVE-2024-3094 CVE-24-1', want: ['CVE-2024-3094'] },
    '\\d{3}-\\d{3}-\\d{4}': { text: 'call 555-123-4567 or 55-1234', want: ['555-123-4567'] },
    '[A-ZÅÄÖ]{3,}': { text: 'NASA and ÅÄÖ but not Ok or AB', want: ['NASA', 'ÅÄÖ'], caseSensitive: true },
  };
  assert.deepEqual(examples.sort(), Object.keys(cases).sort(), 'every example in the popover has a test case');
  for (const [pattern, c] of Object.entries(cases)) {
    assert.equal(regexError(pattern), null, pattern);
    const got = findMatches(c.text, pattern, { regex: true, caseSensitive: !!c.caseSensitive })
      .map((m) => c.text.slice(m.start, m.end));
    assert.deepEqual(got, c.want, pattern);
  }
});
