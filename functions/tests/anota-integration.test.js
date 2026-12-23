"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createAnotaIntegration, sourceKey } = require("../anota-integration");
const { createCommandHandler } = require("../commands");
const { reconcileIhubDispatch } = require("../domain");

const page = "abcdef0123456789abcdef01";
const secondPage = "abcdef0123456789abcdef02";
const shop = { uid: "shop" };
const admin = { uid: "admin", token: { admin: true } };
const orderId = "order_ana_1";

function fixture(credentials = () => ({ client_id: "fixture", client_secret: "fixture" })) {
  let clock = Date.parse("2026-11-28T12:00:00Z");
  const callbackTime = () => clock;
  const store = { name: "Loja de teste", address: "Rua A, 10", neighborhood: "Centro", cityId: "aracruz", accessStatus: "approved" };
  let state = { profiles: { stores: { shop: store, other: store } } };
  let keySerial = 0;
  const ref = (path = "") => {
    const parts = path.split("/").filter(Boolean);
    const get = () => parts.reduce((parent, segment) => parent?.[segment], state);
    const set = value => {
      if (!parts.length) { state = value; return; }
      const parent = parts.slice(0, -1).reduce((entry, segment) => entry[segment] ||= {}, state);
      parent[parts.at(-1)] = value;
    };
    return {
      async get() { return { val: () => structuredClone(get()) }; },
      async transaction(update) {
        const value = update(structuredClone(get() || null));
        if (value !== undefined) set(value);
        return { committed: value !== undefined, snapshot: { val: () => structuredClone(get()) } };
      },
      push() { return { key: "EXP-ANOTA-TEST-" + ++keySerial }; },
      orderByChild() {
        let minimum, maximum, limit;
        const query = {
          startAt(value) { minimum = value; return query; },
          endAt(value) { maximum = value; return query; },
          limitToFirst(value) { limit = value; return query; },
          async get() {
            const due = Object.entries(get() || {}).filter(([, link]) =>
              link.nextPollAt >= minimum && link.nextPollAt <= maximum
            ).sort(([, left], [, right]) => left.nextPollAt - right.nextPollAt);
            return { val: () => Object.fromEntries(due.slice(0, limit)) };
          }
        };
        return query;
      }
    };
  };
  const db = { ref };
  const fakeDetails = {
    _id: orderId, shortReference: 123, check: 1, type: "DELIVERY", salesChannel: "anotaai",
    createdAt: new Date(clock - 90000).toISOString(), updatedAt: new Date(clock - 60000).toISOString(),
    total: 50, customer: { name: "Cliente Teste", phone: "27999991234" },
    deliveryAddress: { city: "Aracruz", neighborhood: "Centro", streetName: "Rua Teste", streetNumber: "22", complement: "Portão 2" },
    observation: "Tocar a campainha"
  };
  const foreign = { _id: "duplicate_ifood", check: 1, salesChannel: "ifood", updatedAt: fakeDetails.updatedAt };
  const traffic = [];
  let healthy = true;
  const fetcher = async (url, options) => {
    const target = new URL(url);
    traffic.push({ target, options });
    if (target.pathname.endsWith("/token")) {
      assert.equal(options.body.get("grant_type"), "client_credentials");
      return { ok: true, json: async () => ({ accessToken: "simulated", expiresIn: 3600 }) };
    }
    assert.equal(options.headers.Authorization, "Bearer simulated");
    assert.equal(options.headers["Content-Length"], "0");
    if (!healthy || options.headers["x-page-id"] !== page) return { ok: false, status: 403 };
    let info = fakeDetails;
    if (target.pathname.endsWith("/list")) {
      assert.equal(target.searchParams.get("excludeIfood"), "1");
      const cancelled = target.searchParams.has("cancelled");
      const docs = cancelled === (fakeDetails.check === 4) ? [
        { _id: orderId, check: fakeDetails.check, updatedAt: fakeDetails.updatedAt, salesChannel: "anotaai" }, foreign
      ] : [];
      info = { docs, count: docs.length, limit: 100 };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, info }) };
  };
  const execute = createCommandHandler(db, callbackTime);
  const integration = createAnotaIntegration(db, execute, credentials, { fetcher, clock: callbackTime });
  return {
    integration, execute, traffic, current: () => state,
    advance(ms) { clock += ms; },
    setStage(check) { fakeDetails.check = check; fakeDetails.updatedAt = new Date(clock).toISOString(); },
    setHealthy(value) { healthy = value; }
  };
}

test("stores can request a link while the administrator waits for partner credentials", async () => {
  const { integration, current, traffic } = fixture(() => ({}));
  await integration(shop, { action: "request" });
  const list = await integration(admin, { action: "listLinks" });
  assert.equal(list.partnerConfigured, false);
  assert.equal(list.links[0].status, "requested");
  await assert.rejects(integration(admin, { action: "link", pageId: page, storeUid: shop.uid }), { code: "failed-precondition" });
  assert.equal(current().anota.connections, undefined);
  assert.equal(traffic.length, 0);
});

