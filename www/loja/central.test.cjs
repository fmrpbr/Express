const test = require("node:test");
const assert = require("node:assert/strict");
const {inspect, matches} = require("./central");
const now = 1800000000000;
const ago = n => now - n * 60000;
const state = (status, age, fields = {}, settings) =>
  inspect({id:"x",status,createdAt:ago(age),...fields},settings,now);

test("central separa histórico, agendamentos e repasses", () => {
  for (const status of ["expired","rejected","cancelled","completed","delivered"]) {
    assert.equal(state(status,5).group,"history");
  }
  const pending = {payment:{method:"cash"},delivery:{done:true,completedAt:ago(11)}};
  assert.equal(state("dispatched",40,pending).priority,3);
  pending.payment.status = "confirmed";
  assert.equal(state("dispatched",40,pending).group,"history");
  const order = {scheduledFor:ago(-45),prepMinutes:30};
  assert.equal(state("confirmed",60,order).group,"scheduled");
  order.scheduledFor = ago(-28);
  const due = state("confirmed",60,order);
  assert.equal(due.priority,2);
  assert.ok(matches(order,due,"active") && matches(order,due,"scheduled"));
});

test("tempos personalizados, preparo, espera por aceite e chegada à loja", () => {
  assert.equal(state("confirmed",5).priority,3);
  assert.equal(state("confirmed",5,{}, {orderMinutes:{urgent:9}}).priority,2);
  assert.equal(state("preparing",28).priority,2);
  assert.equal(state("preparing",60,{preparingAt:ago(4)}).priority,0);
  assert.equal(state("preparing",30).priority,3);
  assert.equal(state("ready",3).priority,3);
  assert.equal(state("ready",3,{fulfillment:"pickup"}).priority,0);
  assert.equal(state("dispatched",10,{delivery:{createdAt:ago(4)}}).priority,0);
  assert.equal(state("dispatched",10,{delivery:{createdAt:ago(6)}}).priority,3);
  const delivery = {status:"run",arrivedAt:ago(1),arrivalPhase:"to-pickup"};
  assert.equal(state("dispatched",10,{delivery}).priority,2);
  delivery.picked = true;
  assert.equal(state("dispatched",10,{delivery}).priority,0);
  assert.notEqual(state("awaiting_payment",1).key,state("awaiting_confirmation",1).key);
});

test("urgência lembra aos 5 min, escala aos 10 e recomeça por etapa", () => {
  const {reminder} = require("./central");
  const urgent = state("confirmed",8);
  const first = {...urgent,...reminder(urgent,null,now)};
  assert.equal(first.repeat,false);
  assert.equal(reminder(urgent,first,now+299999).repeat,false);
  const second = {...urgent,...reminder(urgent,first,now+300000)};
  assert.equal(second.repeat,true);
  assert.equal(second.escalated,false);
  assert.equal(reminder(urgent,second,now+301000).repeat,false);
  assert.equal(reminder(urgent,second,now+600000).escalated,true);
  assert.equal(reminder(state("ready",8),second,now+600000).repeat,false);
  assert.deepEqual(reminder(state("completed",8),second,now+600000),{});
  assert.deepEqual(reminder(state("awaiting_payment",8),null,now),{});
});

test("central registra mudanças de quantidade, inclusive resolução, sem repetir o mesmo quadro",()=>{
  const {watchChanges} = require("./central");
  const stats = {overdue:1,waiting:2,pendingPix:0};
  assert.equal(watchChanges(null,stats).length,2);
  assert.deepEqual(watchChanges(stats,{...stats,late:5}),[]);
  assert.deepEqual(watchChanges(stats,{...stats,waiting:0}),["Preparo não iniciado · sem pendências"]);
});

