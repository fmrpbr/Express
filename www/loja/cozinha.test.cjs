"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {plan,alerts,duration} = require("./equipe/cozinha.js");
const now = Date.UTC(2026,5,1,15);
const min = 60000;
const ticket = (id,elapsed,extra={}) => ({id,createdAt:now-elapsed*min,status:"confirmed",prepMinutes:20,...extra});
test("cozinha: agendado não toca antes do início, entra na fila no instante certo",()=>{
  const o = ticket("a",60,{scheduledFor:now+21*min});
  const before = plan([o],now);
  assert.equal(before.later[0].time,"01:00");
  assert.equal(alerts(before).size,0);
  const start = plan([o],now+min);
  assert.equal(start.queue[0].time,"00:00");
  assert.deepEqual([...alerts(start)],["a:new"]);
});
test("cozinha: urgência, prazo e desempate estável, sem Pix pendente",()=>{
  const lanes = plan([ticket("z",1),ticket("d",5),ticket("b",1),ticket("a",5,{prepMinutes:5}),
    ticket("x",30,{status:"awaiting_payment"})],now);
  assert.deepEqual(lanes.queue.map(i=>i.order.id),["a","d","b","z"]);
  assert.equal(lanes.queue[0].rank,3);
});
test("cozinha: contagem regressiva, atraso e horário combinado",()=>{
  const a = ticket("a",22,{status:"preparing",preparingAt:now-15*min});
  const b = ticket("b",23,{status:"preparing",preparingAt:now-min,scheduledFor:now-min});
  const lanes = plan([a,b],now);
  assert.deepEqual(lanes.prep.map(i=>[i.rank,i.time]),[[3,"01:00"],[2,"05:00"]]);
  assert.deepEqual([...alerts(lanes)],["b:prep:3","a:prep:2"]);
  assert.equal(plan([a],now+6*min).prep[0].label,"Atraso");
});
test("cozinha: prontos separam retirada de entrega e preservam espera longa",()=>{
  const a = ticket("a",90,{status:"ready",readyAt:now-3*min});
  const b = ticket("b",91,{status:"ready",readyAt:now-70*min,pickup:true});
  const lanes = plan([a,b],now);
  assert.deepEqual([...alerts(lanes)],["a:ready:3"]);
  assert.equal(lanes.ready[1].time,"01:10:00");
  assert.equal(duration(-1000),"00:00");
});
