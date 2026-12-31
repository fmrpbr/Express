const {test, expect} = require('@playwright/test');
const admin = require('../../functions/node_modules/firebase-admin');
const {assertEmulators} = require('./session.cjs');
const base = 'http://127.0.0.1:8080/';
const projectId = 'demo-express-entregas-browser';

for (const role of ['admin', 'manager', 'client']) {
  test('Hub e permissões de ' + role, async ({page, context}) => {
    assertEmulators();
    const app = admin.initializeApp({
      projectId, databaseURL: 'https://demo-express-entregas-browser-default-rtdb.firebaseio.com'
    }, 'hub-' + role);
    try {
      const email = role + Date.now() + '@example.org';
      const password = 'local-hub-only';
      const user = await app.auth().createUser({email, password});
      if (role === 'admin') {
        await app.auth().setCustomUserClaims(user.uid, {admin:true});
        const now = Date.now();
        const period = new Date(now - 10800000).toISOString().slice(0,7);
        await app.database().ref().update({
          'storefronts/hubLocal': {name:'Loja emulada'},
          'shopSubscriptions/stores/hubLocal': {planId:'local',plan:{name:'Plano local',cents:3290},discount:0,trialEnd:1},
          ['shopSubscriptions/records/'+period+'/hubLocal']: {received:1300,expected:3290,due:1},
          'profiles/couriers/hubLocal': {name:'Equipe local',accessStatus:'approved'},
          'courierPresence/hubLocal': {availableForWork:true},
          'courierConnections/hubLocal/browser': {lastSeen:now},
          'orders/hubLocal': {created:now,requestedAt:now-1000000,status:'open',storeId:'hubLocal',storeName:'Loja emulada'}
        });
      }
      if (role === 'manager') await app.database().ref('cityManagers/'+user.uid+'/aracruz').set(true);
      await context.grantPermissions(['clipboard-read','clipboard-write'], {origin:new URL(base).origin});
      await page.goto(base+'admin/#links');
      await expect(page.locator('#app')).toBeHidden();
      await page.fill('#email',email);
      await page.fill('#password',password);
      await page.click('#login-form button[type=submit]');
      if (role === 'client') {
        await expect(page.locator('#login-feedback')).toContainText('não possui permissão');
        await expect(page.locator('#app')).toBeHidden();
        return;
      }
      await expect(page.locator('#section-title')).toHaveText('Hub de links');
      for (const width of [320,360,390,430,768,1366]) {
        await page.setViewportSize({width,height:768});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      }
      await page.selectOption('#audience',{label:'Gestão'});
      await expect(page.locator('.links a:visible').filter({hasText:'Lojas Delivery'})).toHaveCount(role==='admin'?1:0);
      await page.selectOption('#audience',{label:'Clientes'});
      await page.fill('#find-link','encontrar');
      await expect(page.locator('[data-copy]:visible')).toHaveCount(1);
      await page.click('[data-copy]:visible');
      await expect(page.locator('#link-status')).toHaveText('Link copiado');
      expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(base+'loja/vitrine/');
      await page.click('[data-section=suporte]');
      await expect(page.locator('#embed')).toHaveAttribute('src',role==='admin'?/admin=atendimento/:/adminEmbed=support/);
      if (role==='admin') {
        await page.click('[data-section=visao]');
        await expect(page.locator('.shortcuts')).toContainText('Revisar lojas');
        await expect(page.locator('.cards .card')).toHaveCount(6);
        await expect(page.locator('.priorities')).toContainText('15 minutos');
        await expect(page.locator('.priorities .metrics strong').nth(1)).toHaveText('1');
        await page.locator('.priorities summary').click();
        await expect(page.locator('.priorities table')).toContainText('Loja emulada');
        await page.locator('.shortcuts summary').click({timeout:10000});
        const row = page.locator('.shortcuts tbody tr').filter({hasText:'Plano local'});
        await expect(row).toContainText('13,00');
        await expect(row).toContainText('32,90');
        for (const width of [320,360,390,430,768,1366]) {
          await page.setViewportSize({width,height:768});
          expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
          expect(await page.locator('#native details').evaluateAll(nodes =>
            nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
          if (width === 390) await page.screenshot({path:test.info().outputPath("visao-mobile.png"),fullPage:true});
        }
        await page.screenshot({path:test.info().outputPath("visao-geral.png"),fullPage:true});
        await page.locator('.priorities button').first().click();
        await expect(page.locator('#section-title')).toHaveText('Pedidos e corridas');
      }
    } finally {
      await app.delete();
    }
  });
}
