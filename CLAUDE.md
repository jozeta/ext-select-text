# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

This is a web extention that let the user select text on a webpage and all texts that is equlal to the selection will be highlighted

Project type: Chrome extension (Manifest V3). Created 2026-11-02; nothing is built yet. **Keep this file up to date** as the
project takes shape: replace the starter sections below with the real commands, architecture and
rules once they exist.

## Commands

```sh
chrome://extensions → Developer mode → Load unpacked → this folder
# After edits: click Reload on the extension card, then refresh the page you test on.
```

Tests: No tests yet. CI syntax-checks every .js file with `node --check`.

## Layout

- `manifest.json`: Manifest V3 (request the fewest permissions possible)
- `background.js` (service worker), `content.js`, `popup.html` / `options.html` as needed

## Working agreements

- Plan before building: agree on goals, scope and tech choices first, then implement in small,
  tested steps.
- Never commit secrets. `.env` files are gitignored; commit only `.env.example` with placeholders.
- Add or update tests with every behaviour change, and keep CI (`.github/workflows/ci.yml`) green.
- Record user-visible changes under "Unreleased" in `CHANGELOG.md`.
- There is no GitHub remote yet. Don't push or create repos unless asked.
