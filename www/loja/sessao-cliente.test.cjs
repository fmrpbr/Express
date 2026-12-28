const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
function fixture(){
  const storage=()=>{
    const items = new Map();
    return {setItem:(k,v)=>items.set(k,v),getItem:k=>items.get(k),removeItem:k=>items.delete(k),
      key:i=>Array.from(items.keys())[i],get length(){return items.size;}};
  };
  const callbacks={};
  const ctx={crypto:require("node:crypto").webcrypto,localStorage:storage(),sessionStorage:storage(),
    addEventListener:(key,fn)=>{callbacks[key]=fn;}};
  vm.runInNewContext(fs.readFileSync(__dirname+"/sessao-cliente.js","utf8"),ctx);
  return {...ctx,callbacks};
}
test("saída remove dados locais do cliente e preserva o painel da loja e outros aplicativos",()=>{
  const {localStorage:l,sessionStorage:s,DeliverySession:api}=fixture();
  const client=["express-delivery-conta-cliente","express-delivery-cliente-express",
    "express-delivery-cliente-loja1","express-delivery-cliente-loja2","express.delivery.bag.v1.loja1",
    "express-delivery-consentimento-loja1","express-delivery-favoritas","express-delivery-ultimas"];
  const others=["shop-push-device","firebase:authUser","equipe","outro-app"];
  for(const k of [...client,...others])l.setItem(k,"local");
  s.setItem("express-loja-chat-loja1","teste");
  s.setItem("outro","preservar");
  const id=api.deviceId();
  assert.equal(api.clear(),true);
  for(const k of client)assert.equal(l.getItem(k),undefined);
  for(const k of others)assert.equal(l.getItem(k),"local");
  assert.equal(s.length,1);
  assert.equal(s.getItem("outro"),"preservar");
  assert.equal(api.deviceId(),id);
});
test("sem armazenamento cada aba usa identificação temporária própria",()=>{
  const create=()=>{
    const ctx=fixture();
    ctx.localStorage.getItem=ctx.localStorage.setItem=()=>{throw Error("bloqueado");};
    const id=ctx.DeliverySession.deviceId();
    assert.equal(ctx.DeliverySession.deviceId(),id);
    return id;
  };
  assert.notEqual(create(),create());
});
test("saída em outra aba invalida o chat inclusive na restauração de página",()=>{
  const {localStorage:l,sessionStorage:s,callbacks,DeliverySession:api}=fixture();
  let count=0;
  api.watch(()=>count++);
  s.setItem("express-loja-chat-a","teste");
  l.setItem("express-delivery-saida","1");
  callbacks.pageshow({persisted:true});
  callbacks.storage({key:"express-delivery-saida"});
  assert.equal(count,1);
  assert.equal(s.length,0);
});
