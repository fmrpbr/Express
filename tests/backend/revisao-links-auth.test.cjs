const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');

test('sessão unificada: Central, Entregas e Delivery na mesma persistência',()=>{
  for(const p of ['www/index.html','www/central/central.js','www/loja/loja.js']){
    const s=read(p);
    assert.match(s,/setPersistence\(auth, browserLocalPersistence\)|setPersistence\(fb\.auth|fb\.setPersistence\(auth, fb\.browserLocalPersistence\)/,p);
    assert.match(s,/authReady\.then\(\(\) => (?:fb\.)?onAuthStateChanged/,p);
  }
});

test('cadastro lojista/motoboy abre o painel /entregas/, não a Central',()=>{
  const files=['www/cadastro/index.html','www/motoboys/index.html','www/ajuda/index.html',
    'www/download/index.html','www/lojista/index.html','www/central/index.html','marketing/index.html'];
  for(const p of files){
    const s=read(p);
    assert.doesNotMatch(s,/(?:\.\.\/|\.com\.br\/)\?cadastro=/,p);
  }
  assert.match(read('www/motoboys/index.html'),/\.\.\/entregas\/\?cadastro=motoboy/);
  assert.match(read('www/cadastro/index.html'),/\.\.\/entregas\/\?cadastro=lojista/);
});

test('ajuda aponta para /ajuda/ existente, sem tópicos 404',()=>{
  for(const p of ['www/index.html','www/express-routes-ui.js'])
    assert.doesNotMatch(read(p),/ajuda\/lojista\//,p);
});

test('build do Hosting: raiz Central, /entregas/ reescrito, SW no painel',()=>{
  const build=read('scripts/build-browser-phone.mjs');
  assert.match(build,/Raiz do Hosting precisa ser a entrada pública/);
  assert.match(build,/sem reescrever: assets dariam 404/);
  assert.match(build,/Service worker cacheando a raiz/);
  const central=read('www/central/index.html');
  assert.match(central,/Entregas locais em Aracruz, sem complicação\./);
  assert.match(central,/Quero pedir nas lojas/);
  assert.match(central,/Sou lojista/);
  assert.match(central,/Sou motoboy/);
  assert.match(central,/Rastrear entrega/);
  assert.match(central,/Express Delivery<\/strong> é a vitrine para clientes/);
  assert.doesNotMatch(read('www/index.html'),/2\.2 Beta/);
  assert.doesNotMatch(central,/id="login-screen"/);
});

test('logout e motoboy direto preservados (PR #95)',()=>{
  const panel=read('www/index.html');
  assert.match(panel,/location\.replace\("\/central\/"\)/);
  assert.match(panel,/explicitWebLogin && !isNativeApp\(\) && role !== "courier"/);
  assert.match(read('www/loja/loja.js'),/location\.replace\("\/central\/"\)/);
  assert.match(read('www/central/central-logica.js'),/kind: "courier", redirect: "\.\.\/entregas\/"/);
});
