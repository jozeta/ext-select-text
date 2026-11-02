// Highlights (1) every occurrence of the current selection and (2) every
// watch-list entry, using the CSS Custom Highlight API. The page DOM is never
// modified, apart from one <style> element holding the ::highlight() rules.
(function () {
  'use strict';

  const M = globalThis.SelectTextMatcher;
  const S = globalThis.SelectTextSettings;
  if (!M || !S || typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
    return; // Browser without the Custom Highlight API: do nothing.
  }

  const SELECTION_NAME = 'ext-select-text';
  const DEBOUNCE_MS = 150;

  // Start with defaults; replaced by stored settings as soon as they load.
  let settings = S.normalizeSettings(S.DEFAULTS);

  // Elements whose text is never searched (and whose subtree is skipped).
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT',
    'OPTION', 'IFRAME', 'OBJECT', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'HEAD',
  ]);

  // ---------- Highlight styles ----------
  // One stylesheet for every highlight we own. Colors are validated by
  // settings.js and names are built from safe ids, so the CSS text cannot be
  // used for injection.

  let styleEl = null;
  let watchStyle = ''; // rules for the current watch groups
  function writeStyles() {
    const rule = (name, color) => {
      const c = M.isValidColor(color) ? color : '#FFFF00';
      return `::highlight(${name}) { background-color: ${c}; color: ${M.contrastTextColor(c)}; }`;
    };
    const css = rule(SELECTION_NAME, settings.color) + '\n' + watchStyle;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.dataset.extSelectText = '';
      (document.head || document.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== css) styleEl.textContent = css; // never innerHTML
  }

  // ---------- Page text index ----------
  // The visible text of the page is joined into one string so text spanning
  // several elements (e.g. "a <b>very</b> long sentence") matches. A "\n"
  // separator is inserted at <br> and between different block elements,
  // mirroring the line breaks that selection.toString() produces.

  function buildIndex(root) {
    const parts = [];
    const nodes = []; // { node, start } where start is the offset in the joined text
    let length = 0;
    let lastBlock = null;
    const displayCache = new Map();

    const displayOf = (el) => {
      let d = displayCache.get(el);
      if (d === undefined) {
        d = getComputedStyle(el).display;
        displayCache.set(el, d);
      }
      return d;
    };
    const blockAncestor = (el) => {
      while (el && el !== root) {
        if (!displayOf(el).startsWith('inline')) return el;
        el = el.parentElement;
      }
      return root;
    };
    const addSeparator = () => {
      parts.push('\n');
      length += 1;
    };

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.TEXT_NODE) {
            return node.data.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (SKIP_TAGS.has(node.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
          if (node.checkVisibility && !node.checkVisibility()) return NodeFilter.FILTER_REJECT;
          return node.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        },
      },
    );

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        addSeparator(); // <br>
        continue;
      }
      const block = blockAncestor(node.parentElement);
      if (lastBlock && block !== lastBlock) addSeparator();
      lastBlock = block;
      nodes.push({ node, start: length });
      parts.push(node.data);
      length += node.data.length;
    }
    return { text: parts.join(''), nodes };
  }

  // Find the text node containing `offset` (binary search). `end` = true
  // means the offset is an exclusive end, so it belongs to the node before.
  function locate(nodes, offset, end) {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const s = nodes[mid].start;
      if (end ? s < offset : s <= offset) lo = mid;
      else hi = mid - 1;
    }
    const entry = nodes[lo];
    return { node: entry.node, offset: offset - entry.start };
  }

  // Matches -> Ranges. Needles are trimmed, so start and end-1 always fall
  // inside text nodes, never on an inserted separator.
  function toRanges(index, matches) {
    return matches.map(({ start, end }) => {
      const a = locate(index.nodes, start, false);
      const b = locate(index.nodes, end, true);
      const range = new Range();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      return range;
    });
  }

  function currentIndex() {
    if (!document.body) return null;
    const index = buildIndex(document.body);
    return index.nodes.length ? index : null;
  }

  // ---------- Selection highlighting ----------

  function selectionIsEditable(sel) {
    const el = sel.anchorNode && (sel.anchorNode.nodeType === Node.ELEMENT_NODE
      ? sel.anchorNode
      : sel.anchorNode.parentElement);
    return !!(el && el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
  }

  function clearSelectionHighlight() {
    CSS.highlights.delete(SELECTION_NAME);
  }

  function updateSelection() {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || selectionIsEditable(sel)) {
      clearSelectionHighlight();
      return;
    }
    const needle = M.prepareNeedle(sel.toString(), settings.minLength);
    const index = needle && currentIndex();
    if (!index) {
      clearSelectionHighlight();
      return;
    }
    const ranges = toRanges(index, M.findMatches(index.text, needle, {
      caseSensitive: settings.caseSensitive,
      wholeWord: settings.wholeWord,
    }));
    if (!ranges.length) {
      clearSelectionHighlight();
      return;
    }
    writeStyles();
    const highlight = new Highlight(...ranges);
    highlight.priority = 1; // draw the selection on top of watch-list highlights
    CSS.highlights.set(SELECTION_NAME, highlight);
  }

  // ---------- Watch list highlighting ----------

  let watchNames = new Set(); // highlight names currently registered by us

  function updateWatchList() {
    const groups = S.watchGroups(settings);
    const index = groups.length ? currentIndex() : null;
    const nextNames = new Set();
    const rules = [];

    if (index) {
      for (const group of groups) {
        const ranges = [];
        for (const entry of group.entries) {
          const needle = M.prepareNeedle(entry.text, 1);
          if (!needle) continue;
          const matches = M.findMatches(index.text, needle, {
            caseSensitive: entry.caseSensitive,
            wholeWord: entry.wholeWord,
          });
          ranges.push(...toRanges(index, matches));
        }
        if (!ranges.length) continue;
        CSS.highlights.set(group.name, new Highlight(...ranges));
        nextNames.add(group.name);
        rules.push(`::highlight(${group.name}) { background-color: ${group.color}; ` +
          `color: ${M.contrastTextColor(group.color)}; }`);
      }
    }

    for (const name of watchNames) {
      if (!nextNames.has(name)) CSS.highlights.delete(name);
    }
    watchNames = nextNames;
    watchStyle = rules.join('\n');
    if (nextNames.size || styleEl) writeStyles();
    syncObserver(groups.length > 0);
  }

  // ---------- Re-scan when the page changes ----------
  // Only active while the watch list has entries. Changes are batched by
  // scheduler.js; a tab in the background is not scanned until it is shown.

  let scanWhenVisible = false;
  const scheduler = globalThis.SelectTextScheduler.createScheduler(() => {
    if (document.hidden) {
      scanWhenVisible = true;
      return;
    }
    updateWatchList();
  });

  const observer = new MutationObserver(() => scheduler.notify());
  let observing = false;

  function syncObserver(wanted) {
    if (wanted && !observing && document.body) {
      // Our own <style> lives in <head>, outside the observed subtree, so
      // updating it cannot trigger a re-scan loop.
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      observing = true;
    } else if (!wanted && observing) {
      observer.disconnect();
      scheduler.cancel();
      observing = false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && scanWhenVisible) {
      scanWhenVisible = false;
      scheduler.notify();
    }
  });

  // ---------- Wiring ----------

  let timer = null;
  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = setTimeout(updateSelection, DEBOUNCE_MS);
  });

  function loadSettings() {
    chrome.storage.sync.get(S.DEFAULTS).then((raw) => {
      settings = S.normalizeSettings(raw);
      updateWatchList();
      updateSelection(); // re-apply to the current selection with the new settings
    }).catch(() => { /* extension reloaded or storage unavailable: keep defaults */ });
  }

  if (globalThis.chrome && chrome.storage) {
    loadSettings();
    chrome.storage.onChanged.addListener((_changes, area) => {
      if (area === 'sync') loadSettings();
    });
  }
})();
