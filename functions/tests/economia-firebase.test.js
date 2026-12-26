'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {activateTariffs}=require('../tariff-scheduler');
const {releaseDueReturns}=require('../return-scheduler');
function fakeDb(data){
  const calls={rootTransactions:0,reads:[]};
  return {calls,ref(path){
    if(!path)return {transaction:async fn=>{calls.rootTransactions++;return {committed:true,snapshot:{val:()=>fn(data.root||{})}};}};
    calls.reads.push(path);
    const val=path.split('/').reduce((o,k)=>o?.[k],data);
    return {get:async()=>({val:()=>val??null,exists:()=>val!==undefined&&val!==null})};
  }};
}
test('sem tabela devida, nenhuma transação na raiz',async()=>{
  const db=fakeDb({config:{}});
  assert.equal(await activateTariffs(db,1000),null);
  assert.equal(db.calls.rootTransactions,0);
});
test('aviso já criado, nenhuma transação na raiz',async()=>{
  const db=fakeDb({config:{tariffPlans:{p1:{effectiveAt:10}}},systemNotices:{tariff_active_p1:{id:'x'}}});
  assert.equal(await activateTariffs(db,1000),null);
  assert.equal(db.calls.rootTransactions,0);
});
test('tabela nova devida transaciona uma vez',async()=>{
  const db=fakeDb({config:{tariffPlans:{p1:{effectiveAt:10}}},root:{config:{tariffPlans:{p1:{effectiveAt:10}}}}});
  await activateTariffs(db,1000);
  assert.equal(db.calls.rootTransactions,1);
});
test('sem retorno vencido, nenhuma transação na raiz',async()=>{
  const db=fakeDb({returnTimers:{a:{until:9999}}});
  assert.equal(await releaseDueReturns(db,1000),null);
  assert.equal(db.calls.rootTransactions,0);
});
test('retorno vencido transaciona uma vez',async()=>{
  const db=fakeDb({returnTimers:{a:{until:10}},root:{returnTimers:{a:{until:10}},orders:{}}});
  await releaseDueReturns(db,1000);
  assert.equal(db.calls.rootTransactions,1);
});
