// Settings defaults and validation, shared by content.js, popup.js and tests.
// Values read from storage are treated as untrusted and always normalized.
(function (root) {
  'use strict';

  const HEX = /^#[0-9a-f]{6}$/i;
  const MIN_LENGTH_RANGE = [1, 100];
  const MAX_ENTRY_LENGTH = 500;
  const MAX_ENTRIES = 200;

  const DEFAULTS = Object.freeze({
    color: '#FFFF00',
    minLength: 3,
    caseSensitive: false,
    wholeWord: false,
    watchList: [],
    watchColorMode: 'single',
    watchColor: '#FFA500',
  });

  const color = (v, fallback) => (typeof v === 'string' && HEX.test(v) ? v : fallback);
  const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

  function normalizeEntry(e) {
    if (!e || typeof e !== 'object' || typeof e.text !== 'string') return null;
    const text = e.text.trim().slice(0, MAX_ENTRY_LENGTH);
    if (!text) return null;
    return {
      id: typeof e.id === 'string' && /^[a-z0-9]{1,32}$/i.test(e.id) ? e.id : null,
      text,
      caseSensitive: bool(e.caseSensitive, false),
      wholeWord: bool(e.wholeWord, false),
      color: color(e.color, DEFAULTS.watchColor),
    };
  }

  function normalizeSettings(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    let minLength = Number(r.minLength);
    if (!Number.isInteger(minLength)) minLength = DEFAULTS.minLength;
    minLength = Math.min(MIN_LENGTH_RANGE[1], Math.max(MIN_LENGTH_RANGE[0], minLength));

    const seen = new Set();
    const watchList = (Array.isArray(r.watchList) ? r.watchList : [])
      .map(normalizeEntry)
      .filter(Boolean)
      .slice(0, MAX_ENTRIES)
      .map((e, i) => {
        // Ids name CSS highlights, so they must be unique and safe.
        let id = e.id && !seen.has(e.id) ? e.id : `e${i}x${Math.random().toString(36).slice(2, 8)}`;
        seen.add(id);
        return { ...e, id };
      });

    return {
      color: color(r.color, DEFAULTS.color),
      minLength,
      caseSensitive: bool(r.caseSensitive, DEFAULTS.caseSensitive),
      wholeWord: bool(r.wholeWord, DEFAULTS.wholeWord),
      watchList,
      watchColorMode: r.watchColorMode === 'perEntry' ? 'perEntry' : 'single',
      watchColor: color(r.watchColor, DEFAULTS.watchColor),
    };
  }

  // How the watch list maps onto CSS highlights.
  // "single" mode: one group (one Highlight, one color) holding every entry.
  // "perEntry" mode: one group per entry, each with its own color.
  // `name` is used in ::highlight(name), so it is built only from safe ids.
  const WATCH_PREFIX = 'ext-select-text-w';
  function watchGroups(settings) {
    const list = settings.watchList || [];
    if (!list.length) return [];
    if (settings.watchColorMode === 'perEntry') {
      return list.map((e) => ({ name: `${WATCH_PREFIX}-${e.id}`, color: e.color, entries: [e] }));
    }
    return [{ name: WATCH_PREFIX, color: settings.watchColor, entries: list }];
  }

  // Suggested colors for new entries in per-entry mode: a Nordic set, light
  // enough that black text stays readable on top (all >= 7:1 with #000).
  const ENTRY_PALETTE = [
    '#F5B851', // cloudberry
    '#B5D98A', // lichen
    '#9CCFE6', // glacier
    '#D9AEDB', // heather
    '#F29A8E', // lingon
    '#F2E06B', // birch leaf
    '#8FD6C4', // sea ice
  ];

  // First palette color no entry uses yet (cycles once all are taken).
  function nextEntryColor(list) {
    const used = new Set((list || []).map((e) => String(e.color).toUpperCase()));
    return ENTRY_PALETTE.find((c) => !used.has(c)) || ENTRY_PALETTE[(list || []).length % ENTRY_PALETTE.length];
  }

  function newEntryId() {
    const bytes = new Uint8Array(8);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
  }

  const api = {
    DEFAULTS,
    normalizeSettings,
    watchGroups,
    newEntryId,
    nextEntryColor,
    ENTRY_PALETTE,
    WATCH_PREFIX,
    MIN_LENGTH_RANGE,
    MAX_ENTRY_LENGTH,
    MAX_ENTRIES,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SelectTextSettings = api;
  }
})(globalThis);
