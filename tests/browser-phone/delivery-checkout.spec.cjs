const {test,expect}=require('@playwright/test');
const admin=require('../../functions/node_modules/firebase-admin');
const {SEDE}=require('../../functions/tariffs');
const base='http://127.0.0.1:8080/';
const projectId='demo-express-entregas-browser';
const password='test-password-123';

// O checkout usa o callable "shop" real servido localmente e dados descartáveis.
// A vitrine e as lojas usam a função shop local. O link público
// da loja permite testar catálogo e checkout na mesma sessão.
async function isolatedContext(browser){
 const context=await browser.newContext({viewport:{width:393,height:852},serviceWorkers:'block'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&['8080','5001','9099','9000'].includes(url.port))
   return route.continue();
  return route.abort('blockedbyclient');
 });
 // Não autorizar notificações, GPS, SMS ou pagamentos externos.
 return context;
}

test('Delivery: catálogo, sacola, retirada em dinheiro e pedido no painel do lojista',async({browser})=>{
 test.setTimeout(60000);
 for(const key of ['FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_DATABASE_EMULATOR_HOST']){
  expect(process.env[key]||'').toMatch(/^(127\.0\.0\.1|localhost):\d+$/);
 }
 const app=admin.initializeApp({projectId,databaseURL:'https://'+projectId+'-default-rtdb.firebaseio.com'},'delivery-checkout');
 const db=app.database();
 const email='qa-delivery-'+Date.now()+'@example.test';
 const slug='qa-delivery-'+Date.now();
 const name='Loja Delivery QA';
 const productName='Hambúrguer QA';
 const customerName='Cliente Teste Delivery';
 const now=Date.now();
 let buyer,merchant;
 try{
  const user=await app.auth().createUser({email,password});
  const uid=user.uid;
  await db.ref().update({
   ['profiles/stores/'+uid]:{name,email,phone:'5527900000000',cityId:'aracruz',city:'Aracruz',accessStatus:'approved',cityMemberships:{aracruz:'approved'},created:now,address:'RUA DE TESTE, 1, CENTRO'},
   ['storefronts/'+uid]:{slug,name,description:'Catálogo exclusivo do emulador',category:'Hambúrguer',cityId:'aracruz',city:'Aracruz',approvalStatus:'approved',paused:false,prepMinutes:20,minOrderCents:1000,areas:[SEDE],pickupAddress:'Rua de Teste, 1',pickup:{enabled:true,instructions:'Balcão de teste',minutes:20},paymentConfig:{cash:{enabled:true},pix:{enabled:false},credit:{enabled:false}},createdAt:now,updatedAt:now},
   ['shopSlugs/'+slug]:uid,
   ['catalogs/'+uid]:{categories:{cat1:{name:'Lanches',order:1,active:true}},products:{prod1:{categoryId:'cat1',name:productName,description:'Produto fictício',priceCents:2500,photoUrl:'',available:true,order:1},prod2:{categoryId:'cat1',name:'Produto esgotado QA',description:'',priceCents:1000,photoUrl:'',available:false,order:2},prod3:{categoryId:'cat1',name:'Complemento QA',priceCents:500,available:true,order:3}}},
  });
  expect((await db.ref('shopMercadoPago/'+uid).get()).exists()).toBe(false);
  const orders=async()=>Object.values((await db.ref('shopOrders').orderByChild('storeUid').equalTo(uid).get()).val()||{});

  buyer=await isolatedContext(browser);
  const page=await buyer.newPage();
  await page.goto(base+'loja/?loja='+slug);
  await expect(page.locator('#store-name')).toHaveText(name);
  await expect(page.locator('#demo-banner')).toBeHidden();
  await page.click('#shop-favorite');
  await expect(page.locator('#shop-favorite')).toHaveAttribute('aria-pressed','true');
  await page.click('#store-info summary');
  await expect(page.locator('#shop-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#shop-dialog')).toBeHidden();
  async function checkWidths(){
   for(const width of [320,360,390,430,768,1366]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    expect(await page.locator('#checkout').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   }
   await page.setViewportSize({width:393,height:852});
  }
  const product=page.locator('article.product').filter({hasText:productName});
  await expect(product).toContainText('R$ 25,00');
  await expect(page.locator('article.product').filter({hasText:'Produto esgotado QA'})).toHaveCount(0);
  const add=product.getByRole('button',{name:'Adicionar item'});
  await expect(add).toHaveText('+ Adicionar');
  for(const width of [320,360,390,430,768,1366]){
   await page.setViewportSize({width,height:844});
   expect(await add.evaluate(el=>el.clientHeight>=44 && el.scrollWidth<=el.clientWidth &&
     el.getBoundingClientRect().right<=el.closest('.product').getBoundingClientRect().right)).toBe(true);
  }
  await page.setViewportSize({width:393,height:852});
  await add.click();
  await expect(page.locator('#bag-feedback')).toContainText('Item adicionado');
  await expect(page.locator('#cart-bar-count')).toHaveText('1 item');
  await product.getByRole('button',{name:'Aumentar '+productName}).click();
  await expect(page.locator('#cart-bar-count')).toHaveText('2 itens');
  await page.locator('#cart-bar').click();
  await expect(page.locator('#cart-items')).toContainText(productName);
  await page.click('#cart-suggestions summary');
  await expect(page.locator('[data-extra]')).toHaveCount(1);
  await page.click('[data-extra]');
  await expect(page.locator('#sum-products')).toHaveText('R$ 55,00');
  await page.getByRole('button',{name:'Remover Complemento QA'}).click();
  await expect(page.locator('#cart-items')).not.toContainText('Complemento QA');
  await page.click('#cart-suggestions summary');
  await expect(page.locator('#sum-products')).toHaveText('R$ 50,00');
  await page.locator('[data-cart-fulfillment=pickup]').click();
  await expect(page.locator('#sum-delivery')).toHaveText('Grátis');
  await expect(page.locator('#sum-total')).toHaveText('R$ 50,00');

  await expect(page.locator('#toast')).toBeHidden();
  await checkWidths();
  await page.screenshot({path:test.info().outputPath('sacola.png')});
  await page.locator('#cart-continue').click();
  await expect(page.locator('#step-register')).toBeVisible();
  await expect(page.locator('#register-address')).toBeHidden();
  await page.locator('#register-name').fill(customerName);
  await page.locator('#register-phone').fill('(27) 90000-0007');
  await page.locator('#register-accept').click();
  await expect(page.locator('#step-cart')).toBeVisible();
  await page.locator('#cart-continue').click();
  await expect(page.locator('#step-checkout')).toBeVisible();
  await expect(page.locator('#payment-methods input[name=paymentMethod]')).toHaveCount(1);
  await expect(page.locator('#payment-methods input[value=cash]')).toBeChecked();
  await expect(page.locator('#payment-methods')).toContainText('Dinheiro');
  await expect(page.locator('#change-for')).toBeHidden();
  await page.locator('#change-row .toggle').click();
  await page.locator('#change-for').fill('70,00');
  await page.locator('#change-row .toggle').click();
  await expect(page.locator('#change-for')).toHaveValue('');
  await page.locator('#change-row .toggle').click();
  await page.locator('#change-for').fill('60,00');
  // Não usar só a prévia visual: a cotação real precisa ter chegado.
  await expect.poll(()=>page.evaluate(()=>cartTotals().quoted)).toBe(true);
  await expect(page.locator('#tot-grand')).toHaveText('R$ 50,00');
  expect(await orders()).toHaveLength(0);
  await expect(page.locator("#toast")).toBeHidden();
  await checkWidths();
  await page.screenshot({path:test.info().outputPath("checkout.png")});
  await page.locator('#checkout-submit').click();
  await expect(page.locator('#step-track')).toBeVisible();
  await expect(page.locator('#order-code')).toHaveText(/^[A-Z0-9]{8}$/);
  await expect(page.locator('#order-code-suffix')).toHaveText('');
  await expect(page.locator('#step-pix')).toBeHidden();
  await expect(page.locator('#step-card')).toBeHidden();
  const code=await page.locator('#order-code').innerText();

  const saved=await orders();
  expect(saved).toHaveLength(1);
  const order=saved[0];
  expect(order.code).toBe(code);
  expect(order.status).toBe('confirmed');
  expect(order.fulfillment).toBe('pickup');
  expect(order.totalCents).toBe(5000);
  expect(order.deliveryFeeCents).toBe(0);
  expect(order.items).toHaveLength(1);
  expect(order.items[0]).toMatchObject({productId:'prod1',name:productName,qty:2,lineTotalCents:5000});
  expect(order.payment).toMatchObject({method:'cash',collectBy:'store',status:'pending_on_delivery',automatic:false,changeForCents:6000,changeCents:1000});
  expect(order.pix??null).toBeNull();
  expect(order.card??null).toBeNull();

  // Um segundo navegador, autenticado como dono da loja, recebe
  // o pedido por sua própria consulta ao callable listOrders.
  merchant=await isolatedContext(browser);
  const dash=await merchant.newPage();
  await dash.goto(base);
  await dash.locator('#central-email').fill(email);
  await dash.locator('#central-password').fill(password);
  await dash.locator('#central-login-submit').click();
  const card=dash.locator('#central-cards a.area').filter({hasText:'Express Delivery'});
  await expect(card).toContainText('Ativo');
  await card.click();
  await expect(dash).toHaveURL(base+'loja/');
  await expect(dash.locator('#dash-title')).toHaveText(name);
  await dash.locator('#dash-nav [data-section=pedidos]').click();
  const ticket=dash.locator('[data-ticket="'+order.id+'"]');
  await expect(ticket).toBeVisible();
  await expect(ticket).toContainText(code);
  await expect(ticket).toContainText('Dinheiro');
  await expect(ticket).toContainText('R$ 50,00');
  await ticket.locator('[data-action=order-toggle]').click();
  await expect(ticket).toContainText('2× '+productName);
  await expect(ticket).toContainText(customerName);
  await expect(ticket).toContainText('Retirada no local');
  await expect(ticket).toContainText('R$ 60,00 / R$ 10,00');

  await ticket.locator(".desk-close").click();
  const account=dash.locator('[data-account-slot]');
  await expect(account).toContainText('conta em dia');
  const rides=db.ref('storeOrders/'+uid);
  const ride={status:'done',storeId:uid,courierId:'local',courierName:'Motoboy QA',completed:Date.now(),fee:7};
  await rides.set({a:ride,b:{...ride,fee:10,paymentStatus:'reported'},c:{...ride,paid:true}});
  await db.ref('pushPreferences/'+uid+'/alerts').set(false);
  await dash.locator('#dash-nav [data-action=merchant-links]').click({timeout:5000});
  const menu=dash.locator('#merchant-links');
  await expect(menu.locator('[data-section=assinaturas]')).toBeVisible();
  await menu.screenshot({path:test.info().outputPath('menu.png')});
  await dash.fill('#merchant-search','preco');
  await expect(menu.locator('[data-section=catalogo]')).toBeVisible();
  await expect(menu.locator('[data-section=pedidos]')).toBeHidden();
  await dash.fill('#merchant-search','pagamento motoboy');
  await menu.locator('[data-action=account-jump]').click();
  await expect(account.locator('.balance-head b')).toHaveText('R$ 7,00');
  await expect(account).toContainText('Alertas operacionais desativados');
  await expect(account).toContainText('R$ 10,00');
  await expect(account.locator('.balance-review')).toHaveAttribute('href','/entregas/#conta-motoboy');
  for(const width of [320,360,390,430,768,1366]){
    await dash.setViewportSize({width,height:850});
    expect(await account.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await dash.setViewportSize({width:390,height:850});
  await account.screenshot({path:test.info().outputPath('conta.png')});
  await rides.child('a/paymentStatus').set('reported');
  await account.locator('[data-action=account-refresh]').click();
  await expect(account).toContainText('Pagamento informado — aguardando confirmação');
  await expect(account).toContainText('Nenhum valor em aberto para pagar');
  await expect(account.locator('.balance-review')).toHaveCount(0);
  await expect(account).not.toContainText('R$ 0,00');
  await rides.update({'a/paid':true,'b/paid':true});
  await account.locator('[data-action=account-refresh]').click();
  await expect(account).toContainText('conta em dia');
  await account.locator('[data-section=horarios]').click();
  await expect(dash.locator('.hours-guide')).toBeVisible();
  await dash.locator('#dash-nav [data-action=merchant-links]').click();
  await dash.fill('#merchant-search','financeiro');
  await menu.locator('[data-section=financeiro]').click();
  await expect(dash.locator('[data-panel=financeiro]')).toContainText('Central financeira · fluxos separados');
  await expect(dash.locator('[data-panel=financeiro]')).toContainText('Comissão Express sobre vendas');
  await dash.locator('[data-panel=financeiro] [data-weekly]').click();
  await expect(dash.locator('.wf-info')).toContainText('Desativada');
  for(const width of [320,360,390,430,768,1366]){
    await dash.setViewportSize({width,height:850});
    expect(await dash.locator('.wf-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  // Fechamento semanal limitado aos emuladores locais.
  const adminEmail='admin-'+slug+'@example.test';
  const manager=await app.auth().createUser({email:adminEmail,password});
  await app.auth().setCustomUserClaims(manager.uid,{admin:true});
  const post=async(url,body,headers={})=>{
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    const json=await res.json();
    if(!res.ok) throw Error(json.error.message);
    return json;
  };
  const {idToken}=await post('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{email:adminEmail,password,returnSecureToken:true});
  const manage=async input=>(await post('http://127.0.0.1:5001/'+projectId+'/southamerica-east1/shop',
    {data:{action:'weeklyFees',input:{storeUid:uid,...input}}},{Authorization:'Bearer '+idToken})).result;
  const pix='financeiro@exemplo.invalid';
  await manage({operation:'receiver',pix,confirm:pix,cnpj:'67731179000128'});
  await manage({operation:'enable',revision:0});
  await dash.setViewportSize({width:390,height:850});
  await dash.locator('[data-wf=view]').click();
  await dash.locator('#wf-day').selectOption('1');
  await dash.locator('#wf-accept').check();
  dash.once('dialog',dialog=>dialog.accept());
  await dash.locator('[data-wf=accept]').click();
  await expect(dash.locator('.wf-info')).toContainText('· Ativa');
  await db.ref('expressWeeklyFees/'+uid+'/windows/w1/start').set(now-10*86400000);
  await rides.child('weekly').set({storeId:uid,courierId:'qa',status:'done',created:now-9*86400000,completed:now-9*86400000+1000});
  await dash.locator('[data-wf=view]').click();
  await dash.locator('.wf-bill > summary').click();
  await expect(dash.locator('.wf-qr svg')).toBeVisible();
  dash.once('dialog',dialog=>dialog.accept());
  await dash.locator('[data-wf=report]').click();
  await expect(dash.locator('.wf-reported')).toBeVisible();
  const state=await manage({});
  expect(state.bills[0].cents).toBe(100);
  await manage({operation:'confirm',revision:state.revision,txid:state.bills[0].txid,cents:100,reason:'QA-emulador'});
  await dash.locator('[data-wf=view]').click();
  await expect(dash.locator('.wf-paid')).toBeVisible();
  await dash.locator('[data-wf=close]').click();
  const extras=Object.fromEntries(Array.from({length:31},(_,i)=>['excedente'+i,{
    name:'Produto de homologação '+i,available:true,priceCents:200,categoryId:'cat1'}]));
  extras.excedente0.photoUrl='https://example.invalid/foto1.jpg';
  extras.excedente0.gallery=['https://example.invalid/foto2.jpg'];
  extras.excedente0.primaryPhoto=extras.excedente0.gallery[0];
  await db.ref('shopTeam/'+uid+'/members/qa').set({id:'qa',name:'Equipe QA',uid:'qa-staff',
    email:'equipe@example.test',role:'kitchen',status:'active'});
  await db.ref('catalogs/'+uid+'/products').update(extras);
  // Aviso de vencimento: últimos dias, captura e caminho até a escolha.
  await db.ref('storefronts/'+uid+'/commercialTrial').set({start:Date.now()-27*86400000,trialEnd:Date.now()+3*86400000});
  await dash.reload();
  const trialNotice=dash.locator('[data-trial-notice]');
  await expect(trialNotice).toHaveCount(1);
  await expect(trialNotice).toContainText('faltam 3 dias');
  await dash.screenshot({path:test.info().outputPath('teste-aviso-celular.png')});
  await dash.setViewportSize({width:1366,height:900});
  await expect(trialNotice).toBeVisible();
  await dash.screenshot({path:test.info().outputPath('teste-aviso-notebook.png')});
  await dash.setViewportSize({width:393,height:852});
  await trialNotice.locator('button').click();
  await expect(dash.locator('[data-panel=assinaturas]')).toContainText('Plano em teste');
  await expect(dash.locator('[data-panel=assinaturas]')).toContainText('Faltam 3 dias');
  await expect(dash.locator('[data-panel=assinaturas]')).toContainText('Estado comercial: Teste gratuito');
  await expect(dash.locator('[data-panel=assinaturas]')).toContainText('Meu plano');
  await expect(dash.locator('#my-plan')).toContainText('Seu teste gratuito está terminando');
  await expect(dash.locator('#plan-review')).toContainText('Uso atual, limites e recursos');
  await db.ref('storefronts/'+uid+'/commercialTrial').set({start:now-31*86400000,trialEnd:now-86400000});
  await dash.reload();
  await expect(dash.locator('[data-trial-notice]')).toHaveCount(1);
  await expect(dash.locator('[data-trial-notice]')).toContainText('Novos pedidos ficam pausados');
  await dash.screenshot({path:test.info().outputPath('teste-vencido-celular.png')});
  await dash.locator('[data-trial-notice] button').click();
  await expect(dash.locator('[data-panel=assinaturas]')).toContainText('Teste encerrado');
  await dash.locator('[data-choose-plan]').click();
  const choice=dash.locator('#sub-choice');
  await choice.locator('select').selectOption('inicial');
  await expect(choice).toContainText('Fotos que ficarão guardadas: 1');
  await expect(choice).toContainText('Funcionários com acesso suspenso: 1');
  await expect(choice.locator('[data-save-choice]')).toBeDisabled();
  await choice.locator('[data-clear-selection]').click();
  await choice.locator('input[value="excedente0"]').check();
  await expect(choice.locator('output')).toContainText('1 ativo ·');
  await choice.locator('[data-accept]').check();
  await choice.locator('[data-save-choice]').click();
  await expect(dash.locator('.sub-current b')).toHaveText('Inicial');
  await expect(dash.locator('#my-plan')).toContainText('Meu plano · Inicial');
  await expect(dash.locator('#my-plan')).toContainText('30');
  const preserved=(await db.ref('catalogs/'+uid+'/products').get()).val();
  expect(preserved.excedente0.available).toBe(true);
  expect(preserved.excedente1.available).toBe(false);
  const published=(await post('http://127.0.0.1:5001/'+projectId+'/southamerica-east1/shop',
    {data:{action:'getStorefront',input:{slug}}})).result.products.find(p=>p.id==='excedente0');
  expect(published.photoUrl).toBe(extras.excedente0.primaryPhoto);
  expect(published.gallery).toEqual([]);
  await dash.locator('#dash-nav [data-action=merchant-links]').click();
  await dash.fill('#merchant-search','equipe');
  await menu.locator('[data-section=equipe]').click();
  await expect(dash.locator('[data-panel=equipe]')).toContainText('Suspenso pelo plano');
  expect(preserved.excedente1.archivedByPlanAt).toBeGreaterThan(0);
  expect((await db.ref('shopSubscriptions/stores/'+uid+'/planId').get()).val()).toBe('inicial');
  // Troca de plano com contrato vigente, pelo painel real.
  await dash.setViewportSize({width:1366,height:900});
  await dash.locator('#dash-nav [data-action=merchant-links]').click();
  await dash.fill('#merchant-search','assinaturas');
  await menu.locator('[data-section=assinaturas]').click();
  await expect(dash.locator('[data-choose-plan]')).toHaveText('Alterar plano');
  await dash.locator('[data-choose-plan]').click();
  const change=dash.locator('#sub-choice');
  await expect(change).toContainText('Plano atual:');
  await expect(change).toContainText('Inicial');
  await change.locator('select').selectOption('profissional');
  await expect(change).toContainText('R$ 29,90/mês em simulação');
  await change.locator('[data-cancel-choice]').click();
  await expect(change).toBeEmpty();
  await dash.locator('[data-choose-plan]').click();
  await change.locator('select').selectOption('profissional');
  await change.locator('[data-accept]').check();
  await change.locator('[data-save-choice]').click();
  await expect(dash.locator('.sub-current b')).toHaveText('Profissional');
  expect((await db.ref('shopSubscriptions/stores/'+uid+'/planId').get()).val()).toBe('profissional');
  const afterChange=(await db.ref('catalogs/'+uid+'/products').get()).val();
  expect(afterChange.excedente1.available).toBe(false);
  const republished=(await post('http://127.0.0.1:5001/'+projectId+'/southamerica-east1/shop',
    {data:{action:'getStorefront',input:{slug}}})).result.products.find(p=>p.id==='excedente0');
  expect(republished.gallery).toEqual([extras.excedente0.photoUrl]);
  const history=Object.values((await db.ref('shopSubscriptions/history').get()).val()||{});
  expect(history.filter(h=>h.uid===uid&&h.toPlanId==='profissional')).toHaveLength(1);
  await dash.setViewportSize({width:393,height:852});
  expect(await dash.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 }finally{
  await buyer?.close();
  await merchant?.close();
  await app.delete();
 }
});

test('Delivery: navegação, ordenação, histórico, favoritos e filtros da vitrine', async ({browser}) => {
 const context=await isolatedContext(browser);
 try {
  const page=await context.newPage();
  await page.route('http://127.0.0.1:5001/demo-express-entregas-browser/southamerica-east1/shop',route=>{
   const {action}=route.request().postDataJSON().data;
   const result={
    marketplace:{stores:[{slug:'teste',name:'Loja local',category:'Farmácia',productCount:1,link:'/loja/?loja=teste'}]},
    deliveryZones:{areas:[]},getStorefront:{products:[{name:'Água'}]}
   }[action];
   if(!result) return route.abort();
   return route.fulfill({json:{result},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto(base+'loja/vitrine/');
  const card=page.locator('#lista .card-main');
  await expect(card).toHaveText(/Loja local/);
  await page.click('#lista [data-fav]');
  await expect(page.locator('#lista [data-fav]')).toHaveAttribute('aria-pressed','true');
  await page.fill('#busca','agua');
  await expect(card).toBeVisible();
  await page.selectOption('#ordenar','gratis');
  await expect(page.locator('#sort-label')).toHaveText('Entrega grátis primeiro');
  for(const width of [320,360,390,430,768,1366]){
   await page.setViewportSize({width,height:844});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  await page.click('[data-filter=abertas]');
  await expect(card).toHaveCount(0);
  await page.click('#clear-search');
  await expect(card).toBeVisible();
  await expect(page.locator('#ordenar')).toHaveValue('relevancia');
  await page.click('.bottom [data-view=pedidos]');
  await page.click('.bottom [data-view=perfil]');
  await expect(page).toHaveURL(/aba=perfil/);
  await page.goBack();
  await expect(page.locator('#view-pedidos')).toBeVisible();
  await page.reload();
  await expect(page.locator('#view-pedidos')).toBeVisible();
 } finally {await context.close();}
});

test('Delivery: mapa acompanha GPS, respeita a fila e encerra no destino',async({browser})=>{
  expect(process.env.FIREBASE_DATABASE_EMULATOR_HOST).toMatch(/^127\.0\.0\.1:/);
  const app=admin.initializeApp({projectId,databaseURL:'https://'+projectId+'-default-rtdb.firebaseio.com'},'map-test');
  const ctx=await isolatedContext(browser);
  try{
    const token='c'.repeat(64),expiresAt=Date.now()+120000;
    const ref=app.database().ref('publicTracking/'+token);
    const point={lat:-19.82,lng:-40.27,updatedAt:Date.now()};
    await ref.set({status:'run',orderCode:'TEST',phase:'to-delivery',location:point,revoked:false,expiresAt});
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base+'loja/vitrine/');
    const order={code:'A',delivery:{status:'run',picked:true,orderCode:'TEST',trackingExpiresAt:expiresAt,
      trackingUrl:'https://www.expressentregas.com.br/rastreio/#track='+token}};
    await page.evaluate(()=>{
      const el=document.createElement('section');
      el.className='journey'; el.id='test-trip';
      document.body.prepend(el);
    });
    const render=()=>page.evaluate(o=>window.DeliveryJourney.render(document.querySelector('#test-trip'),o),order);
    await render();
    const canvas=page.locator('#test-trip .trip-canvas');
    await expect(canvas).toBeVisible();
    await expect(canvas).toContainText('Motoboy');
    await ref.update({location:{...point,lng:-40.271,updatedAt:Date.now()+1}});
    const path=canvas.locator('path[stroke="#d94600"]');
    await expect(path).toHaveAttribute('d',/L/);
    await render();
    await expect(path).toHaveAttribute('d',/L/);
    for(const width of [320,360,390,430,768,1366]){
      await page.setViewportSize({width,height:820});
      expect(await canvas.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1)).toBe(true);
    }
    await ref.update({phase:'queued',location:null});
    await expect(canvas).toBeHidden();
    await ref.update({phase:'to-delivery',location:point});
    await expect(canvas).toBeVisible();
    await ref.update({status:'done',phase:'done',location:null});
    await expect(page.locator('.trip-live')).toHaveCount(0);
    expect(errors).toEqual([]);
  }finally{await ctx.close();await app.delete();}
});

test('Vitrine: histórico recente, classificação por nota e rodapé compacto',async({browser})=>{
 const context=await isolatedContext(browser);
 try{
  const page=await context.newPage();
  await page.addInitScript(()=>localStorage.setItem('express-delivery-ultimas','["b","a","b","inativa"]'));
  await page.route('http://127.0.0.1:5001/demo-express-entregas-browser/southamerica-east1/shop',route=>{
   const {action}=route.request().postDataJSON().data;
   const stores=['a','b','c'].map((slug,i)=>({slug,name:'Loja '+slug,link:'/loja/?loja='+slug,
    productCount:1,rating:i?{count:i,average:4.8}:null}));
   const result=action==='marketplace'?{stores}:action==='getStorefront'?{products:[]}:{areas:[]};
   return route.fulfill({json:{result},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto(base+'loja/vitrine/');
  await expect(page.locator('#ultimas-sec')).toBeVisible();
  await expect(page.locator('#ultimas')).toBeHidden();
  await page.click('#ultimas-sec summary');
  await expect(page.locator('#ultimas strong')).toHaveText(['Loja b','Loja a']);
  await expect(page.locator('#categorias,#top')).toHaveCount(0);
  await expect(page.locator('.site-footer details p').first()).toBeHidden();
  await expect(page.locator('#merchant-invite')).toBeVisible();
  for(const width of [320,360,390,430,768,1366]){
   await page.setViewportSize({width,height:844});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  page.once('dialog',d=>d.accept());
  await page.click('#clear-recent');
  await expect(page.locator('#ultimas-sec')).toBeHidden();
  await page.selectOption('#ordenar','avaliacao');
  await expect(page.locator('#lista h3')).toHaveText(['Loja c','Loja b','Loja a']);
  await expect(page.locator('#merchant-invite')).toBeHidden();
 }finally{await context.close();}
});

test('Admin: revisão do teste vincula ao prazo anterior com confirmação',async({browser})=>{
 test.setTimeout(120000);
 const app=admin.initializeApp({projectId,databaseURL:'https://'+projectId+'-default-rtdb.firebaseio.com'},'trial-review');
 const db=app.database();
 const stamp=Date.now();
 const prevUid='trial-prev-'+stamp, uid='trial-new-'+stamp, distinctUid='trial-distinct-'+stamp;
 const start=stamp-25*86400000, trialEnd=stamp+5*86400000;
 const ctx=await isolatedContext(browser);
 try{
  const email='admin-trial-'+stamp+'@example.test';
  const manager=await app.auth().createUser({email,password});
  await app.auth().setCustomUserClaims(manager.uid,{admin:true});
  const store=(slug,name,extra={})=>({slug,name,cityId:'aracruz',city:'Aracruz',
   approvalStatus:'approved',paused:false,hours:{},areas:[SEDE],
   pickupAddress:'Rua de Teste, 10',createdAt:start,updatedAt:stamp,...extra});
  await db.ref().update({
   ['profiles/stores/'+prevUid]:{name:'Loja Anterior QA',accessStatus:'approved',city:'Aracruz'},
   ['profiles/stores/'+uid]:{name:'Loja Anterior QA',accessStatus:'approved',city:'Aracruz'},
   ['profiles/stores/'+distinctUid]:{name:'Loja Distinta QA',accessStatus:'approved',city:'Aracruz'},
   ['storefronts/'+prevUid]:store('anterior-'+stamp,'Loja Anterior QA',
     {commercialTrial:{start,trialEnd}}),
   // Recadastro (outra conta, outro endereço, sem identidade confiável):
   // aprovado, mas SEM novo teste — elegibilidade pendente de revisão.
   ['storefronts/'+uid]:store('recadastro-'+stamp,'Loja Anterior QA',
     {commercialTrialReview:'sem-identidade-confiavel'}),
   ['storefronts/'+distinctUid]:store('distinta-'+stamp,'Loja Distinta QA',
     {commercialTrialReview:'sem-identidade-confiavel'}),
   ['shopSlugs/anterior-'+stamp]:prevUid,
   ['shopSlugs/recadastro-'+stamp]:uid,
   ['shopSlugs/distinta-'+stamp]:distinctUid,
   ['shopSubscriptions/trialReviews/'+uid]:{status:'pending',
     reasonCode:'sem-identidade-confiavel',version:1,createdAt:stamp,updatedAt:stamp,
     previousUids:[]},
   ['shopSubscriptions/trialReviews/'+distinctUid]:{status:'pending',
     reasonCode:'sem-identidade-confiavel',version:1,createdAt:stamp,updatedAt:stamp,
     previousUids:[]},
  });
  const page=await ctx.newPage();
  await page.goto(base+'admin/#planos');
  await page.fill('#email',email);
  await page.fill('#password',password);
  await page.click('#login-form button[type=submit]');
  const frame=page.frameLocator('#embed');
  await expect(frame.locator('text=Testes de 30 dias a revisar')).toBeVisible({timeout:20000});
  // 4.0.6: dashboard comercial consolidado e fila de atenção no painel real
  await expect(frame.locator('text=Precisa de atenção')).toBeVisible();
  await expect(frame.locator('text=Testes gratuitos')).toBeVisible();
  await expect(frame.locator('text=Taxa semanal R$ 1,00')).toBeVisible();
  // Antes da decisão: recadastro sem período de teste no banco.
  expect((await db.ref('storefronts/'+uid+'/commercialTrial').get()).val()).toBeNull();
  await frame.locator('[data-shop="'+uid+'"]').click();
  const box=frame.locator('#trial-review');
  await expect(box).toContainText('sem identidade confiável');
  await expect(box).toContainText('sem período de teste registrado');
  await expect(box).toContainText('Vincular cadastro anterior');
  await expect(box).toContainText('Primeiro cadastro');
  await expect(box).toContainText('não transfere propriedade');
  await box.locator('#trial-search').fill('Loja Anterior QA');
  await box.locator('[data-trial-search]').click();
  await box.locator('[name=trial-previous][value="'+prevUid+'"]').check();
  await box.locator('[name=trial-decision][value=link]').check();
  await box.locator('#trial-reason').fill('Mesmo estabelecimento conferido no emulador');
  await box.locator('[data-trial-confirm]').click();
  const confirmation=box.locator('#trial-confirmation');
  await expect(confirmation).toContainText('Confirmar decisão');
  await expect(confirmation).toContainText('Cadastro anterior');
  await expect(confirmation).toContainText('(vigente)');
  await expect(confirmation).toContainText('sem novo período');
  await page.setViewportSize({width:390,height:900});
  await page.screenshot({path:test.info().outputPath('revisao-teste-confirmacao-celular.png'),fullPage:true});
  await page.setViewportSize({width:1366,height:900});
  await page.screenshot({path:test.info().outputPath('revisao-teste-confirmacao-notebook.png'),fullPage:true});
  await confirmation.locator('[data-trial-save]').click();
  await expect(frame.locator('#trial-review')).toContainText('conferência manual',{timeout:20000});
  const saved=(await db.ref('storefronts/'+uid+'/commercialTrial').get()).val();
  expect(saved.start).toBe(start);
  expect(saved.trialEnd).toBe(trialEnd);
  const review=(await db.ref('shopSubscriptions/trialReviews/'+uid).get()).val();
  expect(review).toMatchObject({status:'linked',previousUid:prevUid,
    decidedBy:manager.uid,trialStart:start,trialEnd});
  // 4.0.2: prorrogação administrativa pelo painel, com confirmação.
  const extendBox=frame.locator('#trial-extend');
  await expect(extendBox).toContainText('Prorrogar teste gratuito');
  await extendBox.locator('#extend-days').fill('7');
  await extendBox.locator('#extend-reason').fill('Mais tempo combinado no emulador');
  await extendBox.locator('[data-extend-confirm]').click();
  await expect(extendBox.locator('#extend-confirmation')).toContainText('Confirmar prorrogação');
  await page.screenshot({path:test.info().outputPath('prorrogacao-teste-confirmacao.png'),fullPage:true});
  await extendBox.locator('[data-extend-save]').click();
  await expect.poll(async()=>(await db.ref('storefronts/'+uid+'/commercialTrial').get()).val()?.trialEnd,
    {timeout:20000}).toBe(trialEnd+7*86400000);
  const extended=(await db.ref('storefronts/'+uid+'/commercialTrial').get()).val();
  expect(extended.start).toBe(start);
  expect(extended.trialEnd).toBe(trialEnd+7*86400000);
  // Loja legítima e distinta: "Primeiro cadastro" concede 30 dias da decisão.
  await frame.locator('[data-shop="'+distinctUid+'"]').first().click();
  const distinctBox=frame.locator('#trial-review');
  await expect(distinctBox).toContainText('sem período de teste registrado');
  await distinctBox.locator('[name=trial-decision][value=distinct]').check();
  await distinctBox.locator('#trial-reason').fill('Primeiro cadastro conferido no emulador');
  await distinctBox.locator('[data-trial-confirm]').click();
  await expect(distinctBox.locator('#trial-confirmation'))
    .toContainText('30 dias a partir da confirmação');
  const distinctBefore=Date.now();
  await distinctBox.locator('[data-trial-save]').click();
  await expect.poll(async()=>(await db.ref('storefronts/'+distinctUid+'/commercialTrial').get()).val()?.trialEnd,
    {timeout:20000}).toBeGreaterThanOrEqual(distinctBefore+30*86400000-60000);
  const distinctTrial=(await db.ref('storefronts/'+distinctUid+'/commercialTrial').get()).val();
  expect(distinctTrial.trialEnd-distinctTrial.start).toBe(30*86400000);
  console.log('trial-distinct-evidence',JSON.stringify(distinctTrial));
  console.log('trial-extension-evidence',JSON.stringify({trialEnd,extendedEnd:extended.trialEnd}));
  console.log('trial-review-evidence',JSON.stringify({start,trialEnd,
    startBr:new Date(start).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),
    trialEndBr:new Date(trialEnd).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}));
 }finally{
  await ctx.close();
  const history=(await db.ref('shopSubscriptions/history').get()).val()||{};
  const eligibility=(await db.ref('shopSubscriptions/trialEligibility').get()).val()||{};
  const cleanup={['profiles/stores/'+prevUid]:null,['profiles/stores/'+uid]:null,
   ['profiles/stores/'+distinctUid]:null,
   ['storefronts/'+prevUid]:null,['storefronts/'+uid]:null,
   ['storefronts/'+distinctUid]:null,
   ['shopSlugs/anterior-'+stamp]:null,['shopSlugs/recadastro-'+stamp]:null,
   ['shopSlugs/distinta-'+stamp]:null,
   ['shopSubscriptions/trialReviews/'+uid]:null,
   ['shopSubscriptions/trialReviews/'+distinctUid]:null};
  for(const [id,h] of Object.entries(history)) if(h.uid===uid||h.uid===distinctUid) cleanup['shopSubscriptions/history/'+id]=null;
  const extensions=(await db.ref('shopSubscriptions/trialExtensions').get()).val()||{};
  for(const [id,e] of Object.entries(extensions)) if(e.uid===uid) cleanup['shopSubscriptions/trialExtensions/'+id]=null;
  for(const [id,r] of Object.entries(eligibility))
   if(r?.storeUids?.[uid]||r?.storeUids?.[prevUid]||r?.storeUids?.[distinctUid]) cleanup['shopSubscriptions/trialEligibility/'+id]=null;
  await db.ref().update(cleanup);
  await app.delete();
 }
});
