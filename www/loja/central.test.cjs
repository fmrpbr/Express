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
