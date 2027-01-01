const {expect}=require('@playwright/test');
const base='http://127.0.0.1:8080/';
const password='test-password-123';
// Estes testes validam a operação do lojista, não o formulário de pré-cadastro.
// Criar um perfil pendente fictício só nos emuladores evita acoplar os cenários
// de pedidos e avisos à evolução dos campos e termos do cadastro.
async function login(page,email,pending=false){
 await page.goto(base+'entrar/');
 await expect(page.getByRole('heading',{name:'Central do lojista'})).toBeVisible();
 await page.locator('#central-email').fill(email);
 await page.locator('#central-password').fill(password);
 await page.locator('#central-login-submit').click();
 const card=page.locator('#central-cards a.area').filter({hasText:'Express Entregas'});
 await expect(card).toContainText(pending?'Aguardando aprovação da Express':'Ativo');
 await expect(page.locator('#central-cards a.area').filter({hasText:'Express Delivery'})).toBeVisible();
 await card.click();
 await expect(page).toHaveURL(base+'entregas/');
 await expect(page.locator('#login-screen')).toBeHidden();
}
function assertEmulators(){
 if(!process.env.FIREBASE_AUTH_EMULATOR_HOST||!process.env.FIREBASE_DATABASE_EMULATOR_HOST)
   throw Error('Os testes só podem executar nos emuladores.');
}
async function createPendingStore(page,app,email,name='Loja Teste'){
 assertEmulators();
 if(app.options.projectId!=='demo-express-entregas-browser')throw Error('Projeto demo obrigatório.');
 const user=await app.auth().createUser({email,password});
 const profile=app.database().ref('profiles/stores/'+user.uid);
 await profile.set({name,email,phone:'5527999999999',cityId:'aracruz',city:'Aracruz',cityMemberships:{aracruz:'pending'},created:Date.now(),accessStatus:'pending',responsibleName:'Responsável Teste',street:'RUA DA LOJA',number:'1',neighborhood:'CENTRO',address:'RUA DA LOJA, 1, CENTRO'});
 await login(page,email,true);
 const pending=page.locator('#registration-review');
 await expect(pending).toBeVisible();
 await expect(pending.getByRole('heading',{name:'Cadastro aguardando aprovação'})).toBeVisible();
 await expect(page.locator('#account-status-title')).toHaveText('Cadastro aguardando aprovação');
 await profile.update({accessStatus:'approved','cityMemberships/aracruz':'approved'});
 await expect(pending).toBeHidden();
 await expect(page.locator('#account-status')).toBeHidden();
 await expect(page.locator('.store-dashboard')).toBeVisible();
 return user.uid;
}
module.exports={login,createPendingStore,assertEmulators};
