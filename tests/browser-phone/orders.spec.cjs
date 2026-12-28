const {test,expect}=require('@playwright/test');
const admin=require('../../functions/node_modules/firebase-admin');
let app,db;
const {login:loginSession,createPendingStore,assertEmulators}=require('./session.cjs');
test.beforeAll(async()=>{assertEmulators();app=admin.initializeApp({projectId:'demo-express-entregas-browser',databaseURL:'https://demo-express-entregas-browser-default-rtdb.firebaseio.com'},'phone-test');db=app.database();await db.ref().set(null);});
test.afterAll(async()=>app.delete());
async function login(page,email){return createPendingStore(page,app,email);}
async function open(page){await page.evaluate(()=>window.__express.openSheet());await expect(page.locator('#phone-customer-panel')).toBeVisible();}
async function lookup(page,phone){await page.locator('#inp-phone').fill(phone);await expect(page.locator('[data-phone-status]')).toContainText(/Cliente novo|Cliente encontrado/);}
async function fill(page,street='Rua Primeira'){
 await page.locator('#inp-client').fill('Cliente João');await page.locator('#inp-street').fill(street);await page.locator('#inp-number').fill('25');await page.locator('#input-neighborhood').fill('Centro');await page.locator('#quote-city').fill('Aracruz');
}
async function summary(page){
 const next=page.locator('[data-order-next]');if(await next.isVisible())await next.click();
 await page.locator('#btn-submit-order').click();
 const dialog=page.getByRole('dialog',{name:'Confira o resumo do pedido'});await expect(dialog).toBeVisible();return dialog;
}
async function confirm(page,dialog){await dialog.getByRole('button',{name:'Confirmar e enviar pedido'}).click();await expect(page.locator('#order-sheet-overlay')).not.toHaveClass(/active/);}
async function send(page){await confirm(page,await summary(page));}
test('cliente novo, confirmação obrigatória, persistência em outro aparelho e alterações temporárias/permanentes',async({browser})=>{
 const context=await browser.newContext({viewport:{width:393,height:852}});const page=await context.newPage();const email='phone-'+Date.now()+'@example.test';const uid=await login(page,email);
 await open(page);await lookup(page,'(27) 99888-7766');await expect(page.locator('[data-phone-status]')).toContainText('Cliente novo');await fill(page);
 const dialog=await summary(page);await expect(dialog).toContainText(/RUA PRIMEIRA/i);await expect(page.locator('#order-sheet-overlay')).toHaveClass(/active/);expect((await db.ref('orders').get()).exists()).toBe(false);
 await confirm(page,dialog);
 await expect.poll(async()=>(await db.ref('storeCustomers/'+uid+'/5527998887766').get()).val()?.street).toBe('RUA PRIMEIRA');
 const c2=await browser.newContext({viewport:{width:393,height:852}});const second=await c2.newPage();await loginSession(second,email);await expect(second.locator('.store-dashboard')).toBeVisible();
 await open(second);await lookup(second,'+55 27 99888-7766');await expect(second.locator('[data-phone-summary]')).toContainText('RUA PRIMEIRA');await second.screenshot({path:'test-results/phone-customer-confirm.png',fullPage:true});await send(second);
 await open(second);await lookup(second,'27998887766');await second.locator('[data-phone-edit]').click();await expect(second.locator('[data-phone-save]')).not.toBeChecked();await second.locator('#inp-street').fill('Rua Trabalho');await send(second);
 expect((await db.ref('storeCustomers/'+uid+'/5527998887766').get()).val().street).toBe('RUA PRIMEIRA');
 await open(second);await lookup(second,'27998887766');await second.locator('[data-phone-edit]').click();await second.locator('#inp-street').fill('Rua Nova');await second.locator('[data-phone-save]').check();await send(second);
 expect((await db.ref('storeCustomers/'+uid+'/5527998887766').get()).val().street).toBe('RUA NOVA');
 await open(second);await lookup(second,'27998887766');await second.locator('#inp-phone').fill('27991112233');await expect(second.locator('[data-phone-status]')).toContainText('Cliente novo');await expect(second.locator('#inp-street')).toHaveValue('');
 await context.close();await c2.close();
});
test('cotações continuam reduzidas e fonte compartilhada do app contém busca por celular',async({page})=>{
 await login(page,'quotephone-'+Date.now()+'@example.test');
 await page.evaluate(()=>window.__express.openSheet(null,'quote'));await expect(page.locator('#phone-customer-panel')).toBeHidden();await expect(page.locator('#inp-phone')).not.toHaveAttribute('required','');
 await page.goto('http://127.0.0.1:8080/www/');expect(await page.locator('script[src*="order-by-phone"]').count()).toBe(1);
});
test('conflito no cadastro avisa sem duplicar o pedido já enviado',async({page})=>{
 const uid=await login(page,'conflict-'+Date.now()+'@example.test');
 const path='storeCustomers/'+uid+'/5527998887766';
 const customer={phone:'5527998887766',name:'JOAO',street:'RUA ORIGINAL',number:'1',neighborhood:'CENTRO',reference:'',city:'ARACRUZ',zone:'',revision:1,updatedAt:Date.now()};await db.ref(path).set(customer);
 await open(page);await lookup(page,'27998887766');await page.locator('[data-phone-edit]').click();await page.locator('#inp-street').fill('Rua Alterada');await page.locator('[data-phone-save]').check();const dialog=await summary(page);
 await db.ref(path).update({street:'RUA DE OUTRA SESSAO',revision:2});await confirm(page,dialog);
 await expect(page.locator('#toasts')).toContainText('Pedido enviado. O cadastro do cliente não foi atualizado');
 const orders=Object.values((await db.ref('orders').get()).val()||{}).filter(o=>o.storeId===uid);expect(orders.length).toBe(1);expect((await db.ref(path).get()).val().street).toBe('RUA DE OUTRA SESSAO');
});
