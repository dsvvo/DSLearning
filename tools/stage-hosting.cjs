// Stage only the existing GitHub Pages entry point. No Firebase APIs or cloud writes.
const { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const parent = join(root, 'hosting');
const dest = join(parent, 'public');
const target = join(dest, 'index.html');
for (const dir of [parent, dest]) {
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) {
    throw new Error('Hosting staging must use real directories.');
  }
}
mkdirSync(dest, { recursive: true });
for (const file of readdirSync(dest, { withFileTypes: true })) {
  if (file.name !== 'index.html' || !file.isFile()) {
    throw new Error('Unexpected item in hosting/public; refusing to stage.');
  }
}
copyFileSync(join(root, 'index.html'), target);
console.log('Staged hosting/public/index.html from the existing entry point.');
