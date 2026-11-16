// Settings popup (also used as the options page).
// Every change is validated and saved straight to chrome.storage.sync;
// content scripts pick it up through storage.onChanged. The popup also
// listens to storage changes, so it stays current when the context menu or
// another settings window changes something.
(function () {
  'use strict';

  const S = globalThis.SelectTextSettings;
  const M = globalThis.SelectTextMatcher;
  const { DEFAULTS, normalizeSettings } = S;
  const $ = (id) => document.getElementById(id);

  // The version comes from manifest.json, the one place it is set.
  $('version').textContent = `v${chrome.runtime.getManifest().version}`;
  const fields = {
    color: $('color'),
    minLength: $('minLength'),
    caseSensitive: $('caseSensitive'),
    wholeWord: $('wholeWord'),
  };
  const status = $('status');
  let settings = normalizeSettings(DEFAULTS);

  let statusTimer = null;
  function flash(message, ms = 1500) {
    status.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status.textContent = ''; }, ms);
  }

  // Writes only the keys in `partial` (validated). Writing everything from a
  // read-modify-write would let two quick changes overwrite each other.
  async function save(partial, failMessage = 'Not saved. Try again.') {
    const next = normalizeSettings({ ...settings, ...partial });
    const toWrite = {};
    for (const key of Object.keys(partial)) toWrite[key] = next[key];
    try {
      await chrome.storage.sync.set(toWrite);
      settings = { ...settings, ...toWrite };
      flash('Saved');
      return next;
    } catch (err) {
      flash(failMessage, 5000);
      console.error(err);
      return null;
    }
  }
  const saveWatch = (watchList) =>
    save({ watchList }, 'Not saved: the list is over the sync limit. Remove an entry.');

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  // ---------- On / off and this site ----------

  const main = document.querySelector('main');
  const enabled = $('enabled');
  const siteSection = $('siteSection');
  const siteEnabled = $('siteEnabled');
  const siteLabel = $('siteLabel');
  let page = { tabId: null, host: null, selection: '' };

  function renderPower() {
    enabled.checked = settings.enabled;
    main.classList.toggle('paused', !settings.enabled);
    $('tagline').textContent = settings.enabled
      ? 'Shows every match on the page.'
      : 'Paused. Nothing is highlighted.';
  }

  function renderSite() {
    if (!page.host) {
      siteSection.classList.add('unavailable');
      siteLabel.textContent = 'Not available on this page';
      siteEnabled.disabled = true;
      siteEnabled.checked = false;
    } else {
      siteSection.classList.remove('unavailable');
      siteLabel.textContent = `Highlight on ${page.host}`;
      siteEnabled.disabled = false;
      siteEnabled.checked = !S.isSiteExcluded(page.host, settings.excludedSites);
    }

    const list = settings.excludedSites;
    const details = $('excludedDetails');
    details.hidden = list.length === 0;
    $('excludedSummary').textContent = `Excluded sites (${list.length})`;
    $('excludedList').replaceChildren(...list.map((site) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = site;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button';
      remove.dataset.action = 'unexclude';
      remove.title = `Highlight on ${site} again`;
      remove.setAttribute('aria-label', remove.title);
      remove.append(icon('close'));
      remove.addEventListener('click', async () => {
        await save({ excludedSites: settings.excludedSites.filter((s) => s !== site) });
        renderSite();
      });
      li.append(name, remove);
      return li;
    }));
  }

  enabled.addEventListener('change', async () => {
    await save({ enabled: enabled.checked });
    renderPower();
  });

  siteEnabled.addEventListener('change', async () => {
    if (!page.host) return;
    const host = page.host;
    const covering = (s) => host === s || host.endsWith(`.${s}`);
    const excludedSites = siteEnabled.checked
      ? settings.excludedSites.filter((s) => !covering(s)) // also lifts a parent-domain exclusion
      : [...settings.excludedSites, host];
    await save({ excludedSites });
    renderSite();
  });

  // ---------- Selection settings ----------

  function renderSelection() {
    fields.color.value = settings.color.toLowerCase();
    fields.minLength.value = String(settings.minLength);
    fields.caseSensitive.checked = settings.caseSensitive;
    fields.wholeWord.checked = settings.wholeWord;
  }

  // Color: 'change' fires once the picker closes, which keeps us well under
  // the storage.sync write quota (dragging fires hundreds of 'input' events).
  fields.color.addEventListener('change', () => save({ color: fields.color.value }));

  // Number: save on change (blur / Enter / arrows), then show the clamped value.
  fields.minLength.addEventListener('change', async () => {
    const next = await save({ minLength: Number(fields.minLength.value) });
    if (next) fields.minLength.value = String(next.minLength);
  });

  fields.caseSensitive.addEventListener('change', () =>
    save({ caseSensitive: fields.caseSensitive.checked }));
  fields.wholeWord.addEventListener('change', () =>
    save({ wholeWord: fields.wholeWord.checked }));

  $('reset').addEventListener('click', async () => {
    await save({
      color: DEFAULTS.color,
      minLength: DEFAULTS.minLength,
      caseSensitive: DEFAULTS.caseSensitive,
      wholeWord: DEFAULTS.wholeWord,
    });
    renderSelection();
  });

  // ---------- Watch list ----------
  // The popup writes the whole list on each change; a single popup issues
  // writes in order, so the last one wins.

  const listEl = $('watchList');
  const emptyEl = $('emptyList');
  const newText = $('newText');
  const watchColor = $('watchColor');
  const modeRadios = document.querySelectorAll('input[name="watchColorMode"]');

  function toggleButton(key, iconName, title, pressed, onToggle) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-button';
    b.dataset.toggle = key;
    b.append(icon(iconName));
    b.title = title;
    b.setAttribute('aria-label', title);
    b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', () => onToggle(b.getAttribute('aria-pressed') !== 'true'));
    return b;
  }

  async function updateEntry(id, changes) {
    const watchList = settings.watchList.map((e) => (e.id === id ? { ...e, ...changes } : e));
    await saveWatch(watchList);
    renderWatch();
    const entry = watchList.find((e) => e.id === id);
    const error = entry && entry.regex ? M.regexError(entry.text) : null;
    if (error) flash(`Pattern not valid: ${error}`, 5000);
  }

  // ---------- Editing an entry in place ----------
  // While an entry is being edited, re-renders (e.g. from storage changes)
  // wait, so the text field is not thrown away mid-edit.

  let editing = null; // id of the entry being edited
  let renderPending = false;

  const EDIT_ERRORS = {
    empty: 'An entry can\'t be empty. Press Esc to keep the old text.',
    duplicate: 'That text is already on the list',
    missing: 'This entry was removed elsewhere',
  };

  function startEdit(entry, textButton) {
    if (editing) return;
    editing = entry.id;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'text edit';
    input.value = entry.text;
    input.maxLength = S.MAX_ENTRY_LENGTH;
    input.setAttribute('aria-label', `Edit "${entry.text}"`);
    textButton.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const finish = () => {
      done = true;
      editing = null;
      renderWatch();
      if (renderPending) {
        renderPending = false;
        renderAll();
      }
    };

    const commit = async () => {
      if (done) return;
      const value = input.value.trim();
      if (value === entry.text) {
        finish();
        return;
      }
      const result = S.updateWatchEntryText(settings, entry.id, value);
      if (result.error) {
        flash(EDIT_ERRORS[result.error], 4000);
        if (result.error === 'missing') finish();
        else input.focus(); // keep editing; nothing typed is lost
        return;
      }
      done = true;
      const ok = await saveWatch(result.watchList);
      done = false;
      if (!ok) {
        input.focus();
        return;
      }
      finish();
      const regexProblem = result.entry.regex ? M.regexError(result.entry.text) : null;
      if (regexProblem) flash(`Pattern not valid: ${regexProblem}`, 5000);
    };

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      } else if (event.key === 'Escape') {
        event.preventDefault(); // keep the popup open
        finish();
      }
    });
    input.addEventListener('blur', () => {
      // Clicking elsewhere saves; an invalid value is dropped instead of trapping focus.
      if (done) return;
      const result = S.updateWatchEntryText(settings, entry.id, input.value);
      if (result.error && input.value.trim() !== entry.text) {
        flash(`${EDIT_ERRORS[result.error]} Not changed.`, 4000);
        finish();
        return;
      }
      commit();
    });
  }

  function renderWatch() {
    const single = settings.watchColorMode === 'single';
    watchColor.value = settings.watchColor.toLowerCase();
    watchColor.hidden = !single;
    for (const r of modeRadios) r.checked = r.value === settings.watchColorMode;
    emptyEl.hidden = settings.watchList.length > 0;

    listEl.replaceChildren(...settings.watchList.map((entry) => {
      const li = document.createElement('li');
      const error = entry.regex ? M.regexError(entry.text) : null;
      li.classList.toggle('off', !entry.enabled);
      li.classList.toggle('regex', entry.regex);
      li.classList.toggle('invalid', !!error);

      const on = document.createElement('input');
      on.type = 'checkbox';
      on.className = 'switch small';
      on.setAttribute('role', 'switch');
      on.dataset.toggle = 'enabled';
      on.checked = entry.enabled;
      on.setAttribute('aria-label', `Highlight "${entry.text}"`);
      on.title = entry.enabled ? 'On' : 'Off';
      on.addEventListener('change', () => updateEntry(entry.id, { enabled: on.checked }));

      // In "one color" mode the swatch shows the shared color, read-only.
      const color = document.createElement('input');
      color.type = 'color';
      color.className = 'swatch';
      color.value = (single ? settings.watchColor : entry.color).toLowerCase();
      color.disabled = single;
      color.setAttribute('aria-label', `Color for ${entry.text}`);
      color.addEventListener('change', () => updateEntry(entry.id, { color: color.value }));

      // The text is a button: click it to edit the entry in place.
      const text = document.createElement('button');
      text.type = 'button';
      text.className = 'text';
      text.dataset.action = 'edit';
      text.textContent = entry.text; // textContent: entries are user text
      text.title = error ? `Pattern not valid: ${error}. Click to edit.` : 'Click to edit';
      text.setAttribute('aria-label', `Edit "${entry.text}"`);
      if (error) text.setAttribute('aria-invalid', 'true');
      text.addEventListener('click', () => startEdit(entry, text));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button remove';
      remove.dataset.action = 'remove';
      remove.append(icon('close'));
      remove.title = `Remove "${entry.text}"`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', async () => {
        await saveWatch(settings.watchList.filter((e) => e.id !== entry.id));
        renderWatch();
      });

      li.append(
        on,
        color,
        text,
        toggleButton('regex', 'regex', 'Pattern (regular expression)', entry.regex,
          (v) => updateEntry(entry.id, { regex: v })),
        toggleButton('caseSensitive', 'case', 'Match case', entry.caseSensitive,
          (v) => updateEntry(entry.id, { caseSensitive: v })),
        toggleButton('wholeWord', 'word', 'Whole words only', entry.wholeWord,
          (v) => updateEntry(entry.id, { wholeWord: v })),
        remove,
      );
      return li;
    }));
  }

  const ADD_ERRORS = {
    empty: 'Type a word or sentence first',
    duplicate: 'Already on the list',
    full: `The list is full (${S.MAX_ENTRIES} entries)`,
  };

  async function addText(text) {
    const result = S.addWatchEntry(settings, text);
    if (result.error) {
      flash(ADD_ERRORS[result.error]);
      return false;
    }
    const ok = await saveWatch(result.watchList);
    renderWatch();
    return !!ok;
  }

  $('addForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (await addText(newText.value)) newText.value = ''; // on failure, keep what was typed
  });

  const addSelection = $('addSelection');
  function renderAddSelection() {
    addSelection.hidden = !page.selection;
    $('selectionPreview').textContent = page.selection;
    addSelection.title = page.selection ? `Add "${page.selection}" to the watch list` : '';
  }
  addSelection.addEventListener('click', async () => {
    if (await addText(page.selection)) {
      page.selection = '';
      renderAddSelection();
    }
  });

  for (const r of modeRadios) {
    r.addEventListener('change', async () => {
      if (!r.checked) return;
      await save({ watchColorMode: r.value === 'perEntry' ? 'perEntry' : 'single' });
      renderWatch();
    });
  }

  watchColor.addEventListener('change', async () => {
    await save({ watchColor: watchColor.value });
    renderWatch(); // row swatches mirror the shared color
  });

  // ---------- Info popover ----------
  // Opens on hover, click and keyboard focus; Esc or moving away closes it.
  // The panel is fixed-positioned: just below the icon when there is room,
  // otherwise moved up so it stays inside the visible popup (Chrome caps
  // popups at 600px), scrolling if it is taller than the popup itself.

  const info = $('watchInfo');
  const infoButton = $('watchInfoButton');
  const infoPanel = $('watchHelp');
  const MARGIN = 8;

  function placeInfo() {
    const vh = window.innerHeight;
    infoPanel.style.maxHeight = `${vh - 2 * MARGIN}px`;
    const height = infoPanel.offsetHeight;
    const anchor = infoButton.getBoundingClientRect().bottom + 6;
    infoPanel.style.top = `${Math.max(MARGIN, Math.min(anchor, vh - height - MARGIN))}px`;
  }

  let closeTimer = null;
  function setInfoOpen(open) {
    clearTimeout(closeTimer);
    info.classList.toggle('open', open);
    infoButton.setAttribute('aria-expanded', String(open));
    if (open) placeInfo();
  }

  info.addEventListener('mouseenter', () => setInfoOpen(true));
  info.addEventListener('mouseleave', () => {
    if (info.contains(document.activeElement)) return; // opened by keyboard: stay
    closeTimer = setTimeout(() => setInfoOpen(false), 150);
  });

  // A click also focuses the button (which opens the panel), so the click
  // toggles based on the state before the pointer went down.
  let openBeforePointer = false;
  infoButton.addEventListener('pointerdown', () => { openBeforePointer = info.classList.contains('open'); });
  infoButton.addEventListener('click', (event) => {
    const wasOpen = event.detail === 0 ? info.classList.contains('open') : openBeforePointer; // detail 0: keyboard
    setInfoOpen(!wasOpen);
  });
  info.addEventListener('focusin', () => setInfoOpen(true));
  info.addEventListener('focusout', (event) => {
    if (!info.contains(event.relatedTarget) && !info.matches(':hover')) setInfoOpen(false);
  });
  info.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && info.classList.contains('open')) {
      event.preventDefault();
      setInfoOpen(false);
      infoButton.focus();
    }
  });
  window.addEventListener('resize', () => { if (info.classList.contains('open')) placeInfo(); });

  // ---------- Startup ----------

  function renderAll() {
    renderPower();
    renderSite();
    renderSelection();
    renderWatch();
    renderAddSelection();
  }

  async function loadSettings() {
    settings = normalizeSettings(await chrome.storage.sync.get(DEFAULTS));
  }

  // Ask the page (its content script) for its host and current selection.
  // `?tabId=` lets the end-to-end tests point the popup at a tab.
  async function loadPage() {
    try {
      const param = Number(new URLSearchParams(location.search).get('tabId'));
      let tabId = Number.isInteger(param) && param > 0 ? param : null;
      if (tabId === null) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = tab ? tab.id : null;
      }
      if (tabId === null) return;
      const info = await chrome.tabs.sendMessage(tabId, { type: 'pageInfo' }, { frameId: 0 });
      page = {
        tabId,
        host: S.normalizeHost(info && info.host),
        selection: info && typeof info.selection === 'string' ? info.selection : '',
      };
    } catch {
      // No content script here (chrome:// pages, the Web Store, PDFs): page stays empty.
    }
  }

  chrome.storage.onChanged.addListener(async (_changes, area) => {
    if (area !== 'sync') return;
    await loadSettings();
    if (editing) {
      renderPending = true;
      return;
    }
    renderAll();
  });

  Promise.all([loadSettings(), loadPage()]).then(renderAll);
})();
