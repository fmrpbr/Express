import {readFile,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {androidShell} from "./android-shell.mjs";
const web=await androidShell("com.fmrpbr.express.clientes","Express Clientes",{code:5000002,version:"5.0.1-beta"});

const read=file=>readFile("www/"+file,"utf8");
function patch(s,a,b){
  assert.equal(s.split(a).length,2,"Revisar integração Clientes: "+a.slice(0,52));
  return s.replace(a,()=>b);
}
const home="/loja/vitrine/index.html";
const market=(await read("loja/vitrine/index.html"))
  .replace('<script defer src="../pwa.js"></script>',"")
  .replace("Express Delivery</strong><small>vitrine da Express Entregas","Express Clientes</strong><small>Compras e pedidos")
  .replace("Peça pelo link, sem baixar aplicativo.","Escolha uma loja e faça seu pedido.")
  .replace("Sobre a Express Delivery e área do lojista","Sobre a Express Delivery")
  .replace(/<a href="[^"]+">(Entrar como lojista|Cadastrar minha loja|Pix e cartão automáticos para lojistas)<\/a>( · )?/g,"")
  .replace("</head>","<style>[hidden]{display:none!important}</style></head>");
assert(!/client-dispatch|entregas\.html|Enviar uma encomenda/i.test(market));
const marketJS=patch(await read("loja/vitrine/vitrine.js"),"stores = d.stores || [];",
  'stores = (d.stores || []).map(s=>({...s,link:"/loja/index.html?loja="+encodeURIComponent(s.slug)+"&origem=vitrine"}));')
  .replaceAll('"/loja/?loja=', '"/loja/index.html?loja=')
  .replaceAll(' Tem uma loja na cidade?', '')
  .replaceAll('<a class="btn state-cta" href="/cadastro/">Cadastrar minha loja</a>', '')
  .replaceAll('href="../?loja=', 'href="../index.html?loja=')
  .replaceAll('location.replace("./?aba=', 'location.replace("./index.html?aba=');
const shop=(await read("loja/index.html")).replace('<script defer src="./pwa.js"></script>',
  `<script>if(!new URLSearchParams(location.search).get("loja"))location.replace("${home}");</script>`)
  .replaceAll('href="vitrine/', 'href="vitrine/index.html');
for(const [file,source] of Object.entries({
  "index.html":`<!doctype html><meta charset="utf-8"><script>location.replace("${home}")</script><a href="${home}">Abrir Express Clientes</a>`,
  "loja/vitrine/index.html":market,"loja/vitrine/vitrine.js":marketJS,"loja/index.html":shop
}))await writeFile(web+file,source);
// Excluir somente entradas geradas da árvore de assets deste APK.
const {rm}=await import("node:fs/promises");
for(const entry of ["entregas.html","simulacao.html","central","lojista","cadastro","loja/equipe/index.html"])
  await rm(web+entry,{recursive:true,force:true});
