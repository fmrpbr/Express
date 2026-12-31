const test=require("node:test");
const assert=require("node:assert/strict");
const alerts=require("../../native/partner-alerts.js");
function setup(){
  let uid="a";
  const calls=[],bindings=[],tests=[],events={},storage=new Map();
  const addListener=async(k,fn)=>{
    const set=events[k] ||= new Set();
    set.add(fn);
    return {remove:()=>set.delete(fn)};
  };
  const emit=(k,value)=>events[k]?.forEach(f=>f(value));
  const push={addListener,checkPermissions:async()=>({receive:"granted"}),
    register:async()=>emit("registration",{value:"unit-test-token-not-real"})};
  let opened=0;
  const api=alerts({push,settings:{addListener,
    prepare:async()=>({notificationSchema:"sound-v2",managedAlerts:true}),
    bindOfferNotifications:async x=>bindings.push(x.owner)},
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    account:()=>uid,uuid:()=>"device",openOrders:()=>opened++,newOrders:()=>true,
    command:async(action,input)=>{
      calls.push({action,input});
      return {data:{notificationSchema:input.notificationSchema}};
    },test:async data=>{tests.push(data);return {eventId:"test"};}
  });
  return {api,push,storage,bindings,calls,tests,emit,opened:()=>opened,change:()=>uid="b"};
}
test("Parceiros registra somente após ativação e limita o teste ao aparelho",async()=>{
  const s=setup();
  await s.api.session("a");
  await s.api.register("check");
  assert.equal(s.calls.length,0);
  await s.api.register("enable");
  assert.equal(s.calls[0].action,"registerDevice");
  assert.equal(s.calls[0].input.managedAlerts,true);
  assert.equal(s.calls[0].input.enable,true);
  assert.ok(![...s.storage.values()].includes(s.calls[0].input.token));
  await s.api.register("test");
  assert.match(s.tests[0].target.id,/^[a-f0-9]{64}$/);
  assert.equal(s.tests[0].target.platform,"android");
  s.emit("managedNoticeAction",{owner:"b"});
  assert.equal(s.opened(),0);
  s.emit("managedNoticeAction",{owner:"a"});
  assert.equal(s.opened(),1);
  await s.api.disconnect(true);
  assert.equal(s.bindings.at(-1),"");
  assert.equal(s.calls.at(-1).action,"detachPushDevice");
  assert.equal(s.calls.at(-1).input.platform,"android");
  await s.api.session("a");
  assert.equal(s.calls.length,3);
});
test("Parceiros nega cadastro sem permissão ou após troca de conta durante registro",async()=>{
  const s=setup();
  await s.api.session("a");
  s.push.checkPermissions=async()=>({receive:"denied"});
  assert.match(await s.api.register("enable"),/Libere/);
  s.push.checkPermissions=async()=>({receive:"granted"});
  s.push.register=async()=>{s.change();s.emit("registration",{value:"não gravar"});};
  await s.api.register("enable");
  assert.equal(s.calls.length,0);
});
test("Parceiros renova token sem reativar avisos desativados",async()=>{
  const s=setup();
  await s.api.session("a");
  await s.api.register("enable");
  s.emit("registration",{value:"renewed"});
  await new Promise(r=>setImmediate(r));
  assert.equal(s.calls.length,2);
  assert.equal(s.calls.at(-1).input.enable,false);
  await s.api.disconnect();
  s.emit("registration",{value:"ignored"});
  await new Promise(r=>setImmediate(r));
  assert.equal(s.calls.length,3);
});
