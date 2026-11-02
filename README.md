# ext-select-text

A Chrome and Edge extension (Manifest V3) that shows where text repeats on a page. When you
select text, every other occurrence of it on the page is highlighted at once.

**Status:** early development. Started 2026-11-02. The v1 plan is below; nothing is built yet.

## Features (v1)

- Select text, and all matching text on the page is highlighted. Highlights clear when the
  selection is cleared or gets shorter than the minimum length.
- Settings popup from the toolbar icon (also available as the extension's options page):

  | Setting            | Default                  |
  | ------------------ | ------------------------ |
  | Highlight color    | bright yellow (`#FFFF00`) |
  | Minimum characters | 3                        |
  | Case-sensitive     | off                      |
  | Whole words only   | off                      |

- **Watch list:** add words or sentences that are highlighted automatically on every website.
  Each entry has its own case-sensitive and whole-words switches. Use one color for all entries
  (default orange `#FFA500`) or a custom color per entry.
- Settings are saved with `chrome.storage.sync` and apply to open tabs right away.
- Private by design: no network requests, no analytics, and only the `storage` permission plus a
  content script.

Not in v1: text inside input boxes and textareas, cross-origin iframes, PDFs and `chrome://`
pages, a match counter, keyboard shortcuts, an on/off switch.

Inspired by [Selection Highlighter](https://chromewebstore.google.com/detail/selection-highlighter/nepmkgohgoagfgcoegjaggacodcpdibj).

## Getting started

```sh
chrome://extensions (or edge://extensions) → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
```

## Tests

```sh
node --test
```

The tests cover the pure matching logic in `matcher.js`. CI also syntax-checks every `.js` file
and validates every JSON file.

## License

MIT. See [LICENSE](LICENSE).
