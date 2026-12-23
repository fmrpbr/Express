"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { applyCommand, setStoreTrackingLogo, brandingScope } = require("../domain");
const { publicStoreBrand } = require("../store-tracking-brand");
const now = Date.parse("2026-12-05T12:00:00Z");
const token = "a".repeat(64);
const logo = "b".repeat(32);
const profile = { name: "Loja de teste", address: "Endereço privado", phone: "27955555555" };
const unit = { status: "approved", name: "Filial de teste", address: "Coleta privada" };
const order = { orderCode: "EXP-QA", storeId: "store", storeName: unit.name, storeUnitId: "filial", status: "open",
  trackingToken: token, trackingExpiresAt: now + 100000 };
const fixture = () => ({
  profiles: { stores: { store: profile, another: profile } },
  storeUnits: { store: { filial: unit } },
  orders: { order }, storeOrders: { store: { order } }
});
const call = (state, uid, input, requestId = "brand") => applyCommand(state, { uid },
  { action: "saveStoreTrackingBrand", requestId, input }, { now, fingerprint: requestId });

test("a loja personaliza só suas unidades e confirma os seus dados de contato públicos", () => {
  const state = fixture();
  assert.throws(() => call(state, "another", { unitId: "filial" }), { code: "permission-denied" });
  const saved = call(state, "store", {
    unitId: "filial", displayName: "Filial Centro", accent: "#A81830", whatsapp: "27 99704-0000",
    publicAddress: "Endereço público", publicHours: "09h às 18h", logoId: logo
  }).state;
  assert.deepEqual(saved.publicTracking[token].storeBrand, {
    displayName: "Filial Centro", accent: "#A81830", whatsapp: "5527997040000",
    publicAddress: "Endereço público", publicHours: "09h às 18h"
  });
  assert.doesNotMatch(JSON.stringify(saved.publicTracking[token]), /Endereço privado|Coleta privada|27955555555/);
  assert.throws(() => call(state, "store", { whatsapp: "123" }), { code: "invalid-argument" });
  assert.throws(() => brandingScope(state, "store", "outra"), { code: "permission-denied" });
});

test("a unidade herda a logo da loja principal e publica somente o seu próprio contato", () => {
  const state = call(fixture(), "store", { displayName: "Principal QA", whatsapp: "27999990000" }).state;
  setStoreTrackingLogo(state, "store", null, logo, now);
  assert.deepEqual(state.publicTracking[token].storeBrand, { displayName: "Filial de teste", logoId: logo });
  assert.equal(publicStoreBrand(state, { storeId: "store", storeName: "Loja" }).whatsapp, "5527999990000");
  assert.equal(setStoreTrackingLogo(state, "store", "", null, now), logo);
  assert.deepEqual(state.publicTracking[token].storeBrand, { displayName: "Filial de teste" });
});
