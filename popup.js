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

  chrome.storage.sync.get(DEFAULTS).then((raw) => render(normalizeSettings(raw)));
})();
