// Pure matching logic: no DOM, no chrome.* APIs, so it runs in Node tests.
// Loaded as a plain content script (exposes globalThis.SelectTextMatcher)
// and via require() in tests.
(function (root) {
  'use strict';

  const DEFAULT_LIMIT = 1000;

  // Trim the raw selection. Returns null when it should not highlight
  // (empty, whitespace-only, or shorter than minLength).
  function prepareNeedle(raw, minLength) {
    if (typeof raw !== 'string') return null;
    const needle = raw.trim();
    if (needle.length === 0 || needle.length < minLength) return null;
    return needle;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Is `ch` part of a word? Used by the "whole words only" setting:
  // a match counts as a whole word when the characters just outside it
  // are NOT word characters (or don't exist).
  //
  // `ch` is a single character (string of length 1 or a surrogate pair).
  // Return true if it should glue onto neighbouring letters.
  // Letters (any script), digits and underscore glue words together.
  // Punctuation such as - and ' does not, so whole-word "log" matches in
  // "log-in". Punctuation inside the selection is still matched literally.
  const WORD_CHAR = /^[\p{L}\p{M}\p{N}_]$/u;
  function isWordChar(ch) {
    return WORD_CHAR.test(ch);
  }

  // Previous / next full character (handles surrogate pairs like emoji).
  function charBefore(text, index) {
    if (index <= 0) return '';
    const cp = text.codePointAt(index - 1);
    // index-1 may be the low half of a surrogate pair
    if (index >= 2 && cp >= 0xdc00 && cp <= 0xdfff) {
      return String.fromCodePoint(text.codePointAt(index - 2));
    }
    return String.fromCodePoint(cp);
  }

  function charAt(text, index) {
    if (index >= text.length) return '';
    return String.fromCodePoint(text.codePointAt(index));
  }

  // Find every occurrence of `needle` in `text`.
  // Returns [{ start, end }] offsets into `text` (end exclusive).
  // - Runs of whitespace in the needle match any run of whitespace in the
  //   text, because selections often span line breaks the page renders as spaces.
  // - Case-insensitive matching uses the regex `i` flag rather than
  //   lowercasing, so offsets stay correct for characters whose lowercase
  //   form has a different length.
  // - With `regex: true` the needle is a user-written regular expression
  //   (flags g, u, and i unless case-sensitive). Empty matches are skipped.
  function compilePattern(needle, { caseSensitive = false, regex = false } = {}) {
    const flags = caseSensitive ? 'gu' : 'giu';
    if (regex) {
      try {
        return { re: new RegExp(needle, flags) };
      } catch (err) {
        return { error: err.message };
      }
    }
    const pattern = needle.split(/\s+/).filter(Boolean).map(escapeRegExp).join('\\s+');
    return pattern ? { re: new RegExp(pattern, flags) } : { error: 'empty' };
  }

  // Error message for an invalid regex entry, or null when it is valid.
  function regexError(source) {
    if (typeof source !== 'string' || !source) return 'Empty pattern';
    const { error } = compilePattern(source, { regex: true });
    if (error) return error;
    return null;
  }

  function findMatches(text, needle, options = {}) {
    const { caseSensitive = false, wholeWord = false, regex = false, limit = DEFAULT_LIMIT } = options;
    if (!text || !needle) return [];

    const { re } = compilePattern(needle, { caseSensitive, regex });
    if (!re) return [];

    const matches = [];
    let m;
    while ((m = re.exec(text)) !== null && matches.length < limit) {
      const start = m.index;
      const end = start + m[0].length;
      if (end === start) {
        // Empty match (e.g. /a*/): step past it so the loop always advances.
        re.lastIndex = start + (charAt(text, start).length || 1);
        continue;
      }
      if (
        !wholeWord ||
        (!isWordChar(charBefore(text, start)) && !isWordChar(charAt(text, end)))
      ) {
        matches.push({ start, end });
      }
    }
    return matches;
  }

  // Colors come from settings and end up in a stylesheet, so only a strict
  // #rrggbb form is accepted (no CSS injection via the color value).
  function isValidColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  }

  // Black or white text, whichever reads better on the highlight color.
  function contrastTextColor(hex) {
    if (!isValidColor(hex)) return '#000000';
    const channel = (i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    return luminance > 0.179 ? '#000000' : '#ffffff';
  }

  const api = {
    prepareNeedle,
    findMatches,
    regexError,
    isWordChar,
    isValidColor,
    contrastTextColor,
    DEFAULT_LIMIT,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SelectTextMatcher = api;
  }
})(globalThis);
