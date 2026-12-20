const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

[
  'index.html',
  'event.html',
  'admin.html',
  'styles.css',
  'event-page.css',
  'script.js',
  'event-list.js',
  'event-page.js',
  'admin.js',
].forEach((file) => fs.copyFileSync(path.join(root, file), path.join(output, file)));

fs.cpSync(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true });
console.log('Built static site into dist/ (API runs via Netlify Functions + Netlify DB + Netlify Blobs).');
