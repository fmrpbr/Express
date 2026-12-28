const {test,expect}=require('@playwright/test');
const admin=require('../../functions/node_modules/firebase-admin');
let app,db;
const {createPendingStore,assertEmulators}=require('./session.cjs');
test.beforeAll(async()=>{assertEmulators();app=admin.initializeApp({projectId:'demo-express-entregas-browser',databaseURL:'https://demo-express-entregas-browser-default-rtdb.firebaseio.com'},'notice-test');db=app.database();});
test.afterAll(async()=>app.delete());
test('visão geral compacta, avisos com prazo, substituição e histórico sem alterar APK',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await createPendingStore(page,app,'notices-'+Date.now()+'@example.test','Loja Avisos');
  await expect(page.locator('.dashboard-section')).toHaveCount(0);
  await expect(page.locator('[data-open-sheet][data-sheet-mode=delivery]').first()).toBeVisible();
  const menu=page.locator('[data-store-menu-anchor]');
  await expect(menu).toBeVisible();await expect(page.locator('#store-menu')).toBeHidden();
  const now=Date.now();await page.clock.setFixedTime(new Date(now));
  await db.ref('systemNotices').set({
    rain_active_old:{title:'TAXA DIA DE CHUVA ATIVADA',body:'ANTERIOR',createdAt:now-120000,expiresAt:now+86400000},
    rain_active_new:{title:'Taxa de chuva desativada',body:'ATUAL',createdAt:now-60000,expiresAt:now+86400000},
    tariff_active_old:{title:'Tabela de entrega atualizada',body:'NOVOS VALORES',createdAt:now-300000,expiresAt:now+86400000}
  });
  await expect(page.locator('[data-browser-notice]')).toHaveCount(1);
  await expect(page.locator('[data-browser-notice]')).toContainText('Taxa de chuva desativada');
  await expect(page.locator('#hero-alert-track')).toContainText('Tabela de entrega atualizada');
  await expect(page.locator('#hero-alert-track')).not.toContainText('TAXA DIA DE CHUVA ATIVADA');
  await menu.click();
  await expect(page.locator('#store-menu')).toBeVisible();
  await page.locator('#store-menu [data-nav=tariffs]').click();
  await expect(page.locator('#content')).toContainText('Taxa de chuva');
  await page.locator('.store-nav-mobile [data-nav=dashboard]').click();
  await expect(page.locator('.store-dashboard')).toBeVisible();
  await menu.click();await expect(page.locator('#store-menu [data-nav=tariffs]')).toBeVisible();
  await page.locator('#store-menu').getByRole('button',{name:'Fechar'}).click();
  await page.clock.setFixedTime(new Date(now+121000));
  await expect(page.locator('[data-browser-notice]')).toHaveCount(0,{timeout:5000});
  await expect(page.locator('#hero-alert-track')).toContainText('Taxa de chuva desativada');
  await page.clock.setFixedTime(new Date(now+4*60*60*1000));
  await expect(page.locator('#hero-alert-track')).not.toContainText('Taxa de chuva desativada',{timeout:5000});
  await menu.click();await page.locator('#store-menu [data-nav=alerts]').click();
  const history=page.locator('#store-alert-system-history');await history.locator('summary').click();
  await expect(history).toContainText('TAXA DIA DE CHUVA ATIVADA');
  await expect(history).toContainText('Substituído ou encerrado');
  await page.screenshot({path:'test-results/browser-notices-history.png',fullPage:true});
  expect(errors).toEqual([]);
});
