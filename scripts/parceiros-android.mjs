import {readFile,writeFile,copyFile} from "node:fs/promises";
import assert from "node:assert/strict";
const dir="android/app/",base=dir+"src/main/",assets=base+"assets/",web=assets+"public/";
const id="com.fmrpbr.express.parceiros",name="Express Parceiros",site="https://www.expressentregas.com.br";
const read=p=>readFile(p,"utf8");
function patch(s,a,b){
  assert.equal(s.split(a).length,2,"Revisar integração Android: "+a.slice(0,50));
  return s.replace(a,()=>b);
}
const google=JSON.parse(await read(dir+"google-services.json"));
assert.equal(google.project_info.project_id,"express-entregas-2-testes");
assert(google.client.some(c=>c.client_info.android_client_info.package_name===id));
const config=JSON.parse(await read(assets+"capacitor.config.json"));
const gradle=(await read(dir+"build.gradle")).replace('applicationId "com.fmrpbr.express.v2"','applicationId "'+id+'"')
 .replace(/versionName "[^"]+"/,'versionName "5.0.0-beta"').replace(/versionCode \d+/,'versionCode 5000001');
assert(gradle.includes('applicationId "'+id+'"'));
const strings=base+"res/values/strings.xml";
const labels=(await read(strings)).replaceAll(">Express<",">"+name+"<").replaceAll("com.fmrpbr.express.v2",id);
assert(labels.includes('name="app_name">'+name+'<'));
let manifest=await read(base+"AndroidManifest.xml");
if(!manifest.includes("<!-- parceiros -->")){
  manifest=manifest.replace(/<service android:name="\.ExpressCourierOverlayService"[^]*?<\/service>/,"")
    .replace(/<service android:name="com\.equimaps\.capacitor_background_geolocation\.BackgroundGeolocationService"[^]*?\/>/,"")
    .replace(/<uses-permission android:name="android.permission.(SYSTEM_ALERT_WINDOW|FOREGROUND_SERVICE[^"]*)"\s*\/>/g,"");
  const permissions=["SYSTEM_ALERT_WINDOW","FOREGROUND_SERVICE","FOREGROUND_SERVICE_LOCATION","FOREGROUND_SERVICE_SPECIAL_USE","ACCESS_BACKGROUND_LOCATION","ACCESS_FINE_LOCATION","ACCESS_COARSE_LOCATION"];
  manifest=manifest.replace("</manifest>",'<!-- parceiros -->'+permissions.map(p=>'<uses-permission android:name="android.permission.'+p+'" tools:node="remove"/>').join("\n")+
    '</manifest>')
    .replace("</application>",'<service android:name="com.equimaps.capacitor_background_geolocation.BackgroundGeolocationService" tools:node="remove"/></application>');
}
let html=(await read("www/loja/index.html"))
  .replace('<head>','<head><base href="/loja/">')
  .replace('<script defer src="./pwa.js"></script>','')
  .replace('<script src="../firebase-config.js">','<script src="../vendor/native-push.bundle.js"></script><script src="./partner-alerts.js"></script><script src="../firebase-config.js">')
  .replace('Express <span>Delivery</span>','Express <span>Parceiros</span>')
  .replace('3.0 Experience','5.0 Beta')
  .replace('Entre na sua conta','Express Parceiros')
  .replace('Use o e-mail da sua conta Express — a mesma do Entregas. Lojista e administrador entram pela mesma tela.','Entre com sua conta de lojista para gerenciar pedidos e entregas.')
  .replace('Express Delivery · entrega pela Express Entregas','Express Parceiros · 5.0 Beta')
  .replaceAll('href="../central/"','href="'+site+'/central/"')
  .replaceAll('href="../cadastro/"','href="'+site+'/cadastro/"')
  .replace(/href="vitrine\//g,'href="'+site+'/loja/vitrine/')
  .replace('</head>',`<style>#login-screen .login-shortcuts{grid-template-columns:repeat(2,minmax(0,1fr))} #login-screen .login-shortcuts>a[href*="download"],#login-screen .back-stores,#login-screen .login-account:has(#shop-open-demo){display:none!important}</style></head>`);
let js=(await read("www/loja/loja.js")).replaceAll("location.origin",JSON.stringify(site));
function section(start,end,replacement){
  const a=js.indexOf(start),b=js.indexOf(end,a+1);
  assert(a>=0 && b>a,"Estrutura de notificações mudou");
  js=js.slice(0,a)+replacement+js.slice(b);
}
section('  "check-notifications": btn =>','  "retry-real":',`  "check-notifications": btn=>nativePartner.run(btn,"check"),
  "test-notifications": btn=>nativePartner.run(btn,"test"),
  "enable-notifications": btn=>nativePartner.run(btn,"enable"),
  "disable-notifications": btn=>nativePartner.run(btn,"disable"),
`);
section('async function checkShopPush(', 'async function shopDeviceCommand(', '');
section('async function disconnectShopPush()', 'async function signOutDash()', '');
for(const [a,b] of [
  ['    shopAuthChecked = true;\n    const gate', '    shopAuthChecked = true;\n    if(!user) nativePartner.clearSession().catch(()=>{});\n    const gate'],
  ['await disconnectShopPush().catch(()=>{});','await nativePartner.disconnect(true).catch(()=>{});'],
  ['location.replace("/central/");','location.replace("/");'],
  ['    if (dash.isAdmin) await loadAdminStores();','    nativePartner.session(user.uid).catch(()=>toast("Confira os avisos do Android em Configurações."));'],
  ['dash.isAdmin = tokenResult.status === "fulfilled" &&\n      tokenResult.value?.claims?.admin === true;', 'dash.isAdmin = false;'],
  ['Confira o cadastro ou teste o recebimento neste navegador.', 'Ative os avisos do Android e envie um teste para este aparelho.'],
  ['let dash = null;',`let dash = null;
const nativePartner=partnerAlerts({
  push:window.ExpressNativePush.PushNotifications,
  settings:window.ExpressNativePush.NotificationSettings, storage:localStorage,
  command:shopDeviceCommand,uuid:newRequestId,
  account:()=>initFirebase()?.auth?.currentUser?.uid,
  newOrders:()=>dash?.store?.settings?.notifyNewOrder!==false,
  test:input=>window.ExpressFirebase.httpsCallable(initFirebase().functions,"notificationTools")(input).then(r=>r.data),
  openOrders:()=>{if(dash?.mode==="real")setDashSection("pedidos");}
});`]
])js=patch(js,a,b);
const tables=patch(await read("www/loja/mesas.js"),'new URL("mesas.html",location.href)','new URL("'+site+'/loja/mesas.html")');
await copyFile("native/partner-alerts.js",web+"loja/partner-alerts.js");
for(const [file,s] of [[dir+"build.gradle",gradle],[strings,labels],[base+"AndroidManifest.xml",manifest],
 [assets+"capacitor.config.json",JSON.stringify({...config,appId:id,appName:name})],
 [web+"index.html",html],[web+"loja/index.html",html],[web+"loja/loja.js",js],[web+"loja/mesas.js",tables]])await writeFile(file,s);
