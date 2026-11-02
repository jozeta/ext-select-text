# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Chrome and Edge extension (Manifest V3, one build for both). When the user selects text on a
page, every other occurrence of that text on the page is highlighted. Reference extension:
[Selection Highlighter](https://chromewebstore.google.com/detail/selection-highlighter/nepmkgohgoagfgcoegjaggacodcpdibj).

Created 2026-11-02. v1 feature-complete (all build steps done); not yet published. **Keep this file up to date** as the
code lands.

## Commands

```sh
chrome://extensions (or edge://extensions) → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
node --test                  # unit tests (tests/*.test.js)
# Browser check: Chrome for Testing (~/Library/Caches/ms-playwright/chromium-*) accepts
# --load-extension; branded Chrome no longer does. Drive it over CDP to test the real extension.
```

CI (`.github/workflows/ci.yml`) runs `node --check` on every .js file, `node --test`, and
validates JSON.

## Tech choices

- Plain JavaScript. No build step, no dependencies, no bundler, no TypeScript.
- Highlighting uses the **CSS Custom Highlight API** (`CSS.highlights`, `::highlight()`), so the
  page DOM is never modified. Do not wrap matches in elements.
- Settings live in `chrome.storage.sync`. The content script listens to `storage.onChanged` so
  changes apply to open tabs without a reload.
- Permissions: `storage`, plus a content script on `<all_urls>`. Don't add others without asking.
- No network requests, analytics or remote code.

## Layout

- `manifest.json`: MV3 manifest. Popup and `options_ui` both point at `popup.html`.
- `matcher.js`: pure function(s) that find match offsets in a string. No DOM, no `chrome.*`, so it
  runs in Node tests. Loaded as a content script before `content.js`.
- `content.js`: listens for `selectionchange` (debounced ~150 ms), walks the page's text nodes,
  uses `matcher.js`, and builds `Range`s into a named highlight.
- `settings.js`: `DEFAULTS` and `normalizeSettings()`; every value read from storage goes through
  it (strict `#rrggbb` colors, clamped `minLength`, validated watch-list entries and ids).
  Loaded by the content script, the popup and the tests.
- `scheduler.js`: pure re-scan timing (debounce / max wait / back-off), tested with a fake clock.
- `popup.html`, `popup.js`, `popup.css`: the settings UI. Each control saves **only its own key**
  (no read-modify-write of all keys, which lost quick successive changes).
- `tests/*.test.js`: `node:test` tests for the matcher, settings and scheduler.
- `tests/fixtures/page.html`: manual test page (sentences split across `<b>`/`<br>`, hidden text,
  textarea, word-boundary cases). Serve the repo root and inject `matcher.js` + `content.js`, or
  load the unpacked extension and open it.
- Page text is indexed as one string (text nodes joined, `\n` inserted at `<br>` and block
  boundaries) so selections spanning elements match; offsets map back to `Range`s.

## Behaviour (v1)

| Setting            | Storage key     | Default   |
| ------------------ | --------------- | --------- |
| Highlight color    | `color`         | `#FFFF00` |
| Minimum characters | `minLength`     | `3`       |
| Case-sensitive     | `caseSensitive` | `false`   |
| Whole words only   | `wholeWord`     | `false`   |

- The selection is trimmed. Whitespace-only selections, or ones shorter than `minLength`, clear
  all highlights.
- The selected text itself is highlighted along with the other matches.
- At most ~1000 highlights per page, to keep large pages responsive.
- Skip text in `<script>`, `<style>`, `<noscript>`, `<textarea>`, `<input>` and hidden elements.
- Out of scope for v1: input/textarea contents, cross-origin iframes, PDFs and `chrome://` pages, a
  match counter, keyboard shortcuts, an on/off switch.

### Watch list (auto-highlighted entries)

| Setting                  | Storage key      | Default                                         |
| ------------------------ | ---------------- | ----------------------------------------------- |
| Entries                  | `watchList`      | `[]` of `{ id, text, caseSensitive, wholeWord, color }` |
| Color mode               | `watchColorMode` | `"single"` (or `"perEntry"`)                    |
| Single color             | `watchColor`     | `#FFA500`                                       |

- Entries are highlighted on every website as soon as the page loads; no selection needed.
- Case-sensitive and whole-words are **per entry** (both default off). `minLength` does not apply.
- Color: in `"single"` mode all entries share `watchColor` (one `Highlight`); in `"perEntry"` mode
  each entry gets its own named highlight (`ext-select-text-w-<id>`) and `::highlight()` rule.
- Same matching rules as the selection (whitespace-insensitive, spans elements).
- Pages that change after load are re-scanned: a `MutationObserver` on `document.body` (only while
  the list is non-empty) feeds `scheduler.js` — debounce 300 ms, max wait 1 s, and after each scan
  a gap of max(500 ms, 10 × scan time). Hidden tabs defer the scan until `visibilitychange`.
  Known gap: if a site replaces the `<body>` element itself, the observer is not re-attached.
- Selection highlights keep working on top, in their own highlight layer (`priority = 1`).
- `settings.watchGroups()` maps settings to `{ name, color, entries }` groups; `content.js` keeps
  the set of names it registered and deletes stale ones on every update.
- The popup keeps the list in memory and writes the whole `watchList` on each change. Duplicate
  texts (case-insensitive) are refused; a failed save (quota) is reported and rolled back.
- `chrome.storage.sync` has per-item (~8 KB) and total (~100 KB) quotas; very long lists may need
  `storage.local` later.

## Build order

1. ✅ `matcher.js` with tests, plus the `node --test` step in CI
2. ✅ `content.js` with hard-coded defaults
3. ✅ Settings popup and storage (selection settings)
4. ✅ Live updates when settings change
5. ✅ Watch list: storage, popup UI, highlighting on load
6. ✅ Watch list: re-scan pages that change (batched `MutationObserver`)
7. ✅ README screenshots, CHANGELOG

Screenshots in `docs/screenshots/` were generated by driving Chrome for Testing over CDP with the
unpacked extension loaded; regenerate them when the UI changes.

Possible next steps (not agreed yet): extension icons, Edge testing, Web Store packaging.

## Working agreements

- Plan before building: agree on goals, scope and tech choices first, then implement in small,
  tested steps.
- Never commit secrets. `.env` files are gitignored; commit only `.env.example` with placeholders.
- Treat page content as untrusted: never use `innerHTML`/`eval` with it.
- Add or update tests with every behaviour change, and keep CI green.
- Record user-visible changes under "Unreleased" in `CHANGELOG.md`.
- There is no GitHub remote yet. Don't push or create repos unless asked.
