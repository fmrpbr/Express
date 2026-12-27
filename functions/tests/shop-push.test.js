"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {enqueue} = require("../shop-alerts");
const {createUpdateDispatcher} = require("../notifications");

function fixture() {
  const order = {storeUid:"loja",status:"confirmed",customer:{name:"privado"}};
  const state = {shopOrders:{pedido:order}, profiles:{stores:{loja:{accessStatus:"approved"}}},
    fcmTokens:{loja:{a:{token:"local"}},outra:{b:{token:"outra"}}},
    pushSubscriptions:{loja:{web:{endpoint:"https://fcm.googleapis.com/fcm/send/local",keys:{}}}}};
  const db = {ref(path="") {
    const keys = path.split("/").filter(Boolean);
    const read = () => keys.reduce((v,k)=>v?.[k],state) ?? null;
    const set = value => {
      const parent = keys.slice(0,-1).reduce((v,k)=>v[k] ||= {},state);
      parent[keys.at(-1)] = value;
    };
    const snapshot = {val:read};
    return {get:async()=>snapshot,set,remove:()=>set(null),update:v=>set({...read(),...v}),
      transaction:async fn=>{
        const value = fn(read());
        if (value !== undefined) set(value);
        return {committed:value !== undefined,snapshot};
      }};
  }};
  const event = {params:{orderId:"pedido"},time:new Date().toISOString(),
    data:{before:{val:()=>null},after:{val:()=>order}}};
  return {db,event,state};
}

test("novo pedido passa pela fila uma vez para Android e Web Push da loja",async()=>{
  const {db,event,state}=fixture();
  await enqueue(db,event);
  await enqueue(db,event);
  const sent=[], web=[];
  const dispatch=createUpdateDispatcher(db,{send:async msg=>sent.push(msg)},Date.now,
    {sendNotification:async (_,body)=>web.push(JSON.parse(body))});
  const id="delivery_new_pedido";
  assert.deepEqual(state.pushUpdates[id].recipients,["loja"]);
  await dispatch(id);
  await dispatch(id);
  assert.deepEqual(sent.map(m=>m.token),["local"]);
  assert.deepEqual(web.map(m=>m.noticeId),[id]);
  assert.ok(!JSON.stringify([sent,web]).includes("privado"));
});

test("fila respeita preferências, expiração e alteração de status",async()=>{
  for (const reason of ["store","account","old","changed"]) {
    const {db,event,state}=fixture();
    if (reason==="store") state.storefronts={loja:{settings:{notifyNewOrder:false}}};
    if (reason==="account") state.pushPreferences={loja:{enabled:false}};
    if (reason==="old") event.time=new Date(Date.now()-310000).toISOString();
    if (reason==="changed") state.shopOrders.pedido={status:"completed"};
    await enqueue(db,event);
    assert.equal(state.pushUpdates,undefined,reason);
  }
});
