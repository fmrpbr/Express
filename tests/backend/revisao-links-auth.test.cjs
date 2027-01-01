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

test('build do Hosting: raiz vitrine, /entrar/ login, /entregas/ reescrito, SW no painel',async()=>{
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const {buildApp} = await import('../../scripts/build-app.mjs');
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'express-apps-'));
  try {
    await buildApp('central', out);
    const central = await fs.readFile(path.join(out,'index.html'),'utf8');
    assert.match(central,/Express Delivery/);
    assert.doesNotMatch(central,/id="central-login"/);
    assert.match(await fs.readFile(path.join(out,'entrar/index.html'),'utf8'),/id="central-login"/);
    for (const app of ['entregas','admin','delivery']) await buildApp(app, out);
    assert.equal(await fs.readFile(path.join(out,'index.html'),'utf8'), central);
    assert.match(await fs.readFile(path.join(out,'entregas/index.html'),'utf8'),/\.\.\/vendor\/firebase.bundle.js/);
    assert.match(await fs.readFile(path.join(out,'service-worker.js'),'utf8'),/entregas\/index.html/);
    for (const file of ['admin/index.html','loja/index.html','delivery/index.html']) {
      assert.equal(await fs.readFile(path.join(out,file),'utf8'),read('www/'+file));
    }
  } finally {
    await fs.rm(out,{recursive:true,force:true});
  }
});

test('logout e motoboy direto preservados (PR #95)',()=>{
  const panel=read('www/index.html');
  assert.match(panel,/location\.replace\("\/entrar\/"\)/);
  assert.match(panel,/explicitWebLogin && !isNativeApp\(\) && role !== "courier"/);
  assert.match(read('www/loja/loja.js'),/location\.replace\("\/entrar\/"\)/);
  assert.match(read('www/central/central-logica.js'),/kind: "courier", redirect: "\.\.\/entregas\/"/);
});

test('card do motoboy: sem valor em aberto não pede pagamento de novo',()=>{
  const loja=read('www/loja/loja.js');
  const card=loja.slice(loja.indexOf('function courierAccountHtml()'),loja.indexOf('function reminderGuide'));
  const waiting=card;
  assert.match(waiting,/Pagamento informado — aguardando confirmação/);
  assert.match(waiting,/Nenhum valor em aberto para pagar/);
  assert.match(waiting,/já informou o pagamento/);
  assert.doesNotMatch(waiting,/Ver e pagar|Pague todas/);
  assert.match(card,/O valor aguardando confirmação já foi informado/);
});
