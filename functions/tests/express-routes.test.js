"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { applyCommand, pruneExpressRoutes } = require("../domain");
const { config } = require("../express-routes");
const { createExpressRouteEstimate } = require("../express-route-estimate");
const start = Date.parse("2026-11-29T12:00:00Z");
const category = "Entrega de encomendas";
const admin = { uid: "admin", token: { admin: true } };
const store = { uid: "store" };
const courier = { uid: "courier" };
const another = { uid: "other" };

function setup() {
  let now = start;
  let count = 0;
  const shop = { name: "Loja fictícia", phone: "27999000001", address: "Rua da Loja, 5", neighborhood: "Centro", cityId: "aracruz", accessStatus: "approved" };
  const rider = { name: "Motoboy fictício", phone: "27999000002", cityId: "aracruz", accessStatus: "approved" };
  let state = { profiles: { stores: { store: shop, outsider: { ...shop, phone: "27999000004" } },
    couriers: { courier: rider, other: { ...rider, phone: "27999000003" }, blocked: { ...rider, accessStatus: "blocked" } } } };
  const call = (auth, action, input = {}, orderId, override = {}) => {
    const id = ++count;
    const time = (now += 13000);
    const context = { now: time, newId: "test-order-" + id, token: "a".repeat(64), fingerprint: "hash-" + id, ...override };
    const result = applyCommand(state, auth, { action, input, orderId, requestId: "request-" + id }, context);
    state = result.state;
    return result.result;
  };
  const settings = enabled => ({ ...config(state), enabled, externalQuotes: enabled, routeDailyLimit: 0 });
  return { call, settings, get state() { return state; }, get now() { return now; }, advance(ms) { now += ms; } };
}

const journey = {
  originCity: "Aracruz", originAddress: "Rua da Origem 11", destinationCity: "Vitória",
  destinationAddress: "Av. Particular 100", plannedAt: "2026-12-10T11:00", category,
  object: "Encomenda de teste", weight: 4, dimensions: "25×30 cm", notes: "Bater à porta"
};
const adInput = {
  departure: "2026-12-10T08:00", arrival: "2026-12-10T09:30", validUntil: "2026-12-10T07:50",
  back: "2026-12-10T16:00", direction: "both", services: [category], pricing: "from", price: 42,
  originCity: "Aracruz", destinationCity: "Vitória", intermediate: "Serra", capacity: "Uma caixa",
  dimensions: "30×40 cm", weight: "5 kg", phoneConsent: true
};
const proposal = {
  amount: 80, pickupAt: "2026-12-10T11:10", finishAt: "2026-12-10T12:30",
  validUntil: "2026-12-09T18:00", conditions: "Pequeno volume"
};

test("a new offer alerts only registered, approved stores in its pickup cities", () => {
  const env = setup();
  const shops = env.state.profiles.stores;
  env.state.config = { cities: {
    aracruz: { id: "aracruz", name: "Aracruz", enabled: true },
    vitoria: { id: "vitoria", name: "Vitória", enabled: true },
    linhares: { id: "linhares", name: "Linhares", enabled: true }
  } };
  shops.returnCity = { ...shops.store, cityId: "vitoria" };
  shops.outsider.cityId = "linhares";
  shops.optedOut = { ...shops.store };
  shops.blocked = { ...shops.store, accessStatus: "blocked" };
  shops.noDevice = { ...shops.store };
  env.state.pushPreferences = { optedOut: { expressRouteOffers: false } };
  env.state.fcmTokens = Object.fromEntries(Object.keys(shops).filter(uid => uid !== "noDevice").map(uid => [uid, { test: { token: uid } }]));
  env.call(admin, "expressSettings", env.settings(true));

  const { id } = env.call(courier, "expressPublish", { ...adInput, direction: "out" });
  const event = env.state.pushUpdates["express_offer_" + id];
  assert.deepEqual(event.recipients, ["store"]);
  assert.equal(event.adId, id);
  assert.equal(event.action, "express-route-offer");
  assert.ok(!JSON.stringify(event).includes(shops.store.phone));

  env.call(courier, "expressPublish", { ...adInput, id, capacity: "Baú de 45 litros" });
  assert.deepEqual(Object.values(env.state.pushUpdates), [event]);
  const returned = env.call(courier, "expressPublish", { ...adInput, direction: "back" });
  assert.deepEqual(env.state.pushUpdates["express_offer_" + returned.id].recipients, ["returnCity"]);
});

