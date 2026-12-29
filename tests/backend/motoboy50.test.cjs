const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const source=fs.readFileSync(path.join(root,"www/index.html"),"utf8");
test("Motoboy restringe cadastro e sessão antes de ativar as notificações",async()=>{
  const {courierPage}=await import("../../scripts/motoboy-android.mjs");
  const html=courierPage(source);
  assert.match(html,/const registrationRole = "courier"/);
  assert.doesNotMatch(html,/sessionRole = "store"|Central do lojista<\/a>/);
  assert.match(html,/if\(sessionRole !== "courier"\) \{\s*await signOut\(auth\)/);
  assert.ok(html.indexOf('if(sessionRole !== "courier")')<html.indexOf("currentUser = user;"));
  assert.match(html,/await prepareNativePushChannels\(\)/);
  assert.match(html,/offerActions:nativeOfferActions/);
  assert.match(source,/sessionRole = "store"/);
});
test("Motoboy interrompe build se a estrutura de acesso mudar",async()=>{
  const {courierPage}=await import("../../scripts/motoboy-android.mjs");
  assert.throws(()=>courierPage(source.replace("currentLoginRole = r;","")),/Base Android mudou/);
});
