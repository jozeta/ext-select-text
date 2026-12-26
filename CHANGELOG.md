# Changelog

All notable changes to ext-select-text are listed here, newest first.

## [Unreleased]

## [0.2.4] - 2026-12-26

- Fixed: going Back or Forward to a page restored from the back/forward cache left the badge empty; every frame now reports its counts again on `pageshow`
- Fixed: matches in an iframe the page removed stayed in the badge; a frame now clears its counts on `pagehide`
- Published in the Chrome Web Store; the README links to it

## [0.2.3] - 2026-12-23

- Fixed: the toolbar badge no longer forgets the counts of other frames when Chrome restarts the idle background worker (counts are kept in `storage.session`)
- Fixed: on a new page, the badge reset now happens at `document_start` in the top frame (`page-start.js`), so it can no longer wipe counts an iframe already reported
- Faster settings changes: the page is indexed once instead of twice
- README: the sync quota fits about 60 short watch-list entries, not 100
- e2e tests: Chrome for Testing 160 runs again (`--disable-field-trial-config`; its field-trial config crashed every page), and the "can't load" message no longer blames local pages
- `.gitignore`: the full baseline (Windows files, Claude worktrees and tools, logs)
- Store screenshots: `node scripts/store-screenshots.mjs` makes five 1280×800 images in `docs/store/` from the real extension and a demo article
- `npm run package` builds the store upload `dist/ext-select-text-<version>.zip` (only the files the extension loads, reproducible bytes)

## [0.2.2] - 2026-11-17

- Security hardening: Trusted Types (`require-trusted-types-for 'script'`) for the extension pages; the service worker's `importScripts('settings.js')` goes through one named policy (`ext-select-text-sw`, allowed with `trusted-types`); the code has no HTML sinks
- CI: Semgrep, gitleaks, npm audit and dependency review workflow (`security.yml`, `.gitleaks.toml`)
- `.claude-standards`: a reason for every permission, and the 2026-11 baseline
- SECURITY.md: a threat model
- e2e tests: print the browser in use, and stop with a clear message when the browser does not load the test page (Chrome for Testing 158.0.8127.18 on macOS never loads `http://127.0.0.1` pages, which showed up as 25 confusing failures); the runner now skips builds that can't load a local page and takes the newest one that can (`CHROME_PATH` still pins one)

## [0.2.1] - 2026-11-12

- The settings popup shows its version (read from `manifest.json`)
- README: current version, "What's new" and the screenshots as a captioned grid

- ESLint (flat config, with the no-unsanitized rule) as a dev-only tool; CI runs `npm run lint`
- Edit watch-list entries in place: click the text, Enter saves, Esc cancels. Empty text and
  duplicates are refused; color and switches are kept.
- Info icon next to the watch-list heading: a help panel that explains the switches and shows
  pattern examples for words and sentences.

## [0.2.0]

- Match count on the toolbar badge, and **Alt+Shift+↓ / ↑** to jump between matches.
- Main on/off switch, and per-site exclusions ("Highlight on this site") with a list of excluded
  sites.
- Text inside web components (open and closed shadow DOM) and iframes, including cross-origin
  ones, is now searched.
- Add to the watch list by right-clicking a selection, or with "Add selected text" in the popup.
- Watch-list entries can be turned off without deleting them.
- Pattern entries: a watch-list entry can be a regular expression; invalid ones are flagged.
- The popup updates live when settings change elsewhere (context menu, another settings window).
- New permission: `contextMenus`. Minimum browser version is now 110.

## [0.1.0]

- New Nordic "Fjord" design for the settings popup: switches, round color swatches, custom line
  icons, an empty-state illustration and clearer status messages, in light and dark mode.
- Extension icon (a highlighted word reflected in water) for the toolbar and extensions page.
- New watch-list entries get a soft Nordic color that no other entry uses yet.
- Watch list entries are also highlighted in content that loads or changes after the page has
  loaded (single-page apps, infinite scroll). Background tabs are re-scanned when shown.
- Watch list: add words or sentences in the popup and they are highlighted automatically on every
  website. Each entry has its own case-sensitive and whole-words switches; use one color for all
  entries (default orange) or a custom color per entry.
- Settings popup (toolbar icon, also the options page): highlight color, minimum characters,
  case-sensitive and whole words only. Changes apply to open tabs immediately.
- Selecting text highlights every matching occurrence on the page, including whole sentences and
  paragraphs that span several elements. Matching ignores case and treats any whitespace or line
  break as equal. Defaults for now: bright yellow, minimum 3 characters.
- Project created (2026-11-02).
