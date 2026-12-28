const {test,expect}=require('@playwright/test');
const admin=require('../../functions/node_modules/firebase-admin');
const {SEDE}=require('../../functions/tariffs');
const base='http://127.0.0.1:8080/';
const projectId='demo-express-entregas-browser';
const password='test-password-123';

async function isolatedContext(browser){
 const context=await browser.newContext({viewport:{width:393,height:852},serviceWorkers:'block'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&['8080','5001','9099','9000'].includes(url.port))return route.continue();
  return route.abort('blockedbyclient');
 });
 return context;
}
test('Delivery: exemplo de tarifa, ativação explícita e confirmação de Pix manual só no painel',async({browser})=>{
 test.setTimeout(75000);
 for(const key of ['FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_DATABASE_EMULATOR_HOST'])expect(process.env[key]||'').toMatch(/^(127\.0\.0\.1|localhost):\d+$/);
 const app=admin.initializeApp({projectId,databaseURL:'https://'+projectId+'-default-rtdb.firebaseio.com'},'delivery-manual-pix');
 const db=app.database();
 let merchant,buyer;
 try{
  const email='qa-pix-'+Date.now()+'@example.test',slug='qa-pix-'+Date.now(),name='Loja Pix QA';
  const user=await app.auth().createUser({email,password});const uid=user.uid;
  const now=Date.now();
  await db.ref().update({
   ['profiles/stores/'+uid]:{name,email,phone:'5527900000000',cityId:'aracruz',city:'Aracruz',accessStatus:'approved',cityMemberships:{aracruz:'approved'},created:now,address:'RUA DE TESTE, 1, CENTRO'},
   ['storefronts/'+uid]:{slug,name,description:'Loja de teste local',cityId:'aracruz',city:'Aracruz',approvalStatus:'approved',paused:false,prepMinutes:20,minOrderCents:1000,areas:[SEDE],pickupAddress:'Rua de Teste, 1',pickup:{enabled:true,instructions:'Balcão de teste',minutes:20},paymentConfig:{cash:{enabled:true},pix:{enabled:false},credit:{enabled:false}},createdAt:now,updatedAt:now},
   ['shopSlugs/'+slug]:uid,
   ['catalogs/'+uid]:{categories:{cat1:{name:'Lanches',order:1,active:true}},products:{prod1:{categoryId:'cat1',name:'Produto Pix QA',description:'Produto fictício',priceCents:2500,available:true,order:1}}},
  });
  // Não há token MP (nem teste, nem produção) nesse cenário.
  expect((await db.ref('shopMercadoPago/'+uid).get()).exists()).toBe(false);
  merchant=await isolatedContext(browser);
  const dash=await merchant.newPage();
  await dash.goto(base);
  await dash.locator('#central-email').fill(email);
  await dash.locator('#central-password').fill(password);await dash.locator('#central-login-submit').click();
  await dash.locator('#central-cards a.area').filter({hasText:'Express Delivery'}).click();
  await expect(dash.locator('#dash-title')).toHaveText(name);
  await dash.locator('#dash-nav [data-action=merchant-links]').click();
  await dash.locator('#merchant-links [data-section=pix]').click();
  const fees=dash.getByRole('region',{name:'Taxa de recebimento Pix'});
  await expect(fees).toContainText('0,99%');
  for(const value of ['R$ 107,00','R$ 1,06','R$ 105,94','R$ 98,94'])await expect(fees).toContainText(value);
  await expect(fees.getByRole('link',{name:/Fonte/})).toHaveAttribute('href',/mercadopago\.com\.br/);
  const key=dash.locator('[data-form=manual-pix-key]');
  await expect(key).toBeVisible();
  await key.locator('[name=key]').fill('qa-pix@exemplo.invalid');
  await key.locator('[name=receiverName]').fill('Loja Pix QA');
  await key.locator('[name=city]').fill('Aracruz');
  await key.locator('[name=confirmManualKey]').check();
  await key.getByRole('button',{name:'Confirmar e salvar chave Pix'}).click();
  await expect.poll(async()=>(await db.ref('storefrontPix/'+uid+'/manualReady').get()).val()).toBe(true);
  await expect(dash.getByText(/Chave confirmada:/)).toBeVisible();
  // Apenas salvar a chave não ativa a forma de pagamento.
  expect((await db.ref('storefronts/'+uid+'/paymentConfig/pix/enabled').get()).val()).toBe(false);
  const forms=dash.locator('[data-form=payment-config]');
  await forms.locator('[name=pix-enabled]').check();
  await forms.locator('[name=pix-mode]').selectOption('manual');
  await forms.getByRole('button',{name:'Salvar pagamentos'}).click();
  await expect(dash.getByText('Manual ativo',{exact:true})).toBeVisible();

  buyer=await isolatedContext(browser);const page=await buyer.newPage();
  await page.goto(base+'loja/?loja='+slug);
  await expect(page.locator('#store-name')).toHaveText(name);
  await page.locator('[data-add=prod1]').click();
  await page.locator('#cart-bar').click();
  await page.locator('[data-cart-fulfillment=pickup]').click();
  await page.locator('#cart-continue').click();
  await page.locator('#register-name').fill('Cliente QA Pix');
  await page.locator('#register-phone').fill('(27) 90000-0008');
  await page.locator('#register-accept').click();
  await page.locator('#cart-continue').click();
  await expect(page.locator('#payment-methods')).toContainText('Pix manual');
  await page.locator('#payment-methods input[value=pix]').check();
  await expect(page.locator('#payment-fine')).toContainText('aguarde a conferência da loja');
  await expect.poll(()=>page.evaluate(()=>cartTotals().quoted)).toBe(true);
  await expect(page.locator('#tot-grand')).toHaveText('R$ 25,00');
  await page.locator('#checkout-submit').click();
  await expect(page.locator('#step-pix')).toBeVisible();
  await expect(page.locator('#sheet-title')).toHaveText('Pagar com Pix manual');
  await expect(page.locator('#pix-code')).toHaveValue(/^000201/);
  await expect(page.locator('#pix-fine')).toContainText('não libera o preparo');
  const orders=async()=>Object.values((await db.ref('shopOrders').orderByChild('storeUid').equalTo(uid).get()).val()||{});
  const [order]=await orders();expect(order.status).toBe('awaiting_payment');
  expect(order.payment).toMatchObject({method:'pix',provider:'manual',automatic:false,feeCents:0});
  expect(order.pix.paymentId).toBeUndefined();
  await page.locator('#paid-btn').click();
  await expect(page.locator('#step-track')).toBeVisible();
  await expect(page.locator('#track-message')).toContainText('conferir');
  expect((await orders())[0].status).toBe('awaiting_confirmation');

  await dash.locator('#dash-nav [data-section=pedidos]').click();
  await dash.locator('[data-action=refresh-orders]').click();
  const ticket=dash.locator('[data-ticket="'+order.id+'"]');
  await expect(ticket).toContainText('Pix manual');
  await expect(ticket.locator('[data-order-action=markPreparing]')).toHaveCount(0);
  const confirm=ticket.getByRole('button',{name:'Confirmar recebimento no banco'});
  await expect(confirm).toBeVisible();
  // Simulação explícita de conferência do titular; nenhum dinheiro real.
  dash.once('dialog',async dialog=>{expect(dialog.message()).toMatch(/R\$\s25,00/);await dialog.accept();});
  await confirm.click();
  await expect(ticket.locator('[data-order-action=markPreparing]')).toBeVisible();
  await expect.poll(async()=>(await orders())[0].status).toBe('confirmed');
  expect((await orders())[0].pixConfirmedBy).toBe(uid);
  expect((await db.ref('shopMercadoPago/'+uid).get()).exists()).toBe(false);
 }finally{await buyer?.close();await merchant?.close();await app.delete();}
});
