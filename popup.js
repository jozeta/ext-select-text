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
  function flash(message, ms = 1500) {
    status.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status.textContent = ''; }, ms);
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
      flash('Not saved. Try again.', 4000);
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

  const { newEntryId, nextEntryColor, MAX_ENTRIES } = globalThis.SelectTextSettings;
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
      flash('Not saved: the list is over the sync limit. Remove an entry.', 6000);
      console.error(err);
      return false;
    }
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  function toggleButton(key, iconName, title, pressed, onToggle) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-button';
    b.dataset.toggle = key;
    b.append(icon(iconName));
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
    const single = watchColorMode === 'single';
    watchColor.hidden = !single;
    for (const r of modeRadios) r.checked = r.value === watchColorMode;
    emptyEl.hidden = watchList.length > 0;

    listEl.replaceChildren(...watchList.map((entry) => {
      const li = document.createElement('li');

      // In "one color" mode the swatch shows the shared color, read-only.
      const color = document.createElement('input');
      color.type = 'color';
      color.className = 'swatch';
      color.value = (single ? watchColor.value : entry.color).toLowerCase();
      color.disabled = single;
      color.setAttribute('aria-label', `Color for ${entry.text}`);
      color.addEventListener('change', () => updateEntry(entry.id, { color: color.value }));

      const text = document.createElement('span');
      text.className = 'text';
      text.textContent = entry.text; // textContent: entries are user text
      text.title = entry.text;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button remove';
      remove.dataset.action = 'remove';
      remove.append(icon('close'));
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
        toggleButton('caseSensitive', 'case', 'Match case', entry.caseSensitive,
          (v) => updateEntry(entry.id, { caseSensitive: v })),
        toggleButton('wholeWord', 'word', 'Whole words only', entry.wholeWord,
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
      flash('Already on the list');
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
        color: nextEntryColor(watchList),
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

  watchColor.addEventListener('change', () => {
    save({ watchColor: watchColor.value });
    renderWatch(); // row swatches mirror the shared color
  });

  chrome.storage.sync.get(DEFAULTS).then((raw) => {
    const s = normalizeSettings(raw);
    render(s);
    watchList = s.watchList;
    watchColorMode = s.watchColorMode;
    watchColor.value = s.watchColor.toLowerCase();
    renderWatch();
  });
})();
