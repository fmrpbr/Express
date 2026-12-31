const test = require("node:test");
const assert = require("node:assert/strict");
const {arrival,summary,link} = require("./acompanhamento");
const {customerPaymentInstruction} = require("./loja-modo");
const now = Date.UTC(2026,11,22,14);

test("previsão de chegada exige trecho do cliente e localização recente",()=>{
  const route = {phase:"to-delivery",calculatedAt:now,locationAt:now,seconds:301};
  assert.match(arrival(route,now),/6 min/);
  for(const patch of [{phase:"to-pickup"},{seconds:-1},{locationAt:now-121000},
    {calculatedAt:now-101000},{locationAt:null},{seconds:Infinity}])
    assert.equal(arrival({...route,...patch},now),"");
});

test("preparo, coleta, chegada e retirada têm mensagens distintas",()=>{
  const order={status:"preparing",preparingAt:now,prepMinutes:15};
  assert.match(summary(order,now),/11:15/);
  assert.match(summary(order,now+16*60000),/além/);
  assert.match(summary({delivery:{status:"run"}}),/loja/);
  assert.match(summary({delivery:{picked:true}}),/endereço/);
  assert.match(summary({delivery:{picked:true,arrivalPhase:"to-delivery",arrivedAt:now}}),/chegou/);
  assert.match(summary({status:"completed",fulfillment:"pickup"}),/retirado/);
  assert.equal(customerPaymentInstruction({status:"ready",payment:{method:"cash",status:"received"}}),"");
});

test("rastreio não abre após encerramento, expiração ou para retirada",()=>{
  const delivery={trackingUrl:"https://www.expressentregas.com.br/rastreio/#track="+"c".repeat(64)};
  assert.equal(link({delivery},now),delivery.trackingUrl);
  for (const o of [{delivery,status:"completed"},{delivery,fulfillment:"pickup"},
    {delivery:{...delivery,trackingExpiresAt:now}},{delivery:{...delivery,status:"cancelled"}},
    {delivery:{trackingUrl:"javascript:alert(1)"}}]) assert.equal(link(o,now),"");
});

test("Mapa só acompanha entrega ativa após coleta e com GPS recente",()=>{
  const {activeTrip,freshPoint}=require("./acompanhamento");
  const delivery={status:"run",picked:true,trackingExpiresAt:now+10000,
    trackingUrl:"https://www.expressentregas.com.br/rastreio/#track="+"a".repeat(64)};
  assert.equal(activeTrip({delivery},now),delivery.trackingUrl);
  for (const patch of [{picked:false},{status:"open"},{status:"cancelled"},{trackingExpiresAt:now}])
    assert.equal(activeTrip({delivery:{...delivery,...patch}},now),"");
  const location={lat:-19.8,lng:-40.2,updatedAt:now};
  const data={status:"run",phase:"to-delivery",revoked:false,expiresAt:now+1,location};
  assert.equal(freshPoint(data,now),location);
  for(const patch of [{phase:"queued"},{phase:"to-pickup"},{revoked:true},{status:"done"},
    {expiresAt:now},{location:{...location,lat:99}},{location:{...location,updatedAt:now-120001}}])
    assert.equal(freshPoint({...data,...patch},now),null);
});
