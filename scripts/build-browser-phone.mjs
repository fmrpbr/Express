import {readFile,writeFile,mkdir,cp,rm} from 'node:fs/promises';
const out='browser-dist';await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});await cp('www',out,{recursive:true});
// Public tracking page (built by build:tracking, part of build:web) also lives on
// the panel domain at /rastreio/; without this copy the published site 404s there.
await cp('public-tracking/rastreio',out+'/rastreio',{recursive:true});
// Raiz do site = vitrine do Express Delivery (Fabio, 2026-12-31):
// quem digita o domínio cai nas lojas. Só no Hosting: www/index.html
// continua sendo o painel Entregas e a fonte do Android; o painel vive
// em /entregas/ e a Central/login em /central/. O redirect 302 do
// Hosting (abaixo) é o caminho principal; esta página é a reserva caso
// o redirect não esteja aplicado.
const painel=await readFile(out+'/index.html','utf8');
await mkdir(out+'/entregas',{recursive:true});
await writeFile(out+'/entregas/index.html',painel.replaceAll('"./','"../').replaceAll("'./","'../"));
const central=`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Express Delivery — Peça das lojas de Aracruz</title>
<meta name="description" content="Suas lojas favoritas de Aracruz na palma da mão: escolha, peça pelo celular, pague no Pix, cartão ou dinheiro e acompanhe seu pedido até a entrega.">
<link rel="canonical" href="https://www.expressentregas.com.br/loja/vitrine/">
<meta http-equiv="refresh" content="0; url=/loja/vitrine/">
<script>location.replace('/loja/vitrine/' + location.search + location.hash);</script>
</head>
<body>
<p><a href="/loja/vitrine/">Ver as lojas de Aracruz no Express Delivery</a></p>
</body>
</html>
`;
await writeFile(out+'/index.html',central);
// Trava (Fabio, 2026-12-29): publicação cirúrgica já sobrescreveu a raiz
// com o painel e /entregas/ sem reescrever caminhos — assets 404 e login
// indevido. O build confere o resultado antes de qualquer deploy.
const painelFinal=await readFile(out+'/entregas/index.html','utf8');
if(!central.includes("location.replace('/loja/vitrine/'")||central.includes('id="login-screen"')||central.includes('id="central-login"'))
  throw Error('Raiz do Hosting precisa abrir a vitrine do Express Delivery, não o painel nem a Central.');
if(/(?:href|src)="\.\//.test(painelFinal))
  throw Error('/entregas/index.html com caminho ./ sem reescrever: assets dariam 404.');
if(!painelFinal.includes('../vendor/firebase.bundle.js')||!painelFinal.includes('../icons/motoboy-192.png'))
  throw Error('/entregas/index.html sem caminhos ../ para bundle/ícones.');
// Service worker do painel: shell e clique de push apontam para /entregas/.
const sw=await readFile(out+'/service-worker.js','utf8');
const swFinal=sw.replaceAll("'./index.html'","'./entregas/index.html'");
if(swFinal.includes("'./index.html'"))throw Error('Service worker cacheando a raiz (vitrine) como painel.');
await writeFile(out+'/service-worker.js',swFinal);
const config=JSON.parse(await readFile('firebase.json','utf8'));
const rules=JSON.parse(await readFile('database.rules.json','utf8'));
const own="auth != null && auth.uid === $uid && root.child('profiles/stores').child(auth.uid).exists() && (!root.child('profiles/stores').child(auth.uid).child('accessStatus').exists() || root.child('profiles/stores').child(auth.uid).child('accessStatus').val() === 'approved')";
const item={'.read':own,'.write':own,".validate":"newData.hasChildren(['phone','name','street','number','neighborhood','reference','city','zone','revision','updatedAt']) && $phone.matches(/^55[1-9][0-9]{9,10}$/) && ((!data.exists() && newData.child('revision').val() === 1) || (data.exists() && newData.child('revision').val() === data.child('revision').val() + 1))"};
for(const [k,max,required]of [['name',160,true],['street',160,true],['number',160,true],['neighborhood',120,true],['reference',160,false],['city',120,true],['zone',120,false]])item[k]={'.validate':`newData.isString() && newData.val().length <= ${max}${required?' && newData.val().length > 0':''}`};
item.phone={'.validate':'newData.isString() && newData.val() === $phone'};
item.revision={'.validate':'newData.isNumber()'};
item.updatedAt={'.validate':'newData.isNumber() && newData.val() >= now - 60000 && newData.val() <= now + 60000'};
item.$other={'.validate':false};
rules.rules.storeCustomers={$uid:{$phone:item}};
await writeFile('browser/database.rules.json',JSON.stringify(rules,null,2)+'\n');
// Dedicated browser site. The rewrites are required on this domain: /webhook/ifood
// receives iFood orders via iHub and /rastreio/rota serves the delivery route.
// Dropping them (as happened on 2026-12-23) breaks both with 404s.
const rewrites=[
  {source:'/webhook/ifood',function:{functionId:'ihubWebhook',region:'southamerica-east1'}},
  {source:'/rastreio/rota',function:{functionId:'publicDeliveryRoute',region:'southamerica-east1'}},
];
const redirects=[{source:'/',destination:'/loja/vitrine/',type:302}];
await writeFile('firebase.browser.json',JSON.stringify({database:{rules:'browser/database.rules.json'},hosting:{site:'express-v2-web-fmrpbr',public:out,ignore:['**/.*'],redirects,rewrites,headers:[{source:'**',headers:[{key:'Cache-Control',value:'no-cache'},{key:'X-Content-Type-Options',value:'nosniff'}]}]}},null,2)+'\n');
const release=JSON.parse(await readFile('release.json','utf8'));
console.log('Navegador '+release.version+' gerado a partir da mesma fonte do Android.');
