# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Chrome and Edge extension (Manifest V3, one build for both). When the user selects text on a
page, every other occurrence of that text on the page is highlighted. Reference extension:
[Selection Highlighter](https://chromewebstore.google.com/detail/selection-highlighter/nepmkgohgoagfgcoegjaggacodcpdibj).

Created 2026-11-02. v0.2.4. Published in the Chrome Web Store (https://chromewebstore.google.com/detail/select-text-highlighter/dfahlknhojmnaphbehdkbakgbffijcgp, item id `dfahlknhojmnaphbehdkbakgbffijcgp`); updates are uploaded under Package on that item. Repo public since 2026-12-23. **Keep this file up to date** as the
code lands.

## Commands

```sh
chrome://extensions (or edge://extensions) → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
node --test                           # unit tests (tests/*.test.js)
node tests/e2e/run.mjs                # e2e: real extension in headless Chrome for Testing
node tests/e2e/run.mjs --screenshots  # e2e + regenerate docs/screenshots/*.png
node scripts/render-icons.mjs         # icons/*.svg -> icons/icon-{16,32,48,128}.png
npm run package                       # dist/ext-select-text-<version>.zip for the stores
node scripts/store-screenshots.mjs    # docs/store/store-*.png, 1280×800 store screenshots
# Chrome for Testing is found via $CHROME_PATH or the Playwright cache; branded Chrome no longer
# accepts --load-extension. Run the e2e tests after any UI or content-script change.
# Chrome for Testing 158.0.8127.18 (Playwright chromium-1254) never loads the localhost fixture
# page on macOS; launch() probes each build with a local page and skips the ones that fail
# (CHROME_PATH pins one build and skips the probe). Chrome for Testing 160 crashes every page
# unless launched with --disable-field-trial-config (its field-trial config sets a V8 flag the
# renderer rejects); launchOne() passes it.
```

CI (`.github/workflows/ci.yml`) runs `node --check` on every .js file, `node --test`, and
validates JSON.

## Tech choices

- Plain JavaScript. No build step, no dependencies, no bundler, no TypeScript.
- Highlighting uses the **CSS Custom Highlight API** (`CSS.highlights`, `::highlight()`), so the
  page DOM is never modified. Do not wrap matches in elements.
- Settings live in `chrome.storage.sync`. The content script listens to `storage.onChanged` so
  changes apply to open tabs without a reload.
- Permissions: `storage`, `contextMenus`, plus a content script on `<all_urls>` in all frames.
  Don't add others without asking.
- No network requests, analytics or remote code.

## Layout

- `manifest.json`: MV3 manifest. Popup and `options_ui` both point at `popup.html`. Content
  scripts run with `all_frames` + `match_origin_as_fallback`.
- `background.js`: service worker. Badge (per-tab, per-frame match counts sent by content
  scripts, mirrored in `storage.session` so a worker restart keeps them; each entry records the
  sender's `documentId`, and a frame's `gone` message on `pagehide` only removes its own document's
  entry, since frame ids are reused across pages. It also remembers each tab's top `documentId`: when
  frame 0 reports from a different document with `reset` (page-start.js) or `restored` (a
  back/forward-cache `pageshow`) it drops the tab's entries (and on `restored` sends `recount` to
  every frame); other frame-0 reports from an unknown document are late ones and are ignored), `commands` next/previous-match → `navigate` message to frame 0, and the
  "Add to watch list" context menu (uses `settings.addWatchEntry`). Exposes `handleCommand` and
  `addToWatchList` on `globalThis` for the e2e tests.
- `page-start.js`: top frame only, `document_start`: tells the badge a new page is loading
  (`reset`), before any iframe of that page can report its counts. A prerendered page waits for
  `prerenderingchange` and sends `restored` instead. The background ignores reports from documents
  whose `documentLifecycle` isn't `active` (prerender, back/forward cache).
- `matcher.js`: pure function(s) that find match offsets in a string. No DOM, no `chrome.*`, so it
  runs in Node tests. Loaded as a content script before `content.js`.
- `content.js`: listens for `selectionchange` (debounced ~150 ms), walks the page's text nodes
  (descending into open and closed shadow roots via `chrome.dom.openOrClosedShadowRoot`), uses
  `matcher.js`, and builds `Range`s into named highlights. Shadow roots adopt a copy of the
  ::highlight stylesheet (rules don't cross shadow boundaries) and are observed for changes.
  Answers `navigate` and `pageInfo` messages (top frame only); reports counts to the background,
  clears them on `pagehide` and re-reports them on a back/forward-cache `pageshow`.
  Pause/exclusion is checked against the **top** page's host (`location.ancestorOrigins`).
- `settings.js`: `DEFAULTS` and `normalizeSettings()`; every value read from storage goes through
  it (strict `#rrggbb` colors, clamped `minLength`, validated watch-list entries and ids).
  Loaded by the content script, the popup and the tests.
- `scheduler.js`: pure re-scan timing (debounce / max wait / back-off), tested with a fake clock.
- `popup.html`, `popup.js`, `popup.css`: the settings UI. Each control saves **only its own key**
  (no read-modify-write of all keys, which lost quick successive changes).
- `tests/*.test.js`: `node:test` tests for the matcher, settings, scheduler and the badge
  (`background.test.js` runs `background.js` in a VM with a fake `chrome`).
- `tests/e2e/browser.mjs`: dependency-free CDP driver (launch Chrome for Testing with the unpacked
  extension, static server, tabs). `tests/e2e/run.mjs`: the e2e scenarios. Popup controls are
  targeted by ids and `data-toggle` / `data-action` attributes; keep those stable.
- `scripts/package.mjs`: the store zip, dependency-free. The file list comes from the manifest
  (icons, content scripts, worker + its `importScripts`/`createScriptURL` files) and the popup's
  `<script>`/`<link>` tags, so new files are included automatically; tested in
  `tests/package.test.js`. `store-listing.md` (gitignored) holds the store texts.
- `icons/`: `icon.svg` (48/128) and `icon-small.svg` (16/32, simplified) are the sources; PNGs
  are generated by `scripts/render-icons.mjs`.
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
| On / off           | `enabled`       | `true`    |
| Excluded sites     | `excludedSites` | `[]` (hostnames; also cover subdomains) |

- The selection is trimmed. Whitespace-only selections, or ones shorter than `minLength`, clear
  all highlights.
- The selected text itself is highlighted along with the other matches.
- At most ~1000 highlights per page, to keep large pages responsive.
- Skip text in `<script>`, `<style>`, `<noscript>`, `<textarea>`, `<input>` and hidden elements.
- Out of scope: input/textarea contents, PDFs and `chrome://` pages. Each frame handles its own
  selection (no cross-frame matching); navigation works in the top frame only.
- Badge: selection count (fjord) wins over watch-list count (mist). Navigation walks selection
  hits if any, otherwise watch hits, in page order; the current hit is `ext-select-text-current`
  (priority 2).
- Pattern entries (`regex: true`) compile with flags `gu` (+`i`); invalid ones are skipped on the
  page and flagged in the popup (`matcher.regexError`). Empty matches are stepped over.

### Watch list (auto-highlighted entries)

| Setting                  | Storage key      | Default                                         |
| ------------------------ | ---------------- | ----------------------------------------------- |
| Entries                  | `watchList`      | `[]` of `{ id, text, caseSensitive, wholeWord, color, enabled, regex }` |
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

Store screenshots in `docs/store/` (1280×800, the size the Chrome Web Store needs) come from
`node scripts/store-screenshots.mjs`, using the fictional article `docs/store/demo.html`.
Screenshots in `docs/screenshots/` come from `node tests/e2e/run.mjs --screenshots`; regenerate
them when the UI changes.

## Design rules (Fjord)

- Tokens live in `popup.css` `:root` (light) and the `prefers-color-scheme: dark` block. Snow
  `#f6f7f5`, slate `#26303b`, mist, frost `#e2e5e3`, fjord `#3d6b8c`; dark: polar night `#161b22`.
  The soft yellow `#F2D64B` is only for the logo.
- One memorable element: the reflection mark. Everything else stays quiet: hairline dividers, no
  gradients, sentence-case headings, no all-caps labels, no monospace text.
- UI icons are SVG `<symbol>`s in `popup.html` on a 16 px grid, 1.5 px stroke, `currentColor`.
- Per-entry highlight colors come from `ENTRY_PALETTE` in `settings.js` (Nordic, all ≥ 7:1 with
  black text, which is tested). The selection default (`#FFFF00`) and watch default (`#FFA500`)
  were chosen by the user; don't change them without asking.
- Error and status copy says what happened and what to do.
- Entry text is a `<button data-action="edit">`; clicking swaps in `input.text.edit`
  (`settings.updateWatchEntryText` validates). Storage-driven re-renders wait while editing.
- The watch-list help panel (`#watchHelp`) is `position: fixed` and placed by `placeInfo()` in
  `popup.js` so it stays inside Chrome's 600 px popup. Its pattern examples are parsed and
  checked by a unit test in `tests/matcher.test.js`: add a test case when you add an example.

Ideas not yet agreed: Swedish localization (`_locales`), import/export of the watch list,
larger lists (split sync keys / local fallback), incremental re-scans for very large pages,
highlight style option (underline/outline), Edge testing, Edge Add-ons listing, e2e in CI.

## Working agreements

- Plan before building: agree on goals, scope and tech choices first, then implement in small,
  tested steps.
- Never commit secrets. `.env` files are gitignored; commit only `.env.example` with placeholders.
- Treat page content as untrusted: never use `innerHTML`/`eval` with it.
- Add or update tests with every behaviour change, and keep CI green.
- Record user-visible changes under "Unreleased" in `CHANGELOG.md`.
- Remote: public repo `jozeta/ext-select-text` (main, protected: no force pushes or deletion). Don't push unless asked.

## App standards

This repo follows the app standards in `~/Desktop/code/tools/standards/STANDARDS.md` (rule IDs,
severities; decisions and waivers in `.claude-standards`). `claude-check --repo .` checks it.

```sh
npm ci && npm run lint   # ESLint (dev-only), incl. the no-unsanitized rule; CI runs it too
node --test              # the tests CI runs
```

Unsafe DOM sinks (`innerHTML` and friends with unescaped data) are lint errors and fail CI, like
eval, undefined names and parse errors.
