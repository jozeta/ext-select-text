// Store screenshots: five 1280×800 PNGs in docs/store/, made from the real extension.
// The demo article (docs/store/demo.html) and the popup are captured in headless Chrome
// for Testing with the unpacked extension; each pair is then placed in a simple browser
// frame with a caption. The badge in the frame shows the real badge text and color.
//
//   node scripts/store-screenshots.mjs
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, serve, extensionId, wait } from '../tests/e2e/browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'docs', 'store');
const W = 1280;
const H = 800;
const FRAME = { x: 60, y: 168, w: 1160, toolbar: 44 };
const PAGE = { w: FRAME.w, h: H - FRAME.y - FRAME.toolbar }; // the frame runs off the bottom edge
const POPUP_W = 340;
const POPUP_MAX_H = 540;

const settle = (ms = 500) => `await new Promise((r) => setTimeout(r, ${ms}));`;
const png = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const server = await serve(root);
const browser = await launch({ extDir: root });
const id = extensionId(root);
const scratch = mkdtempSync(join(tmpdir(), 'ext-store-shots-'));
const frameServer = await serve(scratch);
console.log(`Browser: ${browser.version}`);

try {
  const sw = await browser.worker(id);
  const page = await browser.newTab(`${server.url}/docs/store/demo.html`);
  await page.send('Page.bringToFront');
  const tabId = await sw.evaluate(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)`);
  const popup = await browser.newTab(`chrome-extension://${id}/popup.html?tabId=${tabId}`);

  const scheme = async (tab, value) => tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });

  async function setWatchList(entries) {
    await sw.evaluate(`(async () => {
      const S = SelectTextSettings;
      let s = S.normalizeSettings({});
      for (const [text, extra] of ${JSON.stringify(entries)}) {
        const r = S.addWatchEntry(s, text);
        s = { ...s, watchList: r.watchList.map((e) => (e.text === text ? { ...e, ...extra } : e)) };
      }
      await chrome.storage.sync.set({ watchList: s.watchList, watchColorMode: 'perEntry' });
    })()`);
    await wait(800);
  }

  async function select(text, nth = 0) {
    await page.evaluate(`(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n = ${nth};
      for (let t; (t = walker.nextNode());) {
        const i = t.data.indexOf(${JSON.stringify(text)});
        if (i >= 0 && n-- === 0) {
          const r = new Range(); r.setStart(t, i); r.setEnd(t, i + ${text.length});
          getSelection().removeAllRanges(); getSelection().addRange(r);
          return;
        }
      }
      throw new Error('text not found');
    })()`);
    await wait(700);
  }

  // withPopup: move the article left so the open popup doesn't cover it.
  async function shootPage(colorScheme, { withPopup = false } = {}) {
    await page.send('Page.bringToFront');
    await scheme(page, colorScheme);
    await page.evaluate(`document.querySelector('article').style.marginLeft = ${withPopup ? "'48px'" : "''"}`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: PAGE.w, height: PAGE.h, deviceScaleFactor: 2, mobile: false });
    await page.evaluate(`(async () => { scrollTo(0, 0); ${settle(400)} })()`);
    const shot = await page.screenshot({ x: 0, y: 0, width: PAGE.w, height: PAGE.h });
    const text = await sw.evaluate(`chrome.action.getBadgeText({ tabId: ${tabId} })`);
    const color = await sw.evaluate(`chrome.action.getBadgeBackgroundColor({ tabId: ${tabId} })`);
    return { shot, badge: { text, color: `rgb(${color[0]}, ${color[1]}, ${color[2]})` } };
  }

  // scrollTo: an element id to bring near the top (the popup is capped like Chrome's).
  async function shootPopup(colorScheme, { scrollTo, before } = {}) {
    await popup.send('Page.bringToFront');
    await scheme(popup, colorScheme);
    await popup.send('Emulation.setDeviceMetricsOverride', { width: POPUP_W, height: POPUP_MAX_H, deviceScaleFactor: 2, mobile: false });
    await popup.send('Page.reload'); // picks up the latest settings and the color scheme
    await wait(900);
    await popup.evaluate(`(async () => {
      document.getElementById('status').textContent = '';
      // The fixture is served from 127.0.0.1; show the host the frame's address bar shows.
      document.getElementById('siteLabel').textContent = 'Highlight on blog.example.com';
      const style = document.createElement('style');
      style.textContent = 'html { scrollbar-width: none; }';
      document.head.append(style);
      ${scrollTo ? `document.getElementById(${JSON.stringify(scrollTo)}).scrollIntoView({ block: 'start' }); scrollBy(0, -12);` : 'scrollTo(0, 0);'}
      ${before || ''}
      ${settle(300)}
    })()`);
    const y = await popup.evaluate('scrollY');
    const docH = await popup.evaluate(`Math.ceil(document.querySelector('main').getBoundingClientRect().bottom + scrollY)`);
    const h = Math.min(POPUP_MAX_H, docH - y);
    return { shot: await popup.screenshot({ x: 0, y, width: POPUP_W, height: h }), h };
  }

  async function compose(name, { title, text, dark = false, pageShot, popupShot }) {
    const c = dark
      ? { bg: '#161b22', fg: '#e6e9ec', muted: '#9aa4ae', frame: '#1f262f', line: '#2b333d', bar: '#232a33', url: '#2b333d' }
      : { bg: '#f6f7f5', fg: '#26303b', muted: '#5b6672', frame: '#ffffff', line: '#d5dad7', bar: '#eceeec', url: '#ffffff' };
    const icon = png(readFileSync(join(root, 'icons', 'icon-32.png')));
    const iconX = FRAME.w - 52;
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; }
      html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: ${c.bg}; color: ${c.fg};
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
      .caption { position: absolute; left: ${FRAME.x}px; top: 48px; width: 1000px; }
      h1 { margin: 0 0 10px; font-size: 34px; font-weight: 650; letter-spacing: -0.01em; }
      p { margin: 0; font-size: 19px; line-height: 1.45; color: ${c.muted}; }
      .frame { position: absolute; left: ${FRAME.x}px; top: ${FRAME.y}px; width: ${FRAME.w}px; height: ${H - FRAME.y + 20}px;
        background: ${c.frame}; border: 1px solid ${c.line}; border-radius: 12px 12px 0 0; overflow: hidden;
        box-shadow: 0 12px 40px rgba(20, 30, 40, ${dark ? 0.5 : 0.12}); }
      .bar { height: ${FRAME.toolbar}px; background: ${c.bar}; border-bottom: 1px solid ${c.line}; position: relative; }
      .dots { position: absolute; left: 16px; top: 16px; display: flex; gap: 8px; }
      .dots i { width: 12px; height: 12px; border-radius: 50%; background: ${c.line}; display: block; }
      .url { position: absolute; left: 92px; top: 8px; width: 640px; height: 28px; border-radius: 14px; background: ${c.url};
        border: 1px solid ${c.line}; font-size: 14px; line-height: 26px; padding-left: 14px; color: ${c.muted}; }
      .ext { position: absolute; left: ${iconX}px; top: 8px; width: 28px; height: 28px; }
      .ext img { width: 20px; height: 20px; margin: 4px; }
      .badge { position: absolute; left: 14px; top: 13px; min-width: 18px; height: 15px; padding: 0 4px; border-radius: 4px;
        font: 600 11px/15px -apple-system, system-ui, sans-serif; color: #fff; text-align: center; }
      .page { display: block; width: ${PAGE.w}px; height: ${PAGE.h}px; }
      .popup { position: absolute; left: ${FRAME.x + FRAME.w - POPUP_W - 16}px; top: ${FRAME.y + FRAME.toolbar + 6}px; width: ${POPUP_W}px;
        border: 1px solid ${c.line}; border-radius: 8px; overflow: hidden; box-shadow: 0 10px 34px rgba(20, 30, 40, ${dark ? 0.6 : 0.22}); }
      .popup img { display: block; width: ${POPUP_W}px; }
    </style></head><body>
      <div class="caption"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>
      <div class="frame">
        <div class="bar">
          <div class="dots"><i></i><i></i><i></i></div>
          <div class="url">blog.example.com/engineering/delayed-order-emails</div>
          <div class="ext"><img src="${icon}" alt="">${pageShot.badge.text ? `<span class="badge" style="background:${pageShot.badge.color}">${esc(pageShot.badge.text)}</span>` : ''}</div>
        </div>
        <img class="page" src="${png(pageShot.shot)}" alt="">
      </div>
      ${popupShot ? `<div class="popup"><img src="${png(popupShot.shot)}" style="height:${popupShot.h}px" alt=""></div>` : ''}
    </body></html>`;
    writeFileSync(join(scratch, `${name}.html`), html);
    const tab = await browser.newTab(`${frameServer.url}/${name}.html`, 300);
    await tab.send('Page.bringToFront');
    await tab.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await wait(400);
    const out = join(outDir, `${name}.png`);
    writeFileSync(out, await tab.screenshot({ x: 0, y: 0, width: W, height: H }));
    console.log(`  ${out}`);
  }

  mkdirSync(outDir, { recursive: true });

  // 1. Selection only.
  await setWatchList([]);
  await select('retry queue');
  await compose('store-1-selection', {
    title: 'Select text, see every match',
    text: 'Every other place it appears lights up at once, and the badge counts them. Alt+Shift+↓ jumps to the next one.',
    pageShot: await shootPage('light'),
  });

  // 2. Watch list, popup open on the list.
  await page.evaluate('getSelection().removeAllRanges()');
  await setWatchList([
    ['on-call', {}],
    ['CVE-\\d{4}-\\d+', { regex: true }],
    ['database', { wholeWord: true }],
  ]);
  await compose('store-2-watch-list', {
    title: 'A watch list for every website',
    text: 'Words, sentences and patterns you care about are highlighted on every page, each in its own color.',
    pageShot: await shootPage('light', { withPopup: true }),
    popupShot: await shootPopup('light', { scrollTo: 'watch-heading' }),
  });

  // 3. Settings at the top of the popup, with a selection on top of the watch list.
  await select('retry queue');
  await compose('store-3-settings', {
    title: 'Your color, your rules',
    text: 'Pick the highlight color and the minimum length, match case or whole words. Pause it, or turn it off for one site.',
    pageShot: await shootPage('light', { withPopup: true }),
    popupShot: await shootPopup('light'),
  });

  // 4. Dark mode.
  await page.evaluate('getSelection().removeAllRanges()');
  await wait(500);
  await compose('store-4-dark', {
    title: 'Light and dark',
    text: 'The settings follow your system theme. Highlights stay readable on dark pages too.',
    dark: true,
    pageShot: await shootPage('dark', { withPopup: true }),
    popupShot: await shootPopup('dark', { scrollTo: 'watch-heading' }),
  });

  // 5. Pattern help.
  await compose('store-5-patterns', {
    title: 'Patterns when you need them',
    text: 'Turn an entry into a regular expression, such as CVE-\\d{4}-\\d+. Examples are one click away.',
    pageShot: await shootPage('light', { withPopup: true }),
    popupShot: await shootPopup('light', {
      scrollTo: 'watch-heading',
      before: "document.getElementById('watchInfoButton').click();",
    }),
  });

  await setWatchList([]);
} finally {
  await browser.close();
  server.close();
  frameServer.close();
  rmSync(scratch, { recursive: true, force: true });
}
