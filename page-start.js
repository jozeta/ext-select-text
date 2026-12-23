// Runs in the top frame at document_start: a new page is loading, so the badge
// forgets the previous page's frame counts. This runs before any iframe of the
// new page exists, so it can never wipe counts the new page's iframes report.
'use strict';
try {
  chrome.runtime.sendMessage({ type: 'counts', selection: 0, watch: 0, top: true, reset: true }).catch(() => {});
} catch { /* extension reloaded: this script is orphaned */ }
