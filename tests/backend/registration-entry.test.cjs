const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync('www/index.html','utf8');
const source=html.match(/<script id="registration-entry">([\s\S]*?)<\/script>/)[1];
function entry(search){
 const state={profile:'store',mode:'login',extra:{style:{display:'none'}},notes:[],authenticatedUid:'existing-user'};
 const window={location:{search},__expressUI:{selectLoginRole:p=>state.profile=p,setAuthTab:m=>{state.mode=m;state.extra.style.display=m==='register'?'grid':'none';}}};
 const document={getElementById:id=>id==='field-extra'?state.extra:id==='auth-form'?{before:note=>state.notes.push(note)}:null,createElement:()=>({})};
 vm.runInNewContext(source,{window,document,URLSearchParams});return state;
}
test('link de lojista abre pré-cadastro existente e informa aprovação',()=>{const s=entry('?cadastro=lojista');assert.equal(s.profile,'store');assert.equal(s.mode,'register');assert.equal(s.extra.style.display,'grid');assert.match(s.notes[0].textContent,/Cadastro de lojista.*aprovação do administrador/);});
test('link de motoboy seleciona perfil antes do carregamento do módulo Firebase',()=>{const s=entry('?cadastro=motoboy');assert.equal(s.profile,'courier');assert.equal(s.mode,'register');assert.equal(s.extra.style.display,'grid');assert.equal(s.notes[0].id,'registration-entry-note');assert.match(s.notes[0].textContent,/Cadastro de motoboy.*foto é obrigatória para aprovação/);});
test('acesso comum e parâmetros inválidos preservam o login padrão',()=>{for(const q of ['', '?cadastro=admin','?cadastro=motoboyX','?cadastro=','?cadastro=%3Cscript%3E']){const s=entry(q);assert.equal(s.profile,'store');assert.equal(s.mode,'login');assert.equal(s.notes.length,0);assert.equal(s.extra.style.display,'none');}});
test('links não encerram a sessão existente nem preenchem dados vindos da URL',()=>{const s=entry('?cadastro=motoboy&email=someone@example.test&admin=true');assert.equal(s.authenticatedUid,'existing-user');assert.equal(s.notes.length,1);assert.ok(!s.notes[0].textContent.includes('someone'));});
test('checkbox de aceite tem tamanho fixo e não herda o input largo do login',()=>{
 const css=fs.readFileSync('www/legal.css','utf8');
 assert.match(css,/#login-screen \.login-form \.legal-check input\[type="checkbox"\][^{]*\{[^}]*width: 20px; height: 20px; min-height: 0;/);
 assert.match(css,/\.legal-check \{[^}]*grid-column: 1 \/ -1;/);
 assert.match(css,/\.legal-check\[hidden\] \{ display: none; \}/);
});
test('aviso azul acompanha a alternância lojista/motoboy',()=>{
 assert.match(html,/function selectLoginRoleLocal\(r\)\{[\s\S]*?updateRegistrationNote\(\);\s*updateRegistrationFields\(\);/);
 assert.match(html,/function updateRegistrationNote\(\)\{[\s\S]*?window\.__expressLoginRole === 'courier'[\s\S]*?Cadastro de motoboy:[\s\S]*?Cadastro de lojista:/);
 assert.match(html,/function setAuthTabLocal\(mode\)\{[\s\S]*?updateRegistrationNote\(\);/);
});
test('conta de cliente não entra no app Entregas e é direcionada ao Delivery',()=>{
 assert.match(html,/tryCustomerAccount\(email, password\)/);
 assert.match(html,/Esta é uma conta de cliente\. Ela não entra no aplicativo do motoboy/);
 assert.match(html,/Abrir o Express Delivery/);
 assert.match(html,/expressentregas\.com\.br\/\?aba=pedidos/);
 assert.match(html,/não tem cadastro de lojista nem de motoboy/);
});

test('versão unificada e app sem acesso administrativo separado',()=>{
 const release=JSON.parse(fs.readFileSync('release.json','utf8'));
 assert.equal(release.version,'2.2.1'); assert.equal(release.display_version,'2.2.1');
 assert.match(html,/const APP_VERSION="2\.2\.1";/); assert.match(html,/Versão 2\.2\.1/);
 assert.doesNotMatch(html,/2\.2 Beta/);
 assert.match(html,/html\.native-app #admin-entry-button\{display:none!important\}/);
 assert.match(html,/id="login-role-tabs"[^>]*hidden/);
 const dl=fs.readFileSync('www/download/index.html','utf8');
 assert.match(dl,/versão 2\.2\.1/); assert.match(dl,/APK anterior 2\.0\.16/);
});