test("intermunicipal quote accepts one proposal without using a tariff or exposing addresses", () => {
  const env = setup();
  assert.throws(() => env.call(store, "expressQuote", journey), /desativada/);
  const old = env.call(store, "saveOrder", { serviceType: "delivery", serviceDate: "2026-11-29",
    city: "Aracruz", clientNeighborhood: "Centro", client: "Cliente Fictício", clientStreet: "Rua Centro", clientNumber: "5",
    selectedZone: require("../tariffs").SEDE, paymentMethod: "pix" });
  assert.ok(env.state.orders[old.orderId].fee > 0);
  env.call(admin, "expressSettings", env.settings(true));
  const { id } = env.call(store, "expressQuote", journey);
  assert.equal(env.state.expressRoutes.quoteBoard[id].destinationCity, "Vitória");
  assert.doesNotMatch(JSON.stringify(env.state.expressRoutes.quoteBoard), /Particular|Bater à porta|Origem 11/);
  env.call(courier, "expressBid", { id, ...proposal });
  env.call(another, "expressBid", { id, ...proposal, amount: 91 });
  const accept = { id, courierId: courier.uid, decision: "accept", amount: 80, bidAt: env.state.expressRoutes.quotes[id].bids.courier.createdAt };
  assert.throws(() => env.call({ uid: "outsider" }, "expressBidDecision", accept), { code: "permission-denied" });
  assert.throws(() => env.call(store, "expressBidDecision", { ...accept, amount: 90 }), /mudou/);
  const { serviceId } = env.call(store, "expressBidDecision", accept);
  assert.throws(() => env.call(store, "expressBidDecision", accept), /encerrada/);
  assert.equal(env.state.expressRoutes.services[serviceId].amount, 80);
  assert.equal(env.state.expressRoutes.services[serviceId].status, "confirmed");
  assert.equal(env.state.expressRoutes.quotes[id].bids.other.status, "closed");
  assert.equal(env.state.expressRoutes.quoteBoard[id], undefined);
  env.call(courier, "expressAdvance", { id: serviceId, status: "awaiting_pickup" });
  assert.equal(env.state.orders[serviceId].fee, 80);
  assert.equal(env.state.orders[serviceId].priceSnapshot, undefined);
  assert.equal(env.state.storeOrders.store[serviceId].storeAddress, journey.originAddress);
});

