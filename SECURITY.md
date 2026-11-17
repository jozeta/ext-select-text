# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

If this project is hosted on GitHub, report it privately through the repository's **Security** tab
→ **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you expect.

This is a personal project maintained in spare time. You can expect an acknowledgement within a
week, and fixes as soon as practical.

## Supported versions

Only the latest version on the `main` branch receives security fixes.

## Threat model

### Assets

- The user's settings and watch list (words and sentences they care about) in `chrome.storage.sync`; the watch list can reveal what they are looking for.
- The text of pages the user reads: the content script sees all of it, so it must not leak or alter it.
- Integrity of the pages themselves: highlighting must not change or break a site.

### Untrusted input

- Page text, DOM and shadow roots read by `content.js` (all sites, all frames, `<all_urls>`).
- Text the user selects on a page (also added to the watch list through the context menu in `background.js`).
- Values read back from `chrome.storage.sync` (could be corrupted or written by another synced device).
- Regular expressions in watch-list "pattern" entries, and messages between the content script, background and popup.

### Trust boundaries

- Web page -> content script: the page is untrusted; `content.js` only reads text and builds `Range`s for the CSS Custom Highlight API, it never inserts page text into the DOM as HTML.
- Storage -> code: every value goes through `normalizeSettings()` in `settings.js` (strict `#rrggbb` colors, clamped numbers, validated entries).
- Content script -> background/popup via `chrome.runtime` messages: extension-internal only; the extension declares no `externally_connectable`.
- No network access: the extension makes no requests and loads no remote code.

### Top risks

1. **DOM XSS in the popup or injected styles.** No `innerHTML` or `eval` is used; the popup builds elements with DOM APIs and the content script sets `textContent` on its style element. ESLint (`no-unsanitized`) fails CI on unsafe sinks, and the extension-pages CSP is `script-src 'self'` plus `require-trusted-types-for 'script'` (the one script-URL sink, `importScripts` in `background.js`, uses a single named policy that only returns `settings.js`).
2. **CSS injection through stored colors.** Colors are written into a stylesheet; `normalizeSettings()` accepts only `#rrggbb`.
3. **Regex denial of service (ReDoS).** A user-written pattern entry can be slow on large pages. Guards today: invalid patterns are skipped, empty matches are stepped over, highlights are capped at about 1000 per page and re-scans are throttled by `scheduler.js`. There is no regex timeout or complexity check, so a pathological pattern can still hang a tab (a user-self-inflicted risk, not a remote one).
4. **Broad access: `<all_urls>` content script in all frames.** Necessary for the feature. The code makes no network requests and sends nothing off the page; the only data leaving the content script is a match count to the background.
5. **Page-driven performance abuse.** A hostile page can be huge or mutate constantly; the highlight cap, debounce/back-off scheduling and skipping of hidden tabs limit the cost.

