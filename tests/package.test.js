// The store zip: the right files, nothing else, and a valid archive.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const load = () => import('../scripts/package.mjs');

// Minimal zip reader: entries from the central directory, inflated.
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'end of central directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central directory header');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    assert.equal(buf.readUInt32LE(offset), 0x04034b50, `local header of ${name}`);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(zlib.crc32(data), crc, `crc of ${name}`);
    entries.set(name, data);
    p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return entries;
}

test('package: the file list is what the extension loads, and nothing else', async () => {
  const { packageFiles } = await load();
  const files = packageFiles(root);
  for (const f of [
    'manifest.json', 'background.js', 'settings.js', 'page-start.js', 'matcher.js', 'scheduler.js',
    'content.js', 'popup.html', 'popup.js', 'popup.css',
    'icons/icon-16.png', 'icons/icon-32.png', 'icons/icon-48.png', 'icons/icon-128.png',
  ]) assert.ok(files.includes(f), `${f} is packaged`);
  for (const f of files) {
    assert.doesNotMatch(f, /^(tests|node_modules|scripts|docs|\.)|\.svg$|\.md$/, `${f} must not be packaged`);
    assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
  }
  assert.deepEqual(files, [...new Set(files)].sort(), 'sorted, no duplicates');
});

test('package: the zip holds exactly those files, byte for byte', async () => {
  const { packageFiles, buildZip } = await load();
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ext-pkg-')), 'x.zip');
  buildZip(root, out);
  const entries = readZip(fs.readFileSync(out));
  assert.deepEqual([...entries.keys()], packageFiles(root));
  for (const [name, data] of entries) assert.ok(data.equals(fs.readFileSync(path.join(root, name))), name);
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
});

test('package: building twice gives identical bytes (no timestamps)', async () => {
  const { buildZip } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-pkg-'));
  buildZip(root, path.join(dir, 'a.zip'));
  buildZip(root, path.join(dir, 'b.zip'));
  assert.ok(fs.readFileSync(path.join(dir, 'a.zip')).equals(fs.readFileSync(path.join(dir, 'b.zip'))));
  fs.rmSync(dir, { recursive: true, force: true });
});