test("publication, moderation, expiration and deduplicated commercial contacts", () => {
  const env = setup();
  env.call(admin, "expressSettings", env.settings(true));
  assert.throws(() => env.call({ uid: "blocked" }, "expressPublish", adInput), { code: "permission-denied" });
  assert.throws(() => env.call(courier, "expressPublish", { ...adInput, phoneConsent: false }), /Autorize/);
  const { id } = env.call(courier, "expressPublish", adInput);
  assert.doesNotMatch(JSON.stringify(env.state.expressRoutes.catalog[id]), /27999|phoneConsent/);
  env.call(courier, "expressPublish", { ...adInput, id, capacity: "Duas caixas" });
  assert.equal(env.state.expressRoutes.catalog[id].capacity, "Duas caixas");
  env.call(admin, "expressAdStatus", { id, status: "paused" });
  assert.equal(env.state.expressRoutes.catalog[id], undefined);
  assert.throws(() => env.call(courier, "expressAdStatus", { id, status: "active" }), /bloqueado/);
  env.call(admin, "expressAdStatus", { id, status: "active" });
  const first = env.call(store, "expressContact", { id, category });
  const second = env.call(store, "expressContact", { id, category });
  assert.equal(first.id, second.id);
  assert.equal(first.phone, "5527999000002");
  assert.equal(env.state.expressRoutes.participantContacts.courier[first.id].status, "started");
  const { id: order } = env.call(courier, "expressNewService", { ...journey, contactId: first.id, amount: 42, paymentMethod: "pix" });
  assert.equal(env.state.expressRoutes.participantContacts.store[first.id].serviceId, order);
  assert.throws(() => env.call(courier, "expressAdvance", { id: order, status: "awaiting_pickup" }), /etapa anterior/);
  env.call(store, "expressServiceDecision", { id: order, status: "corrections", reason: "Conferir endereço" });
  env.call(courier, "expressNewService", { ...journey, reviseId: order, amount: 43, paymentMethod: "pix" });
  env.call(store, "expressServiceDecision", { id: order, status: "refused" });
  assert.equal(env.state.expressRoutes.participantServices.courier[order].status, "refused");
  assert.equal(env.state.orders, undefined);
  const expired = pruneExpressRoutes(env.state, Date.parse("2026-12-10T12:00:00Z"));
  assert.equal(expired.expressRoutes.ads[id].status, "expired");
  assert.equal(expired.expressRoutes.catalog[id], undefined);
});

test("confirmed service uses private, revocable GPS and canonical completion and payments", () => {
  const env = setup();
  env.call(admin, "expressSettings", env.settings(true));
  const { id } = env.call(courier, "expressNewService", { ...journey, storeId: store.uid, amount: 42, paymentMethod: "cash" });
  env.call(store, "expressServiceDecision", { id, status: "confirmed" });
  env.call(courier, "expressAdvance", { id, status: "awaiting_pickup" });
  assert.throws(() => env.call(courier, "location", { lat: -19, lng: -40 }, id), /Express Rotas/);
  assert.throws(() => env.call(store, "tracking", {}, id), /Express Rotas/);
  assert.throws(() => env.call(courier, "expressPosition", { id, lat: -19, lng: -40, accuracy: 25 }), { code: "permission-denied" });
  env.call(courier, "expressPrivacy", { id, mode: "estimate", confirmed: true });
  assert.throws(() => env.call(courier, "expressEstimateRoute", { id, seconds: 200 }), { code: "permission-denied" });
  env.call(courier, "expressEstimate", { id, minutes: 20, margin: 15 });
  assert.equal(env.state.expressRoutes.participantServices.store[id].estimate.source, "manual");
  assert.equal(env.state.expressRoutes.live?.[id], undefined);
  env.call(courier, "expressPrivacy", { id, mode: "live", confirmed: true });
  env.call(courier, "expressPosition", { id, lat: -19, lng: -40, accuracy: 25 });
  assert.equal(env.state.expressRoutes.live[id].lat, -19);
  assert.doesNotMatch(JSON.stringify(env.state.storeOrders.store[id]), /"lat"|"lng"/);
  env.call(courier, "expressPrivacy", { id, mode: "none" });
  assert.equal(env.state.expressRoutes.live[id], undefined);
  env.call(courier, "expressAdvance", { id, status: "to_pickup" });
  env.call(courier, "expressAdvance", { id, status: "picked" });
  env.call(courier, "expressPrivacy", { id, mode: "live", confirmed: true });
  env.call(courier, "expressPosition", { id, lat: -20, lng: -40, accuracy: 15 });
  env.call(courier, "expressAdvance", { id, status: "to_destination" });
  env.call(courier, "expressAdvance", { id, status: "completed" });
  assert.equal(env.state.expressRoutes.live[id], undefined);
  assert.equal(env.state.expressRoutes.participantServices.store[id].privacy, "none");
  assert.equal(env.state.orders[id].status, "done");
  assert.equal(env.state.orders[id].paymentStatus, "pending");
  env.call(courier, "confirm-payment", { method: "cash" }, id);
  assert.equal(env.state.orders[id].paymentStatus, "confirmed");
});

