// Renders icons/*.svg to the PNG sizes the manifest needs, using headless
// Chrome for Testing (no image libraries needed).
//   node scripts/render-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/e2e/browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = {
  16: 'icons/icon-small.svg',
  32: 'icons/icon-small.svg',
  48: 'icons/icon.svg',
  128: 'icons/icon.svg',
};

const browser = await launch();
try {
  const tab = await browser.newTab('about:blank', 300);
  await tab.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [size, file] of Object.entries(sources)) {
    const svg = readFileSync(join(root, file), 'utf8');
    await tab.evaluate(`(async () => {
      document.documentElement.style.background = 'transparent';
      document.body.style.margin = '0';
      document.body.style.background = 'transparent';
      const img = new Image(${size}, ${size});
      img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
      await img.decode();
      document.body.replaceChildren(img);
      img.style.display = 'block';
    })()`);
    const png = await tab.screenshot({ x: 0, y: 0, width: Number(size), height: Number(size) });
    writeFileSync(join(root, `icons/icon-${size}.png`), png);
    console.log(`icons/icon-${size}.png`);
  }
} finally {
  await browser.close();
}
