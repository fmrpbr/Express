import {readFile,writeFile,mkdir,cp,rm} from 'node:fs/promises';
const out='browser-dist';await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});await cp('www',out,{recursive:true});
// Public tracking page (built by build:tracking, part of build:web) also lives on
// the panel domain at /rastreio/; without this copy the published site 404s there.
await cp('public-tracking/rastreio',out+'/rastreio',{recursive:true});
// Raiz do site = Central do lojista (Fabio, 2026-12-27). Só no Hosting:
// www/index.html continua sendo o painel Entregas e a fonte do Android.
// O painel passa a viver em /entregas/ com caminhos relativos um nível acima.
const painel=await readFile(out+'/index.html','utf8');
await mkdir(out+'/entregas',{recursive:true});
await writeFile(out+'/entregas/index.html',painel.replaceAll('"./','"../').replaceAll("'./","'../"));
const central=(await readFile(out+'/central/index.html','utf8'))
  .replace('<meta name="robots" content="noindex, nofollow">',
    '<link rel="canonical" href="https://www.expressentregas.com.br/">\n<meta property="og:type" content="website">\n<meta property="og:title" content="Central do lojista — Express Entregas e Express Delivery">\n<meta property="og:description" content="Uma conta só para o lojista: Express Entregas para pedir motoboy e Express Delivery para os pedidos da sua loja.">\n<meta property="og:url" content="https://www.expressentregas.com.br/">')
  .replaceAll('./central-logica.js','./central/central-logica.js')
  .replaceAll('./central.js','./central/central.js')
  .replaceAll('../','./');
await writeFile(out+'/index.html',central);
// Service worker do painel: shell e clique de push apontam para /entregas/.
const sw=await readFile(out+'/service-worker.js','utf8');
await writeFile(out+'/service-worker.js',sw.replaceAll("'./index.html'","'./entregas/index.html'"));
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
await writeFile('firebase.browser.json',JSON.stringify({database:{rules:'browser/database.rules.json'},hosting:{site:'express-v2-web-fmrpbr',public:out,ignore:['**/.*'],rewrites,headers:[{source:'**',headers:[{key:'Cache-Control',value:'no-cache'},{key:'X-Content-Type-Options',value:'nosniff'}]}]}},null,2)+'\n');
const release=JSON.parse(await readFile('release.json','utf8'));
console.log('Navegador '+release.version+' gerado a partir da mesma fonte do Android.');