test("links one store, imports without customer data, dispatches once and reconciles a cancellation", async () => {
  const { integration, execute, current, advance, setStage, traffic } = fixture();
  await assert.rejects(integration(shop, { action: "link", pageId: page, storeUid: shop.uid }), { code: "permission-denied" });
  await integration(shop, { action: "request" });
  assert.equal(current().anota.status.shop.status, "requested");
  await integration(admin, { action: "link", pageId: page, storeUid: shop.uid });
  assert.equal(current().anota.status.shop.status, "connected");
  await assert.rejects(integration(admin, { action: "link", pageId: page, storeUid: "other" }), { code: "failed-precondition" });
  const key = sourceKey(page, orderId);
  const orders = current().anota.orders.shop;
  assert.deepEqual(Object.keys(orders), [key]);
  assert.equal(orders[key].orderCode, "123");
  assert.equal(orders[key].externalOrder.stage, "preparing");
  assert.equal(orders[key].externalOrder.fulfillment, "merchant");
  assert.doesNotMatch(JSON.stringify(orders), /Cliente Teste|Rua Teste|27999991234/);
  await assert.rejects(integration({ uid: "other" }, { action: "details", sourceKey: key }), { code: "permission-denied" });
  await assert.rejects(execute(shop, { action: "dispatchAnotaOrder", requestId: "direct_attempt", input: { key } }), { code: "permission-denied" });
  const quote = await integration(shop, { action: "details", sourceKey: key });
  assert.equal(quote.canDispatch, true);
  assert.equal(quote.fields.clientNumber, "22");
  assert.equal(quote.fields.notes, "Tocar a campainha");
  const { zone, cardFee } = quote.zones[0];
  const dispatch = { action: "dispatch", sourceKey: key, preview: quote.preview, zone, fee: cardFee + 3,
    urgencyCents: 300, confirmed: true, collection: "card", due: 50 };
  await assert.rejects(integration(shop, { ...dispatch, preview: "stale" }), { code: "failed-precondition" });
  const ride = await integration(shop, dispatch);
  assert.equal((await integration(shop, dispatch)).orderId, ride.orderId);
  assert.equal(Object.keys(current().orders).length, 1);
  assert.equal(current().orders[ride.orderId].fee, cardFee + 3);
  assert.equal(current().orders[ride.orderId].urgencyFee, 3);
  assert.equal(current().orders[ride.orderId].importantNotes, true);
  assert.match(current().orders[ride.orderId].notes, /Receber.*em cartão.*campainha/i);
  const after = traffic.length;
  await integration.poll();
  assert.equal(traffic.length, after);
  advance(60000);
  setStage(4);
  await integration.poll();
  assert.equal(current().orders[ride.orderId].status, "cancelled");
  assert.equal(current().orders[ride.orderId].cancellationReason, "Cancelado no Anota.ai");
  assert.equal(traffic.filter(({ target }) => target.pathname.endsWith("/token")).length, 1);
});

test("unverified link can be corrected and status sync failure is visible", async () => {
  const { integration, current, setHealthy, advance, traffic } = fixture();
  await integration(shop, { action: "request" });
  await integration.poll();
  assert.equal(traffic.length, 0);
  await assert.rejects(integration(admin, { action: "link", pageId: secondPage, storeUid: shop.uid }), { code: "permission-denied" });
  assert.equal(current().anota.status.shop.status, "sync_error");
  assert.equal(current().anota.connections.shop.verifiedAt, undefined);
  assert.equal(current().anota.connections.shop.nextPollAt, undefined);
  const failedRequests = traffic.length;
  advance(60000);
  await integration.poll();
  assert.equal(traffic.length, failedRequests);
  await integration(admin, { action: "link", pageId: page, storeUid: shop.uid });
  assert.equal(current().anota.status.shop.status, "connected");
  assert.equal(current().anota.pages[secondPage], undefined);
  const lastSyncAt = current().anota.status.shop.lastSyncAt;
  setHealthy(false);
  advance(60000);
  await integration.poll();
  assert.deepEqual(current().anota.status.shop, { status: "sync_error", lastSyncAt });
});

test("preserves iFood dispatch and cancellation through the shared Express workflow", async () => {
  const { execute, current } = fixture();
  const now = Date.parse("2026-11-28T12:00:00Z");
  const key = "ihub-test-order";
  current().ihub = {
    orders: { shop: { [key]: { orderCode: "iFood 1", externalOrder: { provider: "ifood", id: "ifood-1", merchantId: "merchant", stage: "ready", stageAt: now, fulfillment: "merchant" } } } },
    merchants: { merchant: { storeUid: "shop" } }
  };
  const fields = { serviceType: "delivery", serviceDate: "2026-11-28", client: "Cliente iFood", phone: "27999981234", clientStreet: "Rua C", clientNumber: "15", clientNeighborhood: "Centro", city: "Aracruz", paymentMethod: "pix" };
  const defaultRates = require("../default-rates.json");
  const Tariffs = require("../tariffs");
  const rates = Tariffs.resolve({}, now, defaultRates);
  const zone = Object.keys(rates.zones)[0];
  const { fee } = Tariffs.price({ ...fields, selectedZone: zone }, rates, Tariffs.rain({}, now), now);
  const { orderId } = await execute(shop, { action: "dispatchIhubOrder", requestId: "ifood_regression",
    input: { key, zone, fee: fee + 3, urgencyCents: 300 } },
    { key, id: "ifood-1", merchantId: "merchant", mode: "live", fields, pickup: "Rua A, 10" });
  assert.equal(current().orders[orderId].externalOrder.provider, "ifood");
  assert.equal(current().orders[orderId].fee, fee + 3);
  assert.equal(current().orders[orderId].urgencyFee, 3);
  current().ihub.orders.shop[key].externalOrder.stage = "cancelled";
  const reconciled = reconcileIhubDispatch(current(), shop.uid, key, now + 60000);
  assert.equal(reconciled.orders[orderId].status, "cancelled");
  assert.equal(reconciled.orders[orderId].cancellationReason, "Cancelado no iFood");
});
