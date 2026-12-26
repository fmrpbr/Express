const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('loja e vitrine compartilham o manifesto e o registro do Delivery', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './vitrine/');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) assert.ok(read(icon.src).length);
  for (const file of ['index.html', 'vitrine/index.html']) {
    const html = read(file);
    const resolve = src => path.posix.join(path.posix.dirname(file), src);
    assert.equal(resolve(html.match(/rel="manifest" href="([^"]+)"/)[1]), 'manifest.webmanifest');
    assert.equal(resolve(html.match(/src="([^"]*pwa.js)"/)[1]), 'pwa.js');
  }
});
