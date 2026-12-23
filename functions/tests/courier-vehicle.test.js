"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyCommand } = require("../domain");
const { normalizeVehicle } = require("../courier-vehicle");
const legal = require("../legal-release.json");

const token = "a".repeat(64);
const vehicle = { manufacturer: "Outro fabricante", model: "Modelo 1", plate: "abc-1234" };
const firstName = "RITA";
const priorPrivacy = {
  version: "1.0", sha256: "e1dcf391574619b9a3470c3df66ae1d398269bf3fadd8968d3105103f0fcea4e"
};
const initial = {
  profiles: {
    stores: { store: { name: "Loja", address: "Rua da loja" } },
    couriers: { courier: { name: firstName + " SOBRENOME PRIVADO", phone: "telefone privado", vehicle: normalizeVehicle(vehicle) } }
  },
  courierPresence: { courier: { availableForWork: true } }
};
const command = (state, uid, action, input = {}, orderId = null) =>
  applyCommand(state, { uid }, { action, input, orderId, requestId: input.revoke ? "revoke-tracking" : action }, {
    now: Date.parse("2026-12-05T15:00:00Z"), newId: "order-one", token, fingerprint: action
  });

test("manufacturer is editable and both Brazilian plate formats are accepted", () => {
  assert.equal(normalizeVehicle(vehicle).plate, "ABC1234");
  assert.equal(normalizeVehicle({ ...vehicle, plate: "abc1d23" }).plate, "ABC1D23");
  assert.equal(normalizeVehicle({ ...vehicle, plate: "1234ABC" }), null);
  assert.equal(normalizeVehicle({ ...vehicle, manufacturer: " " }), null);
});

test("old form can register without a vehicle and the new form records the current privacy version", () => {
  const input = { role: "courier", name: "Cadastro teste", phone: "27999999999",
    legalAcceptance: { ...legal, privacy: priorPrivacy, channel: "android", termsAccepted: true, privacyAcknowledged: true } };
  const old = command({}, "new", "createProfile", input).state.profiles.couriers.new;
  assert.equal(old.vehicle, undefined);
  assert.equal(old.legalAcceptance.privacy.version, "1.0");
  assert.throws(() => command({}, "new", "createProfile", { ...input, vehicle }), /confirme o aceite/);
  const newProfile = command({}, "new", "createProfile", {
    ...input, vehicle, legalAcceptance: { ...input.legalAcceptance, privacy: legal.privacy }
  }).state.profiles.couriers.new;
  assert.deepEqual(newProfile.vehicle, normalizeVehicle(vehicle));
  assert.throws(() => command({ profiles: { stores: { store: { name: "Loja" } } } }, "store",
    "saveCourierVehicle", { vehicle }), { code: "permission-denied" });
});

test("tracking projects the assigned courier only while active and updates the vehicle without exposing private fields", () => {
  const { state: created, result } = command(initial, "store", "saveOrder", { serviceType: "delivery",
    serviceDate: "2026-12-05", city: "Aracruz", clientNeighborhood: "Centro", client: "Fictício",
    clientStreet: "Rua de teste", clientNumber: "12", phone: "", paymentMethod: "pix" });
  const id = result.orderId;
  const open = command(created, "store", "tracking", {}, id).state;
  assert.equal(open.publicTracking[token].courierIdentification, undefined);
  const active = command(open, "courier", "accept", {}, id).state;
  assert.deepEqual(active.publicTracking[token].courierIdentification, { displayName: firstName, ...normalizeVehicle(vehicle) });
  assert.doesNotMatch(JSON.stringify(active.publicTracking[token]), /SOBRENOME|telefone privado/);
  const changed = command(active, "courier", "saveCourierVehicle", { vehicle: { ...vehicle, plate: "ABC1D23" } }).state;
  assert.equal(changed.publicTracking[token].courierIdentification.plate, "ABC1D23");
  const picked = command(changed, "courier", "picked", {}, id).state;
  const done = command(picked, "courier", "finish", {}, id).state;
  assert.equal(done.publicTracking[token].courierIdentification, undefined);
  const revoked = command(changed, "store", "tracking", { revoke: true }, id).state;
  assert.equal(revoked.publicTracking[token], undefined);
});
