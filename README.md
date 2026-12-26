# ext-select-text

A Chrome and Edge extension (Manifest V3) that shows where text repeats on a page. Select a word,
a sentence or a whole paragraph, and every other occurrence is highlighted at once. Keep a watch
list of words and sentences that are highlighted automatically on every website.

**Status:** published in the [Chrome Web Store](https://chromewebstore.google.com/detail/select-text-highlighter/dfahlknhojmnaphbehdkbakgbffijcgp). Started 2026-11-02.

**Version 0.2.4** (from `manifest.json`; also shown in the settings popup)

## What's new in 0.2.4

- The badge count comes back when you go Back or Forward to a page, and matches in an iframe the page removes are no longer counted.

## What's new in 0.2.3

- The badge keeps the counts from iframes when Chrome restarts the extension's background worker, and a new page no longer wipes counts an iframe already reported.
- Settings changes apply faster (the page is read once instead of twice).
- `npm run package` builds the zip for the Chrome Web Store and Edge Add-ons; store screenshots are in `docs/store/`.

## What's new in 0.2.2

- Security hardening: Trusted Types on the extension pages, a security CI workflow (Semgrep, gitleaks, npm audit) and a threat model in [SECURITY.md](SECURITY.md).
- e2e tests stop with a clear message when the browser can't load the test page.

## What's new in 0.2.1

- The settings popup shows its version number.
- Watch-list entries can be edited in place, and an info icon explains the switches with pattern examples.
- ESLint (dev-only) runs in CI.

0.2.0 added the match count on the badge, per-site exclusions, shadow DOM and iframe search, the context-menu add and pattern entries. Older changes are in [CHANGELOG.md](CHANGELOG.md).

<img src="icons/icon-128.png" alt="" width="64" height="64">

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/page.png" alt="A page with the selected phrase highlighted in yellow and watch-list entries in their own colors" width="600"><br>A page with the selected phrase highlighted in yellow and watch-list entries in their own colors</td>
  </tr>
</table>

## Features

- **Selection highlighting.** Select text and all matching text on the page is highlighted. It
  works for whole sentences and paragraphs, even when they span bold, links or line breaks.
  Matching ignores case by default and treats any spaces, tabs or line breaks as equal.
  Highlights clear when the selection is cleared or shorter than the minimum.
- **Match count and jumping.** The toolbar badge shows how many matches the page has: your
  selection's matches in fjord blue, or the watch list's in grey when nothing is selected. Press
  **Alt+Shift+↓** / **Alt+Shift+↑** to jump to the next / previous match (change the keys at
  `chrome://extensions/shortcuts`).
- **Watch list.** Add words or sentences that are highlighted automatically on every website,
  including content that loads later (single-page apps, infinite scroll). Add them in the popup,
  with **Add selected text** in the popup, or by right-clicking a selection and choosing
  **Add to watch list**. Each entry has its own switches:
  - on/off, to pause an entry without deleting it
  - **.\*** pattern: treat the entry as a regular expression, e.g. `CVE-\d{4}-\d+`
    (invalid patterns are flagged in red and skipped)
  - **Aa** match case, and **|–|** whole words only

  Click an entry's text to edit it in place (Enter saves, Esc cancels; its color and switches
  are kept). The **ⓘ** next to the heading explains the switches and shows pattern examples.
  Use one color for all entries or a custom color per entry.
- **Pause and per-site exclusions.** A main switch turns all highlighting off. "Highlight on
  *this site*" excludes the current site (and its subdomains and iframes); excluded sites are
  listed in the popup and can be turned back on.
- **Works inside web components and iframes.** Text in shadow DOM (open and closed) and in
  iframes, including cross-origin ones, is searched too.
