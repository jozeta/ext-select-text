// Runs in the top frame at document_start: a new page is loading, so the badge
// forgets the previous page's frame counts. This runs before any iframe of the
// new page exists, so it can never wipe counts the new page's iframes report.
//
// A page Chrome prerenders in the background waits until it is actually opened,
// then announces itself as "restored": its frames reported while prerendering
// (the background ignores those), so the background asks them all to recount.
'use strict';
(() => {
  const send = (message) => {
    try {
      chrome.runtime.sendMessage({ type: 'counts', selection: 0, watch: 0, top: true, ...message }).catch(() => {});
    } catch { /* extension reloaded: this script is orphaned */ }
  };
  if (document.prerendering) {
    document.addEventListener('prerenderingchange', () => send({ restored: true }), { once: true });
  } else {
    send({ reset: true });
  }
})();
