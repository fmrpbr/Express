"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCourierPosition } = require("../courier-position");

function fixture() {
  const token = "ab".repeat(32);
  const ride = { courierId:"rider", storeId:"store", operationCityId:"aracruz", status:"run", accepted:50 };
  const state = new Map([
    ["profiles/couriers/rider",{ accessStatus:"approved" }],
    ["courierOrders/rider",{ first:{ ...ride, trackingToken:token, trackingExpiresAt:500000 }, second:ride }],
    ["cityOperations/aracruz/orders/first/status","run"],["storeOrders/store/first/status","run"],
    ["storeOrders/store/second/status","run"],["trackingOrders/"+token,"first"]
  ]);
  const writes = [];
  const snapshot = path => ({ val:()=>state.get(path) ?? null, exists:()=>state.has(path) });
  const db = { ref(path) {
    return {
      async get() { return snapshot(path); },
      orderByChild(field) {
        assert.equal(field,"status");
        return { equalTo(status) {
          assert.equal(status,"run");
          return { once: async () => snapshot(path) };
        } };
      }
    };
  } };
  const writer = { ref: () => ({ async update(updates) {
    writes.push(updates);
    for (const [path,value] of Object.entries(updates)) state.set(path,value);
  } }) };
  return { token,state,writes,send:createCourierPosition(db,writer) };
}

const sample = (f, requestId, now, lat = -19.82) => f.send({uid:"rider"},{
  orderId:"first", requestId, input:{lat,lng:-40.2,accuracy:10}
}, {now, fingerprint:requestId+":"+lat});

test("one GPS update refreshes both assigned stops and the visible public tracking link", async () => {
  const f = fixture();
  assert.deepEqual(await sample(f,"gps1",100000),{ok:true,orderId:"first"});
  const positions = f.writes[0];
  assert.deepEqual(positions["orders/first/location"],positions["orders/second/location"]);
  assert.deepEqual(positions["publicTracking/"+f.token+"/location"],{lat:-19.82,lng:-40.2,updatedAt:100000,accuracy:10});
  assert.ok(positions["cityOperations/aracruz/orders/first/location"]);
  assert.equal(positions["cityOperations/aracruz/orders/second/location"],undefined);
});

test("GPS throttles new samples and quietly acknowledges a retried earlier position", async () => {
  const f = fixture();
  await sample(f,"gps1",100000);
  await assert.rejects(sample(f,"early",114999),{code:"resource-exhausted"});
  await sample(f,"gps2",115000,-19.821);
  await sample(f,"gps1",130000);
  await assert.rejects(sample(f,"gps1",130000,-19.8),{code:"already-exists"});
  assert.equal(f.writes.length,2);
  assert.equal(f.state.get("orders/first/location").lat,-19.821);
});
