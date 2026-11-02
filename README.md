# ext-select-text

A Chrome and Edge extension (Manifest V3) that shows where text repeats on a page. Select a word,
a sentence or a whole paragraph, and every other occurrence is highlighted at once. Keep a watch
list of words and sentences that are highlighted automatically on every website.

**Status:** v0.1.0 in development, not yet published. Started 2026-11-02.

![A page with the selected phrase highlighted in yellow and watch-list entries in their own colors](docs/screenshots/page.png)

## Features

- **Selection highlighting.** Select text and all matching text on the page is highlighted. It
  works for whole sentences and paragraphs, even when they span bold, links or line breaks.
  Matching ignores case by default and treats any spaces, tabs or line breaks as equal.
  Highlights clear when the selection is cleared or shorter than the minimum.
- **Watch list.** Add words or sentences that are highlighted automatically on every website,
  including content that loads later (single-page apps, infinite scroll). Each entry has its own
  case-sensitive (**Aa**) and whole-words (**W**) switch. Use one color for all entries or a
  custom color per entry.
- **Settings popup** from the toolbar icon (also the extension's options page). Changes apply to
  open tabs immediately.

  | Selection setting  | Default                   |
  | ------------------ | ------------------------- |
  | Highlight color    | bright yellow (`#FFFF00`) |
  | Minimum characters | 3                         |
  | Case-sensitive     | off                       |
  | Whole words only   | off                       |

  | Watch list setting | Default                           |
  | ------------------ | --------------------------------- |
  | Color mode         | one color for all entries         |
  | Shared color       | orange (`#FFA500`)                |
  | Per entry          | case-sensitive off, whole words off |

<p>
  <img src="docs/screenshots/popup-light.png" alt="Settings popup, light mode" width="300">
  <img src="docs/screenshots/popup-dark.png" alt="Settings popup, dark mode" width="300">
</p>

"Whole words" means letters (any language, including å, ä, ö), digits and `_` form words, while
punctuation such as `-` and `'` does not. So whole-word "log" matches in `log-in` but not in `login`
or `log_file`.

## Privacy and permissions

- The only permission is `storage`, plus a content script on all pages (needed to read and
  highlight page text).
- No network requests, analytics or remote code. Page text never leaves your browser.
- Settings and the watch list are saved with `chrome.storage.sync`, so they follow your browser
  profile if sync is on.
- Highlights use the CSS Custom Highlight API. The extension never changes the page's own content,
  so it can't break the sites you visit.

## Limitations

- Text inside input boxes and textareas, cross-origin iframes, PDFs and `chrome://` / `edge://`
  pages is not highlighted.
- At most 1000 highlights per selection or watch entry per page.
- `chrome.storage.sync` limits the watch list to roughly 8 KB in total (about 100 short entries).
  The popup tells you if a save fails.
- If a site replaces its whole `<body>` element, new content is picked up again after a reload.

## Install (development)

```sh
chrome://extensions (or edge://extensions) → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
```

`tests/fixtures/page.html` is a test page covering sentences split across elements, hidden text and
whole-word cases. Serve the folder (for example `python3 -m http.server`) and open it.

## Tests

```sh
node --test
```

Unit tests cover the matcher, settings validation and the re-scan scheduler. No dependencies are
needed. CI also syntax-checks every `.js` file and validates every JSON file.

## License

MIT. See [LICENSE](LICENSE).
