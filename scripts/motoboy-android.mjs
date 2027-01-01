// Executar em uma árvore de build isolada, após cap sync android.
import {readFile,writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
const release=JSON.parse(readFileSync('release.json','utf8')); const [va,vb,vc]=release.version.split('.').map(Number); const versionCode=va*1000000+vb*1000+vc;
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const id='com.fmrpbr.express.motoboy';
const name='Express Motoboy';
function replace(source,from,to){
  assert.equal(source.split(from).length,2,'Base Android mudou: '+from.slice(0,55));
  return source.replace(from,()=>to);
}
export function courierPage(html){
  for(const [from,to] of [
    ['window.__expressLoginRole = window.__expressLoginRole || "store";','window.__expressLoginRole = "courier";'],
    ['window.__expressLoginRole = r;', 'r = "courier"; window.__expressLoginRole = r;'],
    ['currentLoginRole = r;', 'r = "courier"; currentLoginRole = r;'],
    ['const registrationRole = currentLoginRole;', 'const registrationRole = "courier";'],
    ["var selected = new URLSearchParams(window.location.search).get('cadastro');",
     "window.__expressUI.selectLoginRole('courier'); var selected = new URLSearchParams(window.location.search).get('cadastro');"],
    ["selected === 'lojista' ? 'store' : selected === 'motoboy'", "selected === 'motoboy'"],
    ['if (storeSnap.exists()) {\n          sessionRole = "store";\n          sessionProfile = storeSnap.val();\n        } else if (courierSnap.exists()) {','if (courierSnap.exists()) {'],
    ['Esta conta não tem cadastro de lojista nem de motoboy no Express Entregas. Se você é cliente, use o Express Delivery (www.expressentregas.com.br). Se é lojista ou motoboy, abra Criar Conta e informe os mesmos dados para concluir.', 'Use uma conta de motoboy ou crie seu cadastro de entregador.'],
    ['      currentUser = user;\n      leavingPushSession = false;',`      if(sessionRole !== "courier") {
        await signOut(auth);
        throw new Error("Este aplicativo é exclusivo para motoboys.");
      }
      currentUser = user;
      leavingPushSession = false;`],
    ['Express <span>Entregas</span>', 'Express <span>Motoboy</span>'],
    ['Sua cidade.<span>Mais conectada.</span>', 'Suas corridas.<span>Em um só lugar.</span>'],
    ['<h2 id="login-heading">Entre na sua conta</h2>', '<h2 id="login-heading">Express Motoboy</h2>'],
    ['registering ? "Crie sua conta" : "Entre na sua conta"', 'registering ? "Cadastro de motoboy" : "Express Motoboy"'],
    ['Escolha seu perfil para começar.', 'Informe seus dados e os do veículo.'],
    ['<b>Express Entregas</b><small>Lojista ↔ Motoboy</small>', '<b>Express Motoboy</b><small>Corridas</small>'],
    ['\n</head>',`<style>#login-screen .login-shortcuts{grid-template-columns:repeat(2,minmax(0,1fr))} [data-express-install],#login-role-tabs,#admin-entry-button,.login-shortcuts>a[href$="/download/"]{display:none!important}</style></head>`]
  ])html=replace(html,from,to);
  html=html.replace(/<div class="login-account">\s*<span>Entregas e Delivery juntos\?<\/span>[^]*?<\/div>/,"")
    .replace(/<a [^>]*href="[^"]+\/ajuda\/lojista\/cadastro-acesso\/"[^>]*>[^<]*<\/a>/,"");
  assert(!html.includes("Central do lojista</a>"));
  return html.replaceAll(/Versão [0-9.]+(?: Beta)?/g,"Versão "+release.version).replace(/const APP_VERSION="[0-9.]+";/,'const APP_VERSION="'+release.version+'";');
}
async function prepare(){
  const base='android/app/';
  const read=p=>readFile(base+p,'utf8');
  const google=JSON.parse(await read('google-services.json'));
  assert.equal(google.project_info.project_id,'express-entregas-2-testes');
  assert(google.client.some(x=>x.client_info.android_client_info.package_name===id));
  const assets='src/main/assets/';
  const config=JSON.parse(await read(assets+'capacitor.config.json'));
  const page=courierPage(await readFile('www/index.html','utf8'));
  const gradle=replace((await read('build.gradle')).replace('applicationId "'+id+'"','applicationId "com.fmrpbr.express.v2"'),'applicationId "com.fmrpbr.express.v2"','applicationId "'+id+'"')
    .replace(/versionName "[^"]+"/,'versionName "'+release.version+'"').replace(/versionCode \d+/,'versionCode '+versionCode);
  const strings='src/main/res/values/strings.xml';
  const labels=(await read(strings)).replaceAll('>Express<','>'+name+'<').replaceAll('com.fmrpbr.express.v2',id);
  assert(labels.includes('name="app_name">'+name+'<'));
  for (const [file,value] of [['build.gradle',gradle],[strings,labels],[assets+'public/index.html',page],
    [assets+'capacitor.config.json',JSON.stringify({...config,appId:id,appName:name})]]) await writeFile(base+file,value);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await prepare();
