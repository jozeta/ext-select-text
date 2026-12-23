// Minimal, dependency-free browser driver for the e2e tests and tools.
// Launches Chrome for Testing (branded Chrome no longer accepts
// --load-extension) and talks to it over the DevTools protocol using Node's
// built-in fetch and WebSocket (Node 22+).
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome for Testing builds installed by `npx @puppeteer/browsers install chrome@stable` or
// Playwright, newest first ($CHROME_PATH alone when it is set).
export function findChromes() {
  if (process.env.CHROME_PATH) return [process.env.CHROME_PATH];
  const candidates = [];
  const pw = join(homedir(), 'Library/Caches/ms-playwright');
  const pwLinux = join(homedir(), '.cache/ms-playwright');
  for (const base of [pw, pwLinux]) {
    if (!existsSync(base)) continue;
    const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const dir of dirs) {
      candidates.push(
        join(base, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        join(base, dir, 'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        join(base, dir, 'chrome-linux64/chrome'),
        join(base, dir, 'chrome-linux/chrome'),
      );
    }
  }
  const found = candidates.filter((p) => existsSync(p));
  if (!found.length) {
    throw new Error(
      'Chrome for Testing not found. Install it with `npx @puppeteer/browsers install chrome@stable` ' +
      'or `npx playwright install chromium`, or set CHROME_PATH.',
    );
  }
  return found;
}

export const findChrome = () => findChromes()[0];

// Unpacked extension id = first 32 hex chars of sha256(path), mapped 0-f -> a-p.
export function extensionId(extDir) {
  return [...createHash('sha256').update(extDir).digest('hex').slice(0, 32)]
    .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

// Static file server for the repo (fixtures), bound to localhost only.
export async function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const server = createServer((req, res) => {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
    res.end(readFileSync(path));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.error) throw new Error(r.error.message);
    if (r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error(d.exception?.description || d.text);
    }
    return r.result.result.value;
  };
  const screenshot = async (clip) => {
    const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { scale: 1, ...clip } } : {}) });
    return Buffer.from(r.result.data, 'base64');
  };
  return { send, evaluate, screenshot, close: () => ws.close() };
}

// Launch headless Chrome for Testing, optionally with an unpacked extension. Without
// $CHROME_PATH it takes the newest installed build that can load a page from a local
// server; builds that can't (Chrome for Testing 158 on macOS 27 never loaded
// http://127.0.0.1 pages) are skipped and listed in `skipped`.
export async function launch({ extDir } = {}) {
  const paths = findChromes();
  if (process.env.CHROME_PATH) return launchOne(paths[0], { extDir });
  const probeDir = mkdtempSync(join(tmpdir(), 'ext-select-text-probe-'));
  writeFileSync(join(probeDir, 'probe.html'), '<!doctype html><title>probe</title>');
  const probe = await serve(probeDir);
  const skipped = [];
  try {
    for (const path of paths) {
      const browser = await launchOne(path, { extDir });
      try {
        await browser.newTab(`${probe.url}/probe.html`, 300, 25);
        browser.skipped = skipped;
        return browser;
      } catch {
        skipped.push(browser.version);
        await browser.close();
      }
    }
  } finally {
    probe.close();
    rmSync(probeDir, { recursive: true, force: true });
  }
  throw new Error(
    `No installed Chrome for Testing build could load a test page (tried: ${skipped.join(', ')}); ` +
    'the browser starts but its pages never finish loading. ' +
    'Install another with `npx @puppeteer/browsers install chrome@stable`, or set CHROME_PATH.',
  );
}

async function launchOne(chromePath, { extDir } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'ext-select-text-'));
  const port = 9300 + Math.floor(Math.random() * 600);
  const args = [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1000,800',
    // Chrome for Testing 160's built-in field-trial config passes a V8 flag its own renderer
    // rejects (--scavenger_direct_old_allocation), so every page crashes. Tests don't need
    // field trials anyway.
    '--disable-field-trial-config',
    'about:blank',
  ];
  if (extDir) {
    const dir = resolve(extDir);
    args.push(`--load-extension=${dir}`, `--disable-extensions-except=${dir}`);
  }
  const proc = spawn(chromePath, args, { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { await (await fetch(`${base}/json/version`)).json(); break; } catch {
      if (i > 75) throw new Error('Chrome did not start');
      await wait(200);
    }
  }
  const tabs = [];
  const version = (await (await fetch(`${base}/json/version`)).json()).Browser;
  return {
    version,
    skipped: [],
    // Opens a tab and waits until the page has really loaded. A browser build that
    // never loads the page leaves the tab on about:blank, and every test would then
    // fail with a confusing "null" error, so fail here with the reason instead.
    async newTab(url, settleMs = 1000, tries = 50) {
      const t = await (await fetch(`${base}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
      await wait(settleMs);
      const tab = await connect(t.webSocketDebuggerUrl);
      tabs.push(tab);
      for (let i = 0; ; i++) {
        const state = await tab.evaluate(`location.href === 'about:blank' ? '' : document.readyState`);
        if (state === 'complete') break;
        if (i >= tries) {
          throw new Error(
            `${version} did not load ${url} (the tab is still ${state ? 'loading' : 'on about:blank'}). ` +
            'This is the browser, not the extension: try another Chrome for Testing build with CHROME_PATH.',
          );
        }
        await wait(200);
      }
      return tab;
    },
    // The extension's service worker (badge, commands, context menu).
    async worker(extId) {
      for (let i = 0; i < 50; i++) {
        const list = await (await fetch(`${base}/json/list`)).json();
        const sw = list.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`));
        if (sw) {
          const conn = await connect(sw.webSocketDebuggerUrl);
          tabs.push(conn);
          return conn;
        }
        await wait(200);
      }
      throw new Error('Extension service worker not found');
    },
    async close() {
      for (const t of tabs) t.close();
      proc.kill();
      await wait(300);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
