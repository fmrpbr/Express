"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createIhubCourier } = require("../ihub-courier");

const NOW = Date.parse("2026-12-23T15:00:00-03:00");
const SOURCE_KEY = "ihub-" + "a".repeat(64);
const MERCHANT_ID = "123e4567-e89b-12d3-a456-426614174000";

function fakeDb(data) {
  const node = path => path.split("/").reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => path.split("/").reduce((acc, part) => (acc[part] ??= {}), data);
  return {
    ref: path => ({
      get: async () => ({ val: () => node(path) }),
      update: async value => { Object.assign(ensure(path), value); },
      transaction: async fn => {
        const current = node(path);
        const next = fn(current === null ? null : structuredClone(current));
        if (next === undefined) return { committed: false, snapshot: { val: () => node(path) } };
        const parts = path.split("/"); const last = parts.pop();
        ensure(parts.join("/"))[last] = next;
        return { committed: true, snapshot: { val: () => next } };
      },
    }),
  };
}

function baseData(overrides = {}) {
  const external = {
    provider: "ifood", id: "ifood-order-1", merchantId: MERCHANT_ID,
    sourceKey: SOURCE_KEY, dispatchMode: "live", stage: "ready",
    dispatchId: "pedido1", ...overrides.external,
  };
  return {
    orders: {
      pedido1: {
        storeId: "loja1", status: "run", picked: NOW, externalOrder: { ...external },
        ...overrides.order,
      },
    },
    ihub: {
      orders: { loja1: { [SOURCE_KEY]: { externalOrder: { ...external } } } },
      merchants: { [MERCHANT_ID]: { storeUid: "loja1", ...overrides.link } },
    },
  };
}

function makeCourier(data, fetcher) {
  return createIhubCourier(fakeDb(data), async () => ({ ok: true }),
    () => "token-de-teste", () => NOW, fetcher);
}

test("coleta de pedido iFood dispara dispatch uma única vez", async () => {
  const data = baseData();
  const calls = [];
  const courier = makeCourier(data, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  });
  const first = await courier.notifyDispatch("pedido1");
  assert.equal(first.notified, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://ihub.arcn.com.br/api/ifood/action");
  assert.deepEqual(calls[0].body, {
    domain: "www.expressentregas.com.br", merchantId: MERCHANT_ID,
    orderId: "ifood-order-1", action: "dispatch",
  });
  assert.equal(data.orders.pedido1.externalOrder.dispatchNotifiedAt, NOW);
  assert.equal(data.ihubDispatchJobs.pedido1.status, "notified");

  const second = await courier.notifyDispatch("pedido1");
  assert.equal(second.skipped, true);
  assert.equal(calls.length, 1);
});

test("pedido manual ou Anota não chama o iHub", async () => {
  for (const external of [{ provider: "anota" }, undefined]) {
    const data = baseData();
    if (external) data.orders.pedido1.externalOrder = { ...data.orders.pedido1.externalOrder, ...external };
    else delete data.orders.pedido1.externalOrder;
    let called = 0;
    const courier = makeCourier(data, async () => { called += 1; throw new Error("não deveria chamar"); });
    const result = await courier.notifyDispatch("pedido1");
    assert.equal(result.skipped, true);
    assert.equal(called, 0);
  }
});

test("pedido cancelado na origem ou sandbox não recebe despacho", async () => {
  for (const overrides of [
    { external: { stage: "cancelled" } },
    { external: { dispatchMode: "sandbox" } },
    { link: { sandbox: true } },
  ]) {
    const data = baseData(overrides);
    let called = 0;
    const courier = makeCourier(data, async () => { called += 1; return { ok: true, json: async () => ({}) }; });
    const result = await courier.notifyDispatch("pedido1");
    assert.notEqual(result.notified, true);
    assert.equal(called, 0);
  }
});

test("falha do iHub mantém a coleta e registra pendência com limite", async () => {
  const data = baseData();
  let called = 0;
  const courier = makeCourier(data, async () => {
    called += 1;
    return { ok: false, status: 503, json: async () => ({}) };
  });
  const result = await courier.notifyDispatch("pedido1");
  assert.equal(result.pending, true);
  assert.equal(result.attempts, 1);
  assert.equal(data.orders.pedido1.picked, NOW);
  assert.equal(data.ihubDispatchJobs.pedido1.status, "pending");
  assert.ok(data.ihubDispatchJobs.pedido1.lastError);

  // Novas tentativas respeitam o limite de 5 e depois param.
  for (let i = 0; i < 6; i += 1) await courier.notifyDispatch("pedido1");
  assert.equal(called, 5);
  assert.equal(data.ihubDispatchJobs.pedido1.status, "failed");
});
