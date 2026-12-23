"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCommandHandler } = require("../commands");
const { applyCommand } = require("../domain");

const now = Date.parse("2026-11-30T14:00:00Z");
const delivery = { serviceType:"delivery", serviceDate:"2026-11-30", city:"Aracruz", clientNeighborhood:"Centro",
  client:"Cliente de teste", clientStreet:"Rua de teste", clientNumber:"12", phone:"", paymentMethod:"pix" };

function fixture(updatePosition) {
  let nextId = 0, transactions = 0, replaceSnapshot, abortCommit = false;
  let state = {
    profiles: { stores:{ store:{name:"Loja fictícia",address:"Rua comercial"} },
      couriers:{ first:{name:"Primeiro"}, second:{name:"Segundo"}, other:{name:"Outro"} } },
    courierPresence: { first:{availableForWork:true}, second:{availableForWork:true}, other:{availableForWork:true} }
  };
  const db = { ref() {
    return {
      push: () => ({ key:"test_order_"+(++nextId) }),
      async transaction(transform) {
        transactions++;
        let updated = transform(structuredClone(state));
        if (replaceSnapshot) {
          const replace = replaceSnapshot;
          replaceSnapshot = undefined;
          state = replace(state);
          updated = transform(structuredClone(state));
        }
        if (abortCommit) {
          abortCommit = false;
          return { committed:false };
        }
        if (updated === undefined) return { committed:false };
        state = updated;
        return { committed:true };
      }
    };
  } };
  return { execute:createCommandHandler(db,() => now,updatePosition), state:() => state, transactions:() => transactions,
    onRetry:fn => { replaceSnapshot=fn; }, abortNext:() => { abortCommit=true; } };
}

const request = (action, requestId, orderId, input = {}) => ({ action, requestId, orderId, input });

test("concurrent creations commit together and retries create one order per request", async () => {
  const f = fixture(), store = { uid:"store" };
  const input = request("saveOrder","retry",null,delivery);
  const results = await Promise.allSettled([
    f.execute(store,input),
    f.execute({uid:"first"},request("saveOrder","invalid",null,delivery)),
    f.execute(store,input),
    f.execute(store,request("saveOrder","another",null,delivery))
  ]);
  assert.equal(f.transactions(),1);
  assert.equal(results[1].status,"rejected");
  assert.deepEqual(results[0].value,results[2].value);
  assert.notEqual(results[0].value.orderId,results[3].value.orderId);
  assert.equal(Object.keys(f.state().orders).length,2);
  assert.equal(Object.keys(f.state().orderEvents[results[0].value.orderId]).length,1);
});

test("a larger burst is handled in bounded groups after each previous group commits", async () => {
  const f = fixture();
  const created = await Promise.all(Array.from({length:25},(_,i) =>
    f.execute({uid:"store"},request("saveOrder","create_"+i,null,delivery))));
  assert.equal(f.transactions(),2);
  assert.equal(new Set(created.map(item=>item.orderId)).size,25);
  assert.equal(Object.keys(f.state().orders).length,25);
});

test("acceptances are recalculated when another server claims an order during the transaction", async () => {
  const f = fixture();
  const { orderId } = await f.execute({uid:"store"},request("saveOrder","create",null,delivery));
  f.onRetry(state => applyCommand(state,{uid:"other"},request("accept","remote_accept",orderId),
    {now,fingerprint:"remote"}).state);
  const accepted = await Promise.allSettled([
    f.execute({uid:"first"},request("accept","accept_first",orderId)),
    f.execute({uid:"second"},request("accept","accept_second",orderId))
  ]);
  assert.deepEqual(accepted.map(item => item.status),["rejected","rejected"]);
  assert.equal(f.state().orders[orderId].courierId,"other");
  assert.equal(f.state().storeOrders.store[orderId].courierId,"other");
  assert.deepEqual(Object.values(f.state().orderEvents[orderId]).map(event=>event.action),["saveOrder","accept"]);
});

test("a transaction interrupted before commit returns a retryable error and leaves no phantom order", async () => {
  const f = fixture();
  const input = request("saveOrder","retry_after_abort",null,delivery);
  f.abortNext();
  await assert.rejects(f.execute({uid:"store"},input),{code:"unavailable"});
  assert.equal(f.state().orders,undefined);
  const result = await f.execute({uid:"store"},input);
  assert.equal(f.state().orders[result.orderId].status,"open");
  assert.equal(Object.keys(f.state().orders).length,1);
});

test("a GPS sample can wait for a pending order batch and proceeds when that batch fails", async () => {
  const observed = [];
  const f = fixture(async () => {
    observed.push(f.transactions());
    return {ok:true};
  });
  const order = f.execute({uid:"first"},request("saveOrder","not_a_store",null,delivery));
  const position = f.execute({uid:"first"},request("location","gps","moving"));
  const result = await Promise.allSettled([order,position]);
  assert.deepEqual(result.map(item => item.status),["rejected","fulfilled"]);
  assert.deepEqual(observed,[1]);
});
