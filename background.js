// Service worker: toolbar badge with match counts, keyboard shortcuts for
// jumping between matches, and the "Add to watch list" context menu.
'use strict';

// Trusted Types (manifest CSP): importScripts() takes a TrustedScriptURL. One named policy that
// only hands out the bundled settings.js.
const scriptPolicy = trustedTypes.createPolicy('ext-select-text-sw', {
  createScriptURL: (url) => {
    if (url !== 'settings.js') throw new TypeError('importScripts: only settings.js is allowed');
    return url;
  },
});
importScripts(scriptPolicy.createScriptURL('settings.js'));
const S = globalThis.SelectTextSettings;

const BADGE_SELECTION = '#3D6B8C'; // fjord: matches of the current selection
const BADGE_WATCH = '#6B7682'; // mist: watch-list matches
const MENU_ID = 'add-to-watch-list';

// ---------- Badge ----------
// Counts arrive per frame; the badge shows the tab's total. Selection
// matches win over watch-list matches while something is selected.

// Chrome stops an idle service worker after ~30 s, so the counts are also kept in
// storage.session (one key per tab) and read back when the worker starts again.
// Every handler awaits `restored` before touching `counts`, and they resume in
// arrival order, so updates are not lost or reordered.

const counts = new Map(); // tabId -> Map(frameId -> { documentId, selection, watch })
const topDocuments = new Map(); // tabId -> documentId of the tab's top-level page
const COUNTS_PREFIX = 'counts:';
const TOP_PREFIX = 'top:';

const restored = chrome.storage.session.get(null).then((all) => {
  for (const [key, value] of Object.entries(all || {})) {
    if (key.startsWith(TOP_PREFIX) && typeof value === 'string') {
      const tabId = Number(key.slice(TOP_PREFIX.length));
      if (Number.isInteger(tabId) && !topDocuments.has(tabId)) topDocuments.set(tabId, value);
      continue;
    }
    if (!key.startsWith(COUNTS_PREFIX) || !value || typeof value !== 'object') continue;
    const tabId = Number(key.slice(COUNTS_PREFIX.length));
    if (!Number.isInteger(tabId) || counts.has(tabId)) continue;
    counts.set(tabId, new Map(Object.entries(value).map(([f, c]) => [Number(f), c])));
  }
}).catch(() => { /* storage.session unavailable: start empty */ });

function saveTopDocument(tabId) {
  const key = TOP_PREFIX + tabId;
  const id = topDocuments.get(tabId);
  (id ? chrome.storage.session.set({ [key]: id }) : chrome.storage.session.remove(key))
    .catch(() => { /* quota or shutdown */ });
}

function saveCounts(tabId) {
  const key = COUNTS_PREFIX + tabId;
  const frames = counts.get(tabId);
  const write = frames
    ? chrome.storage.session.set({ [key]: Object.fromEntries(frames) })
    : chrome.storage.session.remove(key);
  write.catch(() => { /* quota or shutdown: the in-memory counts still work */ });
}

function badgeText(n) {
  if (!n) return '';
  return n > 999 ? '999+' : String(n);
}

async function updateBadge(tabId) {
  await restored;
  const frames = counts.get(tabId);
  let selection = 0;
  let watch = 0;
  if (frames) {
    for (const c of frames.values()) {
      selection += c.selection;
      watch += c.watch;
    }
  }
  const showSelection = selection > 0;
  const n = showSelection ? selection : watch;
  try {
    await chrome.action.setBadgeText({ tabId, text: badgeText(n) });
    if (n) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: showSelection ? BADGE_SELECTION : BADGE_WATCH });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
    }
    await chrome.action.setTitle({
      tabId,
      title: n
        ? `Select Text Highlighter: ${n} ${showSelection ? 'matches of your selection' : 'watch-list matches'}`
        : 'Select Text Highlighter settings',
    });
  } catch { /* tab closed meanwhile */ }
}

