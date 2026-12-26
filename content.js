// Highlights (1) every occurrence of the current selection and (2) every
// watch-list entry, using the CSS Custom Highlight API. The page DOM is never
// modified, apart from one <style> element (and an adopted stylesheet in
// shadow roots) holding the ::highlight() rules.
//
// Runs in every frame (manifest all_frames); each frame handles its own text.
(function () {
  'use strict';

  const M = globalThis.SelectTextMatcher;
  const S = globalThis.SelectTextSettings;
  if (!M || !S || typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
    return; // Browser without the Custom Highlight API: do nothing.
  }

  const SELECTION_NAME = 'ext-select-text';
  const CURRENT_NAME = 'ext-select-text-current';
  const CURRENT_COLOR = '#3D6B8C'; // fjord
  const DEBOUNCE_MS = 150;
  const isTop = window === window.top;

  // Start with defaults; replaced by stored settings as soon as they load.
  let settings = S.normalizeSettings(S.DEFAULTS);

  // Elements whose text is never searched (and whose subtree is skipped).
  // Iframes have their own copy of this script.
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT',
    'OPTION', 'IFRAME', 'FRAME', 'OBJECT', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'HEAD',
  ]);

  // The site the user sees: the top page's host, also inside iframes, so
  // excluding a site also covers the frames embedded in it.
  function siteHost() {
    const origins = location.ancestorOrigins;
    if (origins && origins.length) {
      try { return new URL(origins[origins.length - 1]).hostname; } catch { /* fall through */ }
    }
    return location.hostname;
  }

  function isActive() {
    return settings.enabled && !S.isSiteExcluded(siteHost(), settings.excludedSites);
  }

  // ---------- Highlight styles ----------
  // Colors are validated by settings.js and names are built from safe ids, so
  // the CSS text cannot be used for injection. ::highlight() rules do not
  // cross into shadow trees, so shadow roots adopt a copy of the sheet.

  let styleEl = null;
  let watchStyle = ''; // rules for the current watch groups
  const shadowSheet = new CSSStyleSheet();

  function rule(name, color, text) {
    const c = M.isValidColor(color) ? color : '#FFFF00';
    return `::highlight(${name}) { background-color: ${c}; color: ${text || M.contrastTextColor(c)}; }`;
  }

  function writeStyles() {
    const css = [
      rule(SELECTION_NAME, settings.color),
      watchStyle,
      rule(CURRENT_NAME, CURRENT_COLOR, '#ffffff'),
    ].join('\n');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.dataset.extSelectText = '';
      (document.head || document.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== css) {
      styleEl.textContent = css; // never innerHTML
      shadowSheet.replaceSync(css);
    }
  }

  function adoptInto(shadowRoot) {
    try {
      if (!shadowRoot.adoptedStyleSheets.includes(shadowSheet)) {
        shadowRoot.adoptedStyleSheets.push(shadowSheet);
      }
    } catch { /* closed or exotic root: highlights there stay unstyled */ }
  }

  // ---------- Page text index ----------
  // The visible text of the page is joined into one string so text spanning
  // several elements (e.g. "a <b>very</b> long sentence") matches. A "\n"
  // separator is inserted at <br> and between different block elements,
  // mirroring the line breaks that selection.toString() produces.
  // Shadow roots (open, and closed via chrome.dom) are indexed in place.

  function shadowRootOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    try {
      return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) || null;
    } catch {
      return null;
    }
  }

  function parentAcrossShadow(el) {
    if (el.parentElement) return el.parentElement;
    const parent = el.parentNode;
    return parent && parent.host ? parent.host : null;
  }

  function buildIndex(body) {
    const parts = [];
    const nodes = []; // { node, start } where start is the offset in the joined text
    const shadowRoots = [];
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
      while (el && el !== body) {
        if (!displayOf(el).startsWith('inline')) return el;
        el = parentAcrossShadow(el);
      }
      return body;
    };
    const addSeparator = () => {
      parts.push('\n');
      length += 1;
    };

    const filter = {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          return node.data.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (SKIP_TAGS.has(node.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
        if (node.checkVisibility && !node.checkVisibility()) return NodeFilter.FILTER_REJECT;
        if (node.tagName === 'BR' || shadowRootOf(node)) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      },
    };

    const walkRoot = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.tagName === 'BR') {
            addSeparator();
            continue;
          }
          const shadow = shadowRootOf(node);
          if (shadow) {
            shadowRoots.push(shadow);
            walkRoot(shadow); // then the walker continues into slotted light DOM
          }
          continue;
        }
        const block = blockAncestor(node.parentElement || parentAcrossShadow(node));
        if (lastBlock && block !== lastBlock) addSeparator();
        lastBlock = block;
        nodes.push({ node, start: length });
        parts.push(node.data);
        length += node.data.length;
      }
    };
    walkRoot(body);
    return { text: parts.join(''), nodes, shadowRoots };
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

  // Matches -> hits ({ range, start }). Needles are trimmed, so start and
  // end-1 fall inside text nodes, never on an inserted separator. A Range
  // cannot cross a shadow boundary, so such matches are dropped.
  function toHits(index, matches) {
    const hits = [];
    for (const { start, end } of matches) {
      const a = locate(index.nodes, start, false);
      const b = locate(index.nodes, end, true);
      if (a.node.getRootNode() !== b.node.getRootNode()) continue;
      const range = new Range();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      hits.push({ range, start });
    }
    return hits;
  }

  function currentIndex() {
    if (!document.body) return null;
    const index = buildIndex(document.body);
    for (const root of index.shadowRoots) {
      adoptInto(root);
      observeRoot(root);
    }
    return index.nodes.length ? index : null;
  }

  // currentIndex() for several updates in a row: the page is indexed at most once.
  function sharedIndex() {
    let built = false;
    let index = null;
    return () => {
      if (!built) {
        built = true;
        index = currentIndex();
      }
      return index;
    };
  }

  // ---------- Counts (toolbar badge) ----------

  let lastCounts = '';
  function sendCounts(message) {
    try {
      chrome.runtime.sendMessage({ type: 'counts', top: isTop, ...message }).catch(() => {});
    } catch { /* extension reloaded: this script is orphaned */ }
  }
  function reportCounts(selection, watch) {
    const key = `${selection}/${watch}`;
    if (key === lastCounts) return;
    lastCounts = key;
    sendCounts({ selection, watch });
  }

  // A frame that goes away (an iframe removed from the page, the page left, the tab
  // closed) takes its matches off the badge. The background matches "gone" to this
  // document, so a late message can't touch the page that replaced it.
  addEventListener('pagehide', () => {
    sendCounts({ gone: true });
    lastCounts = '';
  });

  // Back/forward cache: the page comes back without page-start.js or this script
  // running again, and Chrome has cleared the badge on navigation, so every frame
  // reports its counts again. No reset is needed: the page that was left removed
  // its own frames on pagehide.
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    if (isTop) {
      // Tells the background this is the tab's top page again (it then asks every frame
      // to recount, so iframes that reported before this message are counted too).
      lastCounts = `${selectionHits.length}/${watchHits.length}`;
      sendCounts({ selection: selectionHits.length, watch: watchHits.length, restored: true });
    } else {
      reportCounts(selectionHits.length, watchHits.length);
    }
  });

  // ---------- Selection highlighting ----------

  let selectionHits = [];
  let watchHits = [];

  function selectionIsEditable(sel) {
    const el = sel.anchorNode && (sel.anchorNode.nodeType === Node.ELEMENT_NODE
      ? sel.anchorNode
      : sel.anchorNode.parentElement);
    return !!(el && el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
  }

  function clearSelectionHighlight() {
    CSS.highlights.delete(SELECTION_NAME);
    selectionHits = [];
    resetCurrent();
    reportCounts(0, watchHits.length);
  }

  function updateSelection(getIndex = currentIndex) {
    const sel = document.getSelection();
    if (!isActive() || !sel || sel.isCollapsed || sel.rangeCount === 0 || selectionIsEditable(sel)) {
      clearSelectionHighlight();
      return;
    }
    const needle = M.prepareNeedle(sel.toString(), settings.minLength);
    const index = needle && getIndex();
    if (!index) {
      clearSelectionHighlight();
      return;
    }
    const hits = toHits(index, M.findMatches(index.text, needle, {
      caseSensitive: settings.caseSensitive,
      wholeWord: settings.wholeWord,
    }));
    if (!hits.length) {
      clearSelectionHighlight();
      return;
    }
    writeStyles();
    const highlight = new Highlight(...hits.map((h) => h.range));
    highlight.priority = 1; // draw the selection on top of watch-list highlights
    CSS.highlights.set(SELECTION_NAME, highlight);
    selectionHits = hits;
    resetCurrent();
    reportCounts(hits.length, watchHits.length);
  }

  // ---------- Watch list highlighting ----------

  let watchNames = new Set(); // highlight names currently registered by us

  function updateWatchList(getIndex = currentIndex) {
    const groups = isActive() ? S.watchGroups(settings) : [];
    syncObserver(groups.length > 0); // before indexing, so shadow roots get observed too
    const index = groups.length ? getIndex() : null;
    const nextNames = new Set();
    const rules = [];
    const allHits = [];

    if (index) {
      for (const group of groups) {
        const hits = [];
        for (const entry of group.entries) {
          const needle = entry.regex ? entry.text : M.prepareNeedle(entry.text, 1);
          if (!needle) continue;
          hits.push(...toHits(index, M.findMatches(index.text, needle, {
            caseSensitive: entry.caseSensitive,
            wholeWord: entry.wholeWord,
            regex: entry.regex,
          })));
        }
        if (!hits.length) continue;
        CSS.highlights.set(group.name, new Highlight(...hits.map((h) => h.range)));
        nextNames.add(group.name);
        rules.push(rule(group.name, group.color));
        allHits.push(...hits);
      }
    }

    for (const name of watchNames) {
      if (!nextNames.has(name)) CSS.highlights.delete(name);
    }
    watchNames = nextNames;
    watchStyle = rules.join('\n');
    if (nextNames.size || styleEl) writeStyles();

    allHits.sort((a, b) => a.start - b.start);
    if (!selectionHits.length && watchHits.length !== allHits.length) resetCurrent();
    watchHits = allHits;
    reportCounts(selectionHits.length, watchHits.length);
  }

  function clearAll() {
    clearSelectionHighlight();
    for (const name of watchNames) CSS.highlights.delete(name);
    watchNames = new Set();
    watchHits = [];
    syncObserver(false);
    reportCounts(0, 0);
  }

  // ---------- Jump between matches ----------
  // Navigates the selection's matches if there is a selection, otherwise the
  // watch-list matches, in page order. The current match is drawn on top.

  let currentIndexInHits = -1;

  function resetCurrent() {
    currentIndexInHits = -1;
    CSS.highlights.delete(CURRENT_NAME);
  }

  function navigate(direction) {
    const hits = selectionHits.length ? selectionHits : watchHits;
    if (!hits.length) return { index: 0, count: 0 };
    const n = hits.length;
    if (currentIndexInHits < 0) currentIndexInHits = direction > 0 ? 0 : n - 1;
    else currentIndexInHits = (currentIndexInHits + direction + n) % n;

    const { range } = hits[currentIndexInHits];
    writeStyles();
    const highlight = new Highlight(range);
    highlight.priority = 2;
    CSS.highlights.set(CURRENT_NAME, highlight);

    const el = range.startContainer.parentElement;
    if (el) {
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    }
    return { index: currentIndexInHits + 1, count: n };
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
  const observerOptions = { childList: true, subtree: true, characterData: true };
  let observing = false;
  let observedRoots = new WeakSet();

  function observeRoot(root) {
    if (!observing || observedRoots.has(root)) return;
    observer.observe(root, observerOptions);
    observedRoots.add(root);
  }

  function syncObserver(wanted) {
    if (wanted && !observing && document.body) {
      // Our own <style> lives in <head>, outside the observed subtree, so
      // updating it cannot trigger a re-scan loop.
      observing = true;
      observeRoot(document.body);
    } else if (!wanted && observing) {
      observer.disconnect();
      observedRoots = new WeakSet();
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
    timer = setTimeout(() => updateSelection(), DEBOUNCE_MS);
  });

  function applySettings() {
    if (!isActive()) {
      clearAll();
      return;
    }
    const getIndex = sharedIndex(); // one walk of the page for both updates
    updateWatchList(getIndex);
    updateSelection(getIndex); // re-apply to the current selection with the new settings
  }

  function loadSettings() {
    chrome.storage.sync.get(S.DEFAULTS).then((raw) => {
      settings = S.normalizeSettings(raw);
      applySettings();
    }).catch(() => { /* extension reloaded or storage unavailable: keep defaults */ });
  }

  if (globalThis.chrome && chrome.storage) {
    // page-start.js already told the badge to forget the previous page's counts
    // (at document_start, before any iframe could report). Nothing to report until
    // there are matches.
    if (isTop) lastCounts = '0/0';
    loadSettings();
    chrome.storage.onChanged.addListener((_changes, area) => {
      if (area === 'sync') loadSettings();
    });

    // Requests from the background script and the popup. Every frame handles
    // "recount"; only the top frame answers the others, so each request gets
    // exactly one response.
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return undefined;
      // Every frame: the background dropped this tab's counts (a different top page) and
      // asks for them again.
      if (message.type === 'recount') {
        lastCounts = '';
        reportCounts(selectionHits.length, watchHits.length);
        return undefined;
      }
      if (!isTop) return undefined;
      if (message.type === 'navigate') {
        sendResponse(isActive() ? navigate(message.direction === -1 ? -1 : 1) : { index: 0, count: 0 });
      } else if (message.type === 'pageInfo') {
        const sel = document.getSelection();
        sendResponse({
          host: siteHost(),
          selection: sel ? sel.toString().trim().slice(0, S.MAX_ENTRY_LENGTH) : '',
        });
      }
      return undefined;
    });
  }
})();