test("invitation protects the company match and simulation stays apart from operations", () => {
  const env = setup();
  env.call(admin, "expressSettings", env.settings(true));
  const { id, invite } = env.call(courier, "expressNewService", { ...journey, invitePhone: "27999000001", amount: 42, paymentMethod: "cash" });
  assert.equal(env.state.expressRoutes.participantServices.courier[id].inviteHash, undefined);
  assert.throws(() => env.call({ uid: "outsider" }, "expressClaim", { token: invite }), { code: "permission-denied" });
  assert.equal(env.call(store, "expressClaim", { token: invite }).id, id);
  assert.equal(env.state.expressRoutes.participantServices.store[id].status, "awaiting");
  const before = structuredClone(env.state);
  assert.equal(env.call(store, "expressSimulation").simulated, true);
  assert.deepEqual(env.state, before);
  env.call(admin, "expressSettings", env.settings(false));
  assert.throws(() => env.call(courier, "expressPublish", adInput), /desativada/);
  env.call(store, "expressServiceDecision", { id, status: "confirmed" });
});

test("route estimates are cached, permission-bound and never persist the submitted point", async () => {
  const env = setup();
  env.call(admin, "expressSettings", { ...env.settings(true), routeDailyLimit: 2 });
  const { id } = env.call(courier, "expressNewService", { ...journey, storeId: store.uid, amount: 40, paymentMethod: "pix" });
  env.call(store, "expressServiceDecision", { id, status: "confirmed" });
  env.call(courier, "expressAdvance", { id, status: "awaiting_pickup" });
  env.call(courier, "expressPrivacy", { id, mode: "estimate", confirmed: true });
  const db = { ref(key) {
    const parts = key.split("/");
    const read = () => parts.reduce((node, part) => node?.[part], env.state);
    return { async get() { return { val: () => read() }; }, async transaction(update) {
      const value = update(read());
      if (value === undefined) return { committed: false };
      const parent = parts.slice(0, -1).reduce((node, part) => node[part] ||= {}, env.state);
      parent[parts.at(-1)] = value;
      return { committed: true };
    } };
  } };
  let called = 0;
  const api = createExpressRouteEstimate(db, (user, command, trustedIhub) =>
    env.call(user, command.action, command.input, null, { trustedIhub }), () => "fixture-only",
  async (_url, options) => {
    called++;
    const request = JSON.parse(options.body);
    assert.match(request.destination.address, /Rua da Origem/);
    assert.equal(request.routingPreference, "TRAFFIC_AWARE");
    return { ok: true, json: async () => ({ routes: [{ duration: "900s", distanceMeters: 2000 }] }) };
  }, () => env.now);
  const point = { id, lat: -19.887, lng: -40.591, accuracy: 25 };
  await assert.rejects(api(store, point), { code: "permission-denied" });
  await api(courier, point);
  assert.equal((await api(courier, point)).cached, true);
  assert.equal(called, 1);
  const view = env.state.expressRoutes.participantServices.store[id];
  assert.equal(view.estimate.source, "route");
  assert.equal(view.estimate.meters, 2000);
  assert.equal(view.estimate.endAt - view.estimate.startAt, 8 * 60000);
  assert.doesNotMatch(JSON.stringify(view), /19\.887|40\.591|"lat"|"lng"/);
});

test("courier profile photo stays private until opt-in with a supported profile source", () => {
  const env = setup();
  env.call(admin, "expressSettings", env.settings(true));
  env.state.profiles.couriers.courier.photoURL = "https://lh3.googleusercontent.com/example";
  const { id } = env.call(courier, "expressPublish", adInput);
  assert.equal(env.state.expressRoutes.catalog[id].photo, undefined);
  env.call(courier, "expressPublish", { ...adInput, id, photoConsent: true });
  assert.equal(env.state.expressRoutes.catalog[id].photo, "https://lh3.googleusercontent.com/example");
  env.call(courier, "expressPublish", { ...adInput, id, photoConsent: false });
  assert.equal(env.state.expressRoutes.catalog[id].photo, undefined);
});