const toCount = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'counts' || !sender.tab) return;
  const tabId = sender.tab.id;
  const frameId = sender.frameId ?? 0;
  // Which document sent it: frame ids are reused (every top-level page is frame 0), so a
  // late message from a page being left must not touch the page that replaced it.
  const documentId = typeof sender.documentId === 'string' ? sender.documentId : undefined;
  // Only the page on screen counts: a page Chrome prerenders in the background, or one in the
  // back/forward cache, must not write into the live page's counts ("gone" is still handled,
  // since a page being left is no longer active).
  if (!message.gone && sender.documentLifecycle && sender.documentLifecycle !== 'active') return;
  restored.then(() => {
    if (message.gone) {
      // The frame's document went away (iframe removed, page left, tab closed). Remove its
      // entry only if it is still that document's, and never create an entry for it.
      const frames = counts.get(tabId);
      const entry = frames && frames.get(frameId);
      if (!entry || (entry.documentId && documentId && entry.documentId !== documentId)) return;
      frames.delete(frameId);
      if (!frames.size) counts.delete(tabId);
      saveCounts(tabId);
      updateBadge(tabId);
      return;
    }
    // A different top-level page. It is adopted only when it says so: page-start.js's reset
    // (a new page, at document_start) or the restored flag (Back/Forward cache). Then every
    // frame of the page before is forgotten, even ones whose "gone" never arrived (crashed
    // renderer), and on a restore the live frames are asked to report again. Any other report
    // from an unknown top document is a late one from a page being left: ignore it. With no
    // top page known yet (extension just updated, storage lost), adopt the first one.
    const knownTop = topDocuments.get(tabId);
    if (frameId === 0 && documentId && knownTop !== documentId) {
      if (knownTop && !message.reset && !message.restored) return;
      counts.delete(tabId);
      topDocuments.set(tabId, documentId);
      saveTopDocument(tabId);
      if (message.restored) {
        chrome.tabs.sendMessage(tabId, { type: 'recount' }).catch(() => { /* no content script */ });
      }
    } else if (!documentId && message.top && message.reset) {
      counts.delete(tabId); // no documentId (older Chrome): reset on every new page
    }
    if (!counts.has(tabId)) counts.set(tabId, new Map());
    counts.get(tabId).set(frameId, {
      documentId,
      selection: toCount(message.selection),
      watch: toCount(message.watch),
    });
    saveCounts(tabId);
    updateBadge(tabId);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  restored.then(() => {
    counts.delete(tabId);
    topDocuments.delete(tabId);
    saveCounts(tabId);
    saveTopDocument(tabId);
  });
});

// ---------- Jump between matches ----------

async function handleCommand(command, tab) {
  const direction = command === 'previous-match' ? -1 : command === 'next-match' ? 1 : 0;
  if (!direction || !tab || tab.id === undefined) return null;
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'navigate', direction }, { frameId: 0 });
    if (result && result.count) {
      await chrome.action.setTitle({ tabId: tab.id, title: `Match ${result.index} of ${result.count}` });
    }
    return result;
  } catch {
    return null; // no content script on this page (e.g. chrome:// pages)
  }
}

chrome.commands.onCommand.addListener((command, tab) => { handleCommand(command, tab); });

// ---------- "Add to watch list" from the page ----------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Add “%s” to watch list',
    contexts: ['selection'],
  });
});

async function addToWatchList(text) {
  const settings = S.normalizeSettings(await chrome.storage.sync.get(S.DEFAULTS));
  const result = S.addWatchEntry(settings, text);
  if (result.error) return result;
  await chrome.storage.sync.set({ watchList: result.watchList });
  return result;
}

async function flashBadge(tabId, text) {
  if (tabId === undefined) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_SELECTION });
    await chrome.action.setBadgeText({ tabId, text });
  } catch { return; }
  setTimeout(() => updateBadge(tabId), 1500);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  let result;
  try {
    result = await addToWatchList(info.selectionText);
  } catch {
    result = { error: 'save' }; // e.g. storage.sync quota exceeded
  }
  flashBadge(tab?.id, result.error ? (result.error === 'duplicate' ? '=' : '!') : '+');
});

// Exposed for the end-to-end tests (they call these from the worker context).
globalThis.handleCommand = handleCommand;
globalThis.addToWatchList = addToWatchList;