- **Settings popup** from the toolbar icon (also the extension's options page). Changes apply to
  open tabs immediately.

  | Selection setting  | Default                   |
  | ------------------ | ------------------------- |
  | Highlight color    | bright yellow (`#FFFF00`) |
  | Minimum characters | 3                         |
  | Match case         | off                       |
  | Whole words only   | off                       |

  | Watch list setting | Default                                         |
  | ------------------ | ----------------------------------------------- |
  | Color mode         | one color for all entries                       |
  | Shared color       | orange (`#FFA500`)                              |
  | Per entry          | on; pattern, match case and whole words off     |

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/popup-light.png" alt="Settings popup, light mode" width="260"><br>Settings popup, light mode</td>
    <td align="center"><img src="docs/screenshots/popup-dark.png" alt="Settings popup, dark mode" width="260"><br>Settings popup, dark mode</td>
    <td align="center"><img src="docs/screenshots/popup-help.png" alt="Watch-list help panel with pattern examples" width="260"><br>Watch-list help panel with pattern examples</td>
  </tr>
</table>

"Whole words" means letters (any language, including å, ä, ö), digits and `_` form words, while
punctuation such as `-` and `'` does not. So whole-word "log" matches in `log-in` but not in `login`
or `log_file`.

## Privacy and permissions

- Permissions: `storage` (settings) and `contextMenus` (the right-click "Add to watch list"),
  plus a content script on all pages and frames (needed to read and highlight page text).
- No network requests, analytics or remote code. Page text never leaves your browser.
- Settings and the watch list are saved with `chrome.storage.sync`, so they follow your browser
  profile if sync is on.
- Highlights use the CSS Custom Highlight API. The extension never changes the page's own content,
  so it can't break the sites you visit.

## Limitations

- Text inside input boxes and textareas, PDFs, `chrome://` / `edge://` pages and the extension
  stores is not highlighted.
- Each frame handles its own selection: selecting text inside an iframe highlights matches in that
  frame only. Jumping between matches works in the top page.
- A match that would cross a shadow-DOM boundary is not highlighted (browsers can't draw one).
- Pattern entries run as written; a pathological regular expression can slow a page down.
- At most 1000 highlights per selection or watch entry per page.
- `chrome.storage.sync` limits the watch list to roughly 8 KB in total (about 60 short entries).
  The popup tells you if a save fails.
- If a site replaces its whole `<body>` element, new content is picked up again after a reload.

## Install

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/select-text-highlighter/dfahlknhojmnaphbehdkbakgbffijcgp). Edge can install it from the same page once "Allow extensions from other stores" is turned on; Edge itself hasn't been tested yet.

## Install (development)

```sh
chrome://extensions (or edge://extensions) → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
```

`tests/fixtures/page.html` is a test page covering sentences split across elements, hidden text and
whole-word cases. Serve the folder (for example `python3 -m http.server`) and open it.

## Package for the stores

```sh
npm run package   # -> dist/ext-select-text-<version>.zip (no dependencies needed)
```

The zip holds only what the extension loads (14 files: the manifest, its scripts, the popup and
the PNG icons), read from `manifest.json` and `popup.html`, with fixed timestamps so the same
sources always give the same zip. Upload it in the Chrome Web Store Developer Dashboard or Edge
Add-ons. Browsers on Mac and Windows don't install a packed `.crx` from outside their stores, so
for personal use keep **Load unpacked** (an unzipped copy of this zip works too).

## Tests

```sh
node --test                              # unit tests: matcher, settings, re-scan scheduler
node tests/e2e/run.mjs                   # end-to-end: real extension in headless Chrome for Testing
node tests/e2e/run.mjs --screenshots     # same, and refresh docs/screenshots/
```

No npm dependencies. The end-to-end tests need Chrome for Testing (branded Chrome no longer loads
unpacked extensions from the command line). Install it with
`npx @puppeteer/browsers install chrome@stable` or `npx playwright install chromium`, or point
`CHROME_PATH` at it. Without `CHROME_PATH` the runner takes the newest installed build that can
load a page from a local server and names any it skipped: Chrome for Testing 158.0.8127.18
(Playwright `chromium-1254`) never loads `http://127.0.0.1` pages on macOS, so 156.0.8078.4 is used. CI runs the unit tests, syntax-checks every `.js` file and validates JSON; the
end-to-end tests run locally.

## Design

A calm Nordic palette called Fjord: snow `#F6F7F5`, slate `#26303B`, mist, frost and fjord blue
`#3D6B8C`, with polar night `#161B22` in dark mode. The icon shows a highlighted word above a
horizon with its reflection in the water below, which is what the extension does: one piece of
text, echoed. Icons are drawn on a 16 px grid with a 1.5 px stroke. Sources are in `icons/*.svg`;
regenerate the PNGs with `node scripts/render-icons.mjs`.

## License

MIT. See [LICENSE](LICENSE).
