// Stage the entry point, its embedded tab icon and the shared DS icons. No Firebase APIs or cloud writes.
const { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const source = join(root, 'index.html');
const parent = join(root, 'hosting');
const dest = join(parent, 'public');
const html = readFileSync(source, 'utf8');
const embedded = html.match(/<link rel="icon" type="image\/png" sizes="32x32" href="data:image\/png;base64,([A-Za-z0-9+/]+={0,2})" \/>/);
const icon = embedded ? Buffer.from(embedded[1], 'base64') : null;
if (!icon || icon.toString('base64') !== embedded[1] ||
    icon.length < 24 || icon.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
    icon.toString('ascii', 12, 16) !== 'IHDR' ||
    icon.readUInt32BE(16) !== 32 || icon.readUInt32BE(20) !== 32) {
  throw new Error('Expected a 32x32 embedded PNG; refusing to stage.');
}
for (const dir of [parent, dest]) {
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) {
    throw new Error('Hosting staging must use real directories.');
  }
}
// Shared DS icons (copied from DSAdmin icons/) and the web manifest, served beside index.html.
const iconDir = join(root, 'icons');
const iconFiles = ['favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
const pngSizes = { 'apple-touch-icon.png': 180, 'icon-192.png': 192, 'icon-512.png': 512 };
const icons = iconFiles.map(name => {
  const file = join(iconDir, name);
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error(`Missing or non-regular icons/${name}; refusing to stage.`);
  const data = readFileSync(file);
  if (name in pngSizes) {
    if (data.length < 24 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        data.readUInt32BE(16) !== pngSizes[name] || data.readUInt32BE(20) !== pngSizes[name]) {
      throw new Error(`Expected a ${pngSizes[name]}px PNG in icons/${name}; refusing to stage.`);
    }
  } else if (name === 'favicon.ico') {
    if (data.length < 6 || data.readUInt16LE(0) !== 0 || data.readUInt16LE(2) !== 1) throw new Error('Expected an ICO in icons/favicon.ico; refusing to stage.');
  } else {
    const manifest = JSON.parse(data.toString('utf8'));
    if (!Array.isArray(manifest.icons) || manifest.icons.some(i => !iconFiles.includes(i.src))) {
      throw new Error('Manifest icons must point at staged files; refusing to stage.');
    }
  }
  return [name, data];
});
mkdirSync(dest, { recursive: true });
const expected = new Set(['index.html', 'favicon.png', ...iconFiles]);
for (const file of readdirSync(dest, { withFileTypes: true })) {
  if (!expected.has(file.name) || !file.isFile()) {
    throw new Error('Unexpected item in hosting/public; refusing to stage.');
  }
}
copyFileSync(source, join(dest, 'index.html'));
writeFileSync(join(dest, 'favicon.png'), icon);
for (const [name, data] of icons) writeFileSync(join(dest, name), data);
console.log(`Staged hosting/public/index.html, favicon.png and ${icons.length} shared icon files.`);
