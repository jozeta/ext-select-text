// Highlights every occurrence of the current selection on the page.
// Uses the CSS Custom Highlight API: the page DOM is never modified, apart
// from one <style> element holding the ::highlight() color rule.
(function () {
  'use strict';

  const M = globalThis.SelectTextMatcher;
  if (!M || typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
    return; // Browser without the Custom Highlight API: do nothing.
  }

  const HIGHLIGHT_NAME = 'ext-select-text';
  const DEBOUNCE_MS = 150;

  const S = globalThis.SelectTextSettings;
  // Start with defaults; replaced by stored settings as soon as they load.
  let settings = S.normalizeSettings(S.DEFAULTS);

  // Elements whose text is never searched (and whose subtree is skipped).
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT',
    'OPTION', 'IFRAME', 'OBJECT', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'HEAD',
  ]);

  // ---------- Highlight style ----------

  let styleEl = null;
  function applyStyle() {
    const color = M.isValidColor(settings.color) ? settings.color : '#FFFF00';
    const css =
      `::highlight(${HIGHLIGHT_NAME}) {` +
      ` background-color: ${color}; color: ${M.contrastTextColor(color)}; }`;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.dataset.extSelectText = '';
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = css; // textContent, never innerHTML
  }

  // ---------- Page text index ----------
  // The visible text of the page is joined into one string so a selection
  // spanning several elements (e.g. "a <b>very</b> long sentence") matches.
  // A "\n" separator is inserted at <br> and between different block
  // elements, mirroring the line breaks that selection.toString() produces.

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

  // ---------- Highlighting ----------

  function clear() {
    CSS.highlights.delete(HIGHLIGHT_NAME);
  }

  function selectionIsEditable(sel) {
    const el = sel.anchorNode && (sel.anchorNode.nodeType === Node.ELEMENT_NODE
      ? sel.anchorNode
      : sel.anchorNode.parentElement);
    return !!(el && el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
  }

  function update() {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || selectionIsEditable(sel)) {
      clear();
      return;
    }
    const needle = M.prepareNeedle(sel.toString(), settings.minLength);
    if (!needle || !document.body) {
      clear();
      return;
    }

    const { text, nodes } = buildIndex(document.body);
    if (!nodes.length) {
      clear();
      return;
    }
    const matches = M.findMatches(text, needle, {
      caseSensitive: settings.caseSensitive,
      wholeWord: settings.wholeWord,
    });

    const ranges = [];
    for (const { start, end } of matches) {
      // The needle is trimmed, so start and end-1 always fall inside text
      // nodes, never on an inserted separator.
      const a = locate(nodes, start, false);
      const b = locate(nodes, end, true);
      const range = new Range();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      ranges.push(range);
    }

    if (!ranges.length) {
      clear();
      return;
    }
    applyStyle();
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
  }

  let timer = null;
  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = setTimeout(update, DEBOUNCE_MS);
  });

  // ---------- Settings ----------

  function loadSettings() {
    chrome.storage.sync.get(S.DEFAULTS).then((raw) => {
      settings = S.normalizeSettings(raw);
      if (styleEl) applyStyle();
      update(); // re-apply to the current selection with the new settings
    }).catch(() => { /* extension reloaded or storage unavailable: keep defaults */ });
  }

  if (globalThis.chrome && chrome.storage) {
    loadSettings();
    chrome.storage.onChanged.addListener((_changes, area) => {
      if (area === 'sync') loadSettings();
    });
  }
})();
