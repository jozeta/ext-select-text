// Builds the store upload: dist/ext-select-text-<version>.zip with only the files the
// extension loads (manifest, its scripts, the popup and what it links, the PNG icons).
// The list is read from manifest.json, popup.html and background.js's importScripts,
// so a new file is picked up without editing this script. No dependencies; the zip
// has fixed timestamps, so the same sources always give the same bytes.
//
//   node scripts/package.mjs        (or: npm run package)
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

export function packageFiles(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  const files = new Set(['manifest.json']);
  const add = (f) => { if (f) files.add(normalize(f).split('\\').join('/')); };

  for (const icon of Object.values(manifest.icons || {})) add(icon);
  for (const icon of Object.values(manifest.action?.default_icon || {})) add(icon);
  for (const cs of manifest.content_scripts || []) [...(cs.js || []), ...(cs.css || [])].forEach(add);

  const worker = manifest.background?.service_worker;
  if (worker) {
    add(worker);
    // importScripts('x.js') or a Trusted Types createScriptURL('x.js') in the worker.
    const src = readFileSync(join(root, worker), 'utf8');
    for (const m of src.matchAll(/(?:importScripts|createScriptURL)\(\s*'([^']+\.js)'\s*\)/g)) add(m[1]);
  }

  for (const page of [manifest.action?.default_popup, manifest.options_ui?.page]) {
    if (!page) continue;
    add(page);
    const html = readFileSync(join(root, page), 'utf8');
    for (const m of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"#:]+)"/g)) add(m[1]);
  }

  const list = [...files].sort();
  const missing = list.filter((f) => !existsSync(join(root, f)));
  if (missing.length) throw new Error(`Referenced but missing: ${missing.join(', ')}`);
  return list;
}

// Plain zip (deflate), UTF-8 names, DOS date 1980-01-01 00:00 for every entry.
export function buildZip(root, outFile) {
  const DOS_TIME = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of packageFiles(root)) {
    const data = readFileSync(join(root, name));
    const packed = deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, Buffer.concat([...locals, ...centrals, end]));
  return outFile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { version } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  const out = join(root, 'dist', `ext-select-text-${version}.zip`);
  buildZip(root, out);
  const files = packageFiles(root);
  console.log(`${out}\n${files.length} files: ${files.join(', ')}`);
}