test("grade/quadro de pedidos separa Pix, confirmado, preparo, pronto, entrega e concluído", () => {
  const {boardGroup} = require("./central");
  const group = (status, fields = {}) => {
    const order = {id:"x",status,createdAt:ago(5),...fields};
    return boardGroup(order, inspect(order,{},now));
  };
  assert.equal(group("awaiting_payment"),"pix");
  assert.equal(group("awaiting_confirmation"),"pix");
  assert.equal(group("confirmed"),"confirmed");
  assert.equal(group("preparing",{preparingAt:ago(2)}),"prep");
  assert.equal(group("ready",{readyAt:ago(1)}),"ready");
  assert.equal(group("dispatched",{delivery:{status:"run",picked:true}}),"trip");
  assert.equal(group("completed"),"history");
  assert.equal(group("confirmed",{scheduledFor:ago(-90),prepMinutes:30}),"scheduled");
  assert.equal(group("dispatched",{payment:{method:"cash"},
    delivery:{done:true,completedAt:ago(3)}}),"repasse");
  const pix = {id:"p",status:"awaiting_payment",createdAt:ago(3)};
  assert.ok(matches(pix,inspect(pix,{},now),"pix"));
  assert.ok(matches(pix,inspect(pix,{},now),"active"));
  const done = {id:"d",status:"completed",createdAt:ago(30)};
  assert.equal(matches(done,inspect(done,{},now),"active"),false);
  assert.ok(matches(done,inspect(done,{},now),"history"));
});

test("urgência respeita os limites da loja e a antecedência do agendamento",()=>{
  const settings={orderMinutes:{urgent:8}};
  assert.equal(matches({},state("confirmed",7,{},settings),"urgent"),false);
  assert.equal(matches({},state("confirmed",8,{},settings),"urgent"),true);
  assert.equal(matches({},state("confirmed",60,{scheduledFor:ago(-90)}),"urgent"),false);
});
test("sem motoboy separa retirada, oferta, corrida cancelada e aceita",()=>{
  function pending(status,delivery={},fulfillment="delivery") {
    const o={status,delivery,fulfillment};
    return matches(o,state(status,10,o),"dispatch");
  }
  assert.equal(pending("ready"),true);
  assert.equal(pending("ready",{},"pickup"),false);
  assert.equal(pending("dispatched"),true);
  assert.equal(pending("dispatched",{acceptedAt:ago(2)}),false);
  assert.equal(pending("dispatched",{status:"cancelled"}),true);
  assert.equal(pending("completed",{status:"cancelled"}),false);
});
test("recebimento sai da fila quando a loja confirma",()=>{
  for (const [status,expected] of [["pending",true],["received",false]]) {
    const s=state("completed",15,{payment:{method:"cash",status}});
    assert.equal(matches({},s,"repasse"),expected);
  }
});

const {commercial} = require("./central");
test("comercial usa dias corridos, pedidos totais e participação por valor",()=>{
  const period={orders:10,days:7,revenueCents:10000,paidOrders:6};
  const origins=[{origin:"a",revenueCents:2000},{origin:"b",revenueCents:8000}];
  assert.deepEqual(commercial({period,origins,comparison:{previousOrders:12,cancelled:2}}),
    {daily:1429,delta:-2,cancellations:0.2,channel:{origin:"b",share:0.8}});
});
test("sem pedidos não inventa percentual nem canal líder",()=>{
  const period={orders:0,days:30,revenueCents:0};
  assert.equal(commercial({period}),null);
  assert.deepEqual(commercial({period,comparison:{previousOrders:0,cancelled:0}}),
    {daily:0,delta:0,cancellations:null,channel:null});
});

test("conta do motoboy separa hoje, vencido e aguardando confirmação", () => {
  const payments = require("../../functions/payments");
  const {courierAccount} = require("./central");
  const at = new Date("2026-12-29T22:00:00-03:00").getTime();
  const day = 86400000;
  const orders = [
    {status:"done", fee:7, completed:at - 3600000},
    {status:"done", fee:10, completed:at - 7200000, paymentStatus:"reported"},
    {status:"done", fee:15, completed:at - day},
    {status:"done", fee:7, completed:at - 2*day, paid:true},
    {status:"run", fee:7, completed:at},
  ];
  assert.deepEqual(courierAccount(orders, payments, at), {
    openCount:2, open:22, todayOpenCount:1, todayOpen:7,
    overdueCount:1, overdue:15, reportedCount:1, reported:10,
  });
  assert.equal(courierAccount([], payments, at).openCount, 0);
});
