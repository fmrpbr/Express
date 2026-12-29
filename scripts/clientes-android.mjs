import {readFile,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {androidShell} from "./android-shell.mjs";
const web=await androidShell("com.fmrpbr.express.clientes","Express Clientes");
const site="https://www.expressentregas.com.br";
const read=file=>readFile("www/"+file,"utf8");
function patch(s,a,b){
  assert.equal(s.split(a).length,2,"Revisar integração Clientes: "+a.slice(0,52));
  return s.replace(a,()=>b);
}
const home="/loja/vitrine/index.html";
const delivery=`<a id="client-dispatch" href="/entregas.html">
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
  <path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4"/></svg>
  <span><b>Enviar uma encomenda</b><small>Entrega avulsa com conta aprovada no Express Entregas</small></span>
  <span aria-hidden="true">›</span></a>`;
let market=(await read("loja/vitrine/index.html"))
  .replace('<script defer src="../pwa.js"></script>',"")
  .replace("Express Delivery</strong><small>vitrine da Express Entregas","Express Clientes</strong><small>Delivery e entregas")
  .replace("Peça pelo link, sem baixar aplicativo.","Escolha uma loja ou envie uma encomenda.")
  .replaceAll('href="../../central/"','href="'+site+'/central/"')
  .replaceAll('href="/cadastro/"','href="'+site+'/cadastro/"')
  .replace("</head>",`<style>
  [hidden]{display:none!important}
  #client-dispatch{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;margin:12px 0;padding:12px 14px;border:1px solid #f8d6be;background:#fff4ea;border-radius:16px;color:#a73905;text-decoration:none;line-height:1.3}
  #client-dispatch small{display:block;margin-top:3px;color:#624334;font-size:.8rem}
  #client-dispatch span:last-child{font-size:1.6rem}
  </style></head>`);
market=patch(market,'<nav id="atalhos"',delivery+'<nav id="atalhos"');
const marketJS=patch(await read("loja/vitrine/vitrine.js"),"stores = d.stores || [];",
  'stores = (d.stores || []).map(s=>({...s,link:"/loja/index.html?loja="+encodeURIComponent(s.slug)+"&origem=vitrine"}));')
  .replaceAll('"/loja/?loja=', '"/loja/index.html?loja=')
  .replaceAll('href="../?loja=', 'href="../index.html?loja=')
  .replaceAll('location.replace("./?aba=', 'location.replace("./index.html?aba=');
const shop=(await read("loja/index.html")).replace('<script defer src="./pwa.js"></script>',
  `<script>if(!new URLSearchParams(location.search).get("loja"))location.replace("${home}");</script>`)
  .replaceAll('href="vitrine/', 'href="vitrine/index.html');
let app=await read("index.html");
for(const [a,b] of [
  ['<script defer src="./express-install.js"></script>',""],
  ['Express <span>Entregas</span>', 'Express <span>Clientes</span>'],
  ['Sua cidade.<span>Mais conectada.</span>', 'Entrega<span>avulsa</span>'],
  ['<h2 id="login-heading">Entre na sua conta</h2>', '<h2 id="login-heading">Pedir motoboy</h2>'],
  ['registering ? "Crie sua conta" : "Entre na sua conta"', 'registering ? "Cadastro de estabelecimento" : "Pedir motoboy"'],
  ['Escolha seu perfil para começar.', 'Aguarde a aprovação do estabelecimento antes de pedir entregas.'],
  ['<div class="login-heading">','<a class="client-return" href="/">‹ Voltar às lojas</a><div class="login-heading">'],
  ['<strong>Express Entregas</strong>','<a class="client-return" href="/">‹ Lojas</a>'],
  ['<span>Express Entregas</span></header>', '<a class="client-return" href="/">‹ Lojas</a></header>'],
  ['<div class="brand">','<a class="client-return" href="/">‹ Voltar às lojas</a><div class="brand">'],
  ['window.__expressLoginRole = r;', 'r = "store"; window.__expressLoginRole = r;'],
  ['const registrationRole = currentLoginRole;','const registrationRole = "store";'],
  ['      currentUser = user;\n      leavingPushSession = false;',`      if(sessionRole !== "store"){
        await signOut(auth);
        throw new Error("Use uma conta de estabelecimento para pedir uma entrega.");
      }
      currentUser = user;
      leavingPushSession = false;`],
  ['\n</head>',`<style>
    #login-role-tabs,#admin-entry-button,[data-express-install],.login-shortcuts>a[href$="/download/"],#login-auth-tabs{display:none!important}
    #login-screen .login-shortcuts{grid-template-columns:repeat(2,minmax(0,1fr))}
    .client-return{display:inline-flex;align-items:center;min-height:42px;color:inherit;font-weight:700;text-decoration:none}
    #login-screen .client-return{color:#b83e00}
  </style></head>`]
])app=patch(app,a,b);
app=app.replace(/<script>\s*if \('serviceWorker' in navigator[^]*?<\/script>\s*<\/body>/,"</body>");
assert(!app.includes("window.ExpressSimulation !== true) navigator.serviceWorker.register"));
app=app.replaceAll(/Versão [0-9.]+ Beta/g,"Versão 5.0 Beta").replace(/const APP_VERSION="[0-9.]+";/,'const APP_VERSION="5.0.0";')
  .replace(/<div class="login-account">\s*<span>Entregas e Delivery juntos\?<\/span>[^]*?<\/div>/,"")
  .replace('Use o e-mail da sua conta Express.','Use a conta aprovada do Express Entregas. A conta de compras é separada.')
  .replace('Use o e-mail cadastrado no Express Entregas.','Use a conta aprovada do Express Entregas. A conta de compras é separada.');
for(const [file,source] of Object.entries({
  "index.html":`<!doctype html><meta charset="utf-8"><script>location.replace("${home}")</script><a href="${home}">Abrir Express Clientes</a>`,
  "loja/vitrine/index.html":market,"loja/vitrine/vitrine.js":marketJS,"loja/index.html":shop,"entregas.html":app
}))await writeFile(web+file,source);
