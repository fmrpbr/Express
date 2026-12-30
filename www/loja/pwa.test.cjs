const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('vitrine usa o manifesto Delivery e o painel o manifesto Parceiros', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'Express Delivery');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './vitrine/');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) assert.ok(fs.statSync(path.join(__dirname, icon.src)).size > 0);
  const parceiros = JSON.parse(read('../parceiros.webmanifest'));
  assert.equal(parceiros.name, 'Express Parceiros');
  for (const icon of parceiros.icons) assert.ok(fs.statSync(path.join(__dirname, '..', icon.src)).size > 0);
  const motoboy = JSON.parse(read('../manifest.webmanifest'));
  assert.equal(motoboy.name, 'Express Motoboy');
  for (const icon of motoboy.icons) assert.ok(fs.statSync(path.join(__dirname, '..', icon.src)).size > 0);
  const expected = { 'index.html': '../parceiros.webmanifest', 'vitrine/index.html': 'manifest.webmanifest' };
  for (const [file, manifestPath] of Object.entries(expected)) {
    const html = read(file);
    const resolve = src => path.posix.join(path.posix.dirname(file), src);
    assert.equal(resolve(html.match(/rel="manifest" href="([^"]+)"/)[1]), manifestPath);
    assert.equal(resolve(html.match(/src="([^"]*pwa.js)"/)[1]), 'pwa.js');
  }
});

test('o tema Experience é exclusivo do Delivery e usa os recursos publicados no seu escopo', () => {
  const theme = read('experience.css');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  for (const file of ['index.html', 'vitrine/index.html']) {
    const html = read(file);
    assert.ok(html.includes('content="' + manifest.theme_color + '"'));
    const href = html.match(/href="([^"]*experience\.css)\?v=/)[1];
    assert.equal(path.posix.join(path.posix.dirname(file), href), 'experience.css');
  }
  for (const [, url] of theme.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
    assert.ok(!url.startsWith('/') && !url.includes('..'));
    assert.ok(fs.statSync(path.join(__dirname, url)).size > 0);
  }
  assert.doesNotMatch(read('../index.html'), /loja\/experience\.css/);
});

test('a resposta offline do Delivery contém a marca e a opção de tentar novamente', async () => {
  const vm = require('node:vm');
  let handler;
  const scope = 'https://localhost/loja/';
  const self = { registration: { scope }, addEventListener: (name, fn) => {
    if (name === 'fetch') handler = fn;
  }};
  vm.runInNewContext(read('delivery-sw.js'), {
    self, Response, fetch: async () => { throw Error('offline'); }
  });
  const navigate = (url, method = 'GET') => {
    let result;
    handler({ request: { method, url, mode: 'navigate' }, respondWith: promise => { result = promise; } });
    return result;
  };
  assert.equal(navigate('https://localhost/'), undefined);
  assert.equal(navigate(scope, 'POST'), undefined);
  const offline = await navigate(scope + 'vitrine/');
  assert.equal(offline.status, 503);
  assert.equal(offline.headers.get('cache-control'), 'no-store');
  const html = await offline.text();
  assert.match(html, /Express Delivery/);
  assert.match(html, /Tentar novamente/);
});

test('o worker identifica o teste e abre o Delivery para testes e pedidos',async()=>{
  const handlers = {};
  let shown, opened;
  const scope = 'https://localhost/loja/';
  const self = {registration:{scope,showNotification:async(_,opts)=>{shown=opts;}},
    clients:{matchAll:async()=>[],openWindow:url=>{opened=url;}},
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  require('node:vm').runInNewContext(read('delivery-sw.js'),{self,URL});
  for(const payload of [{type:'test',eventId:'t1'},{type:'announcement',noticeId:'delivery_new_x'}]){
    let done;
    const waitUntil=p=>{done=p;};
    handlers.push({data:{json:()=>payload},waitUntil});
    await done;
    assert.equal(shown.data.testEvent,payload.eventId||null);
    handlers.notificationclick({notification:{...shown,close(){}},waitUntil});
    await done;
    assert.equal(opened,scope);
  }
});

test('topo da loja pública é compacto e usa a logo Delivery', () => {
  const theme = read('experience.css');
  assert.match(theme, /Topo compacto da loja pública/);
  assert.match(theme, /\.topbar\{padding-top:calc\(12px \+ env\(safe-area-inset-top\)\);padding-bottom:clamp\(34px,7vw,52px\)\}/);
  assert.match(theme, /@media\(max-width:700px\)\{[\s\S]*?\.topbar\{padding-bottom:38px\}/);
  assert.match(theme, /\.store-hero \.hero-cover\.has-image\{height:68px\}/);
  assert.match(read('index.html'), /brand-mark[^>]*><img src="\.\/icons\/delivery-192\.png"/);
});
