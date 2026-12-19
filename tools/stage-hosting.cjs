// Stage the existing entry point and its embedded tab icon. No Firebase APIs or cloud writes.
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
mkdirSync(dest, { recursive: true });
const expected = new Set(['index.html', 'favicon.png']);
for (const file of readdirSync(dest, { withFileTypes: true })) {
  if (!expected.has(file.name) || !file.isFile()) {
    throw new Error('Unexpected item in hosting/public; refusing to stage.');
  }
}
copyFileSync(source, join(dest, 'index.html'));
writeFileSync(join(dest, 'favicon.png'), icon);
console.log('Staged hosting/public/index.html and favicon.png.');
