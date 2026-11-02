// Settings defaults and validation, shared by content.js, popup.js and tests.
// Values read from storage are treated as untrusted and always normalized.
(function (root) {
  'use strict';

  const HEX = /^#[0-9a-f]{6}$/i;
  const MIN_LENGTH_RANGE = [1, 100];
  const MAX_ENTRY_LENGTH = 500;
  const MAX_ENTRIES = 200;
  const MAX_EXCLUDED_SITES = 500;

  const DEFAULTS = Object.freeze({
    enabled: true,
    excludedSites: [],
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
      enabled: bool(e.enabled, true),
      regex: bool(e.regex, false),
    };
  }

  // Accepts a hostname or a pasted URL ("https://www.Example.com/x") and
  // returns a lowercase hostname, or null if it is not a plausible one.
  function normalizeHost(value) {
    if (typeof value !== 'string') return null;
    let h = value.trim().toLowerCase();
    if (!h) return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(h)) {
      try { h = new URL(h).hostname; } catch { return null; }
    }
    h = h.replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
    if (h.length > 253 || !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h)) return null;
    return h;
  }

  // Changes the text of entry `id`, keeping its color and switches.
  // Returns { watchList, entry } or { error: 'empty' | 'duplicate' | 'missing' }.
  function updateWatchEntryText(settings, id, text) {
    const clean = typeof text === 'string' ? text.trim().slice(0, MAX_ENTRY_LENGTH) : '';
    if (!clean) return { error: 'empty' };
    const list = settings.watchList || [];
    const current = list.find((e) => e.id === id);
    if (!current) return { error: 'missing' };
    if (list.some((e) => e.id !== id && e.text.toLowerCase() === clean.toLowerCase())) {
      return { error: 'duplicate' };
    }
    const entry = { ...current, text: clean };
    return { watchList: list.map((e) => (e.id === id ? entry : e)), entry };
  }

  // A site is excluded when its hostname equals an entry or is a subdomain
  // of it ("example.com" also covers "www.example.com").
  function isSiteExcluded(hostname, excludedSites) {
    const h = normalizeHost(hostname);
    if (!h) return false;
    return (excludedSites || []).some((site) => h === site || h.endsWith(`.${site}`));
  }

  // Adds `text` to the watch list, as the popup and the context menu both do.
  // Returns { watchList, entry } or { error: 'empty' | 'duplicate' | 'full' }.
  function addWatchEntry(settings, text, makeId = newEntryId) {
    const clean = typeof text === 'string' ? text.trim().slice(0, MAX_ENTRY_LENGTH) : '';
    if (!clean) return { error: 'empty' };
    const list = settings.watchList || [];
    if (list.some((e) => e.text.toLowerCase() === clean.toLowerCase())) return { error: 'duplicate' };
    if (list.length >= MAX_ENTRIES) return { error: 'full' };
    const entry = normalizeEntry({ id: makeId(), text: clean, color: nextEntryColor(list) });
    return { watchList: [...list, entry], entry };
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

    const excludedSites = [...new Set((Array.isArray(r.excludedSites) ? r.excludedSites : [])
      .map(normalizeHost).filter(Boolean))].slice(0, MAX_EXCLUDED_SITES);

    return {
      enabled: bool(r.enabled, DEFAULTS.enabled),
      excludedSites,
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
    const list = (settings.watchList || []).filter((e) => e.enabled !== false);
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
    addWatchEntry,
    updateWatchEntryText,
    normalizeHost,
    isSiteExcluded,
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
