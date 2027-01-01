import {readFile,writeFile,mkdir,cp,rm,readdir} from 'node:fs/promises';
import {appNames, appSources, buildApp} from './build-app.mjs';
const out = 'browser-dist';
await rm(out, {recursive:true, force:true});
await mkdir(out, {recursive:true});
for (const entry of await readdir('www')) {
  if (!appSources.has(entry)) await cp('www/' + entry, out + '/' + entry, {recursive:true});
}
for (const app of appNames) await buildApp(app, out);
await cp('public-tracking/rastreio', out + '/rastreio', {recursive:true});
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
const redirects=[
  {source:'/loja/vitrine/',destination:'/',type:301},
  {source:'/loja/vitrine',destination:'/',type:301},
];
const rewrites=[
  {source:'/webhook/ifood',function:{functionId:'ihubWebhook',region:'southamerica-east1'}},
  {source:'/rastreio/rota',function:{functionId:'publicDeliveryRoute',region:'southamerica-east1'}},
];
await writeFile('firebase.browser.json',JSON.stringify({database:{rules:'browser/database.rules.json'},hosting:{site:'express-v2-web-fmrpbr',public:out,ignore:['**/.*','**/*.test.cjs','**/*.test.js','**/firebase-config.example.js'],redirects,rewrites,headers:[{source:'**',headers:[{key:'Cache-Control',value:'no-cache'},{key:'X-Content-Type-Options',value:'nosniff'}]}]}},null,2)+'\n');
const release=JSON.parse(await readFile('release.json','utf8'));
console.log('Navegador '+release.version+' gerado a partir da mesma fonte do Android.');
