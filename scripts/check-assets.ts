import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { visualTheme } from '../shared/visual-theme.ts';
import { learningBackgrounds } from '../shared/learning-backgrounds.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');
const inventoryFile = join(root, 'docs', 'ASSETS.json');
async function files(dir: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'Static assets must not be links.');
    const path = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else if (entry.isFile()) result.push(path);
  }
  return result.sort();
}
const assets = await Promise.all((await files(publicDir)).map(async path => {
  const bytes = await readFile(path);
  return { path: relative(root, path).replaceAll('\\', '/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}));
const inventory = { formatVersion: 1, themeId: visualTheme.id, assets };
function themeUrls(value: unknown): string[] {
  if (typeof value === 'string') return value.startsWith('/assets/') ? [value] : [];
  if (value && typeof value === 'object') return Object.values(value).flatMap(themeUrls);
  return [];
}
for (const url of themeUrls([visualTheme, learningBackgrounds])) assert.ok(assets.some(asset => asset.path === 'public' + url), `Missing theme asset: ${url}`);
// Keep the Windows shortcut and favicon on the same version as the in-app logo.
const brand = visualTheme.brandIcon;
const icon = brand.replace(/\.webp$/, '.ico');
assert.notEqual(icon, brand);
const html = await readFile(join(root, 'index.html'), 'utf8');
const shortcut = await readFile(join(root, 'scripts/install-desktop-shortcut.ps1'), 'utf8');
const preview = await readFile(join(root, 'scripts/recognize-preview/index.html'), 'utf8');
assert.ok(html.includes('href="' + icon + '"'), 'The favicon no longer matches the logo.');
assert.ok(shortcut.includes(('public' + icon).replaceAll('/', '\\')), 'The desktop shortcut must use the favicon.');
assert.ok(preview.includes('href="' + brand + '"'), 'The preview must use the current logo.');
const ico = await readFile(join(publicDir, icon));
assert.equal(ico.readUInt32LE(0), 0x10000, 'Expected a Windows icon');
const dimensions = Array.from({length: ico.readUInt16LE(4)}, (_, i) => {
  const at = 6 + 16 * i;
  const width = ico[at] || 256;
  assert.equal(ico[at], ico[at + 1]);
  const offset = ico.readUInt32LE(at + 12);
  assert.ok(offset + ico.readUInt32LE(at + 8) <= ico.length);
  assert.equal(ico.toString('ascii', offset + 1, offset + 4), 'PNG');
  assert.equal(ico.readUInt32BE(offset + 16), width);
  assert.equal(ico.readUInt32BE(offset + 20), width);
  return width;
});
assert.ok([16, 24, 32, 48, 64, 128, 256].every(size => dimensions.includes(size)), 'Missing icon sizes');
assert.ok(html.includes('sizes="' + dimensions.map(s => s + 'x' + s).join(' ') + '"'), 'Favicon sizes must match the ICO');
if (process.argv.includes('--write')) await writeFile(inventoryFile, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
else assert.deepEqual(JSON.parse(await readFile(inventoryFile, 'utf8')), inventory, 'Assets changed: review the files, then run npm run assets:update.');
console.log(`Static assets verified: ${assets.length}; theme: ${visualTheme.id}`);
