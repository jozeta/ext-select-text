// Settings popup (also used as the options page).
// Every change is validated and saved straight to chrome.storage.sync;
// content scripts pick it up through storage.onChanged.
(function () {
  'use strict';

  const { DEFAULTS, normalizeSettings } = globalThis.SelectTextSettings;
  const $ = (id) => document.getElementById(id);
  const fields = {
    color: $('color'),
    minLength: $('minLength'),
    caseSensitive: $('caseSensitive'),
    wholeWord: $('wholeWord'),
  };
  const status = $('status');

  function render(s) {
    fields.color.value = s.color.toLowerCase();
    fields.minLength.value = String(s.minLength);
    fields.caseSensitive.checked = s.caseSensitive;
    fields.wholeWord.checked = s.wholeWord;
  }

  let statusTimer = null;
  function flash(message) {
    status.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status.textContent = ''; }, 1500);
  }

  // Writes only the keys in `partial` (validated). Writing everything from a
  // read-modify-write would let two quick changes overwrite each other.
  async function save(partial) {
    const next = normalizeSettings({ ...DEFAULTS, ...partial });
    const toWrite = {};
    for (const key of Object.keys(partial)) toWrite[key] = next[key];
    try {
      await chrome.storage.sync.set(toWrite);
      flash('Saved');
    } catch (err) {
      flash('Could not save');
      console.error(err);
    }
    return next;
  }

  // Color: 'change' fires once the picker closes, which keeps us well under
  // the storage.sync write quota (dragging fires hundreds of 'input' events).
  fields.color.addEventListener('change', () => save({ color: fields.color.value }));

  // Number: save on change (blur / Enter / arrows), then show the clamped value.
  fields.minLength.addEventListener('change', async () => {
    const next = await save({ minLength: Number(fields.minLength.value) });
    fields.minLength.value = String(next.minLength);
  });

  fields.caseSensitive.addEventListener('change', () =>
    save({ caseSensitive: fields.caseSensitive.checked }));
  fields.wholeWord.addEventListener('change', () =>
    save({ wholeWord: fields.wholeWord.checked }));

  $('reset').addEventListener('click', async () => {
    const d = normalizeSettings(DEFAULTS);
    await save({
      color: d.color,
      minLength: d.minLength,
      caseSensitive: d.caseSensitive,
      wholeWord: d.wholeWord,
    });
    render(d);
  });

  // ---------- Watch list ----------
  // The popup holds the list in memory and writes the whole list on each
  // change; a single popup issues writes in order, so the last one wins.

  const { newEntryId, ENTRY_PALETTE, MAX_ENTRIES } = globalThis.SelectTextSettings;
  const listEl = $('watchList');
  const emptyEl = $('emptyList');
  const newText = $('newText');
  const watchColor = $('watchColor');
  const modeRadios = document.querySelectorAll('input[name="watchColorMode"]');
  let watchList = [];
  let watchColorMode = 'single';

  async function saveWatch(partial) {
    try {
      await chrome.storage.sync.set(partial);
      flash('Saved');
      return true;
    } catch (err) {
      // Most likely the storage.sync quota (about 8 KB for the whole list).
      flash('Could not save: list too large?');
      console.error(err);
      return false;
    }
  }

  function toggleButton(label, title, pressed, onToggle) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toggle';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', () => {
      const next = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(next));
      onToggle(next);
    });
    return b;
  }

  function updateEntry(id, changes) {
    watchList = watchList.map((e) => (e.id === id ? { ...e, ...changes } : e));
    saveWatch({ watchList });
  }

  function renderWatch() {
    listEl.classList.toggle('single', watchColorMode === 'single');
    watchColor.hidden = watchColorMode !== 'single';
    for (const r of modeRadios) r.checked = r.value === watchColorMode;
    emptyEl.hidden = watchList.length > 0;

    listEl.replaceChildren(...watchList.map((entry) => {
      const li = document.createElement('li');

      const color = document.createElement('input');
      color.type = 'color';
      color.value = entry.color.toLowerCase();
      color.setAttribute('aria-label', `Color for ${entry.text}`);
      color.addEventListener('change', () => updateEntry(entry.id, { color: color.value }));

      const text = document.createElement('span');
      text.className = 'text';
      text.textContent = entry.text; // textContent: entries are user text
      text.title = entry.text;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove "${entry.text}"`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        watchList = watchList.filter((e) => e.id !== entry.id);
        renderWatch();
        saveWatch({ watchList });
      });

      li.append(
        color,
        text,
        toggleButton('Aa', 'Case-sensitive', entry.caseSensitive,
          (v) => updateEntry(entry.id, { caseSensitive: v })),
        toggleButton('W', 'Whole words only', entry.wholeWord,
          (v) => updateEntry(entry.id, { wholeWord: v })),
        remove,
      );
      return li;
    }));
  }

  $('addForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = newText.value.trim();
    if (!text) return;
    if (watchList.some((e) => e.text.toLowerCase() === text.toLowerCase())) {
      flash('Already in the list');
      return;
    }
    if (watchList.length >= MAX_ENTRIES) {
      flash(`At most ${MAX_ENTRIES} entries`);
      return;
    }
    const entry = normalizeSettings({
      watchList: [{
        id: newEntryId(),
        text,
        caseSensitive: false,
        wholeWord: false,
        color: ENTRY_PALETTE[watchList.length % ENTRY_PALETTE.length],
      }],
    }).watchList[0];
    const previous = watchList;
    watchList = [...watchList, entry];
    if (await saveWatch({ watchList })) {
      newText.value = '';
    } else {
      watchList = previous; // keep the typed text so nothing is lost
    }
    renderWatch();
  });

  for (const r of modeRadios) {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      watchColorMode = r.value === 'perEntry' ? 'perEntry' : 'single';
      renderWatch();
      saveWatch({ watchColorMode });
    });
  }

  watchColor.addEventListener('change', () => save({ watchColor: watchColor.value }));

  chrome.storage.sync.get(DEFAULTS).then((raw) => {
    const s = normalizeSettings(raw);
    render(s);
    watchList = s.watchList;
    watchColorMode = s.watchColorMode;
    watchColor.value = s.watchColor.toLowerCase();
    renderWatch();
  });
})();
