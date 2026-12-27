"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch, confirmAutomaticPayment } = require("./shop-fixture.cjs");
const Tariffs = require("../tariffs");

function fakeDb(data) {
  const parts = path => String(path || "").split("/").filter(Boolean);
  const node = path => parts(path).reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => parts(path).reduce((acc, part) => (acc[part] ??= {}), data);
  const setAt = (path, value) => {
    const list = parts(path);
    if (!list.length) return;
    const last = list.pop();
    if (value === null || value === undefined) delete ensure(list.join("/"))[last];
    else ensure(list.join("/"))[last] = structuredClone(value);
  };
  const query = (path, field, mode, value, limit) => ({
    once: async () => {
      let entries = Object.entries(node(path) || {})
        .filter(([, item]) => mode === "equal"
          ? item?.[field] === value
          : typeof item?.[field] === "number" && item[field] <= value);
      if (limit) entries = entries.slice(0, limit);
      return { val: () => structuredClone(Object.fromEntries(entries)) };
    },
    limitToFirst: count => query(path, field, mode, value, count),
  });
  return {
    data,
    ref: path => ({
      once: async () => ({ val: () => structuredClone(node(path)) }),
      set: async value => setAt(path, value),
      update: async values => {
        for (const [child, value] of Object.entries(values)) {
          setAt(parts(path).length ? `${path}/${child}` : child, value);
        }
      },
      remove: async () => setAt(path, null),
      transaction: async update => {
        const actual = structuredClone(node(path));
        let next = update(null);
        if (next === undefined) {
          return { committed: false, snapshot: { val: () => structuredClone(node(path)) } };
        }
        if (actual !== null) {
          next = update(actual);
          if (next === undefined) {
            return { committed: false, snapshot: { val: () => structuredClone(node(path)) } };
          }
        }
        setAt(path, next);
        return { committed: true, snapshot: { val: () => structuredClone(node(path)) } };
      },
      orderByChild: field => ({
        equalTo: value => query(path, field, "equal", value),
        endAt: value => query(path, field, "end", value),
      }),
    }),
  };
}

const NOW = Date.parse("2026-12-23T15:00:00-03:00");
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const auth = { uid: "loja1", token: {} };

function setup(execute = null) {
  const data = {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: { loja1: {
      slug: "loja-exemplo", name: "Loja Exemplo", hours: allWeek,
      paused: false, prepMinutes: 30, minOrderCents: 0,
      areas: [Tariffs.SEDE], cityId: "aracruz", city: "Aracruz",
      approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
      pickupAddress: "Rua da Loja, 1 - Centro",
      pickup: { enabled: true, instructions: "Retire no balcão", minutes: 20 },
      paymentConfig: {
        pix: { enabled: true, feePercentBps: 99, feeFixedCents: 0,
          feePayer: "customer", releaseDays: 0 },
        credit: { enabled: true, feePercentBps: 499,
          installmentFeePercentBps: 100, feeFixedCents: 0,
          feePayer: "store", maxInstallments: 12, releaseDays: 0 },
      },
    } },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: { loja1: { key: "loja@exemplo.invalid",
      receiverName: "Loja Exemplo", city: "Aracruz", updatedAt: NOW } },
    shopSlugs: { "loja-exemplo": "loja1" },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
        priceCents: 2500, available: true, order: 1 } },
    } },
  };
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => NOW, execute, null,
    { mercadoPagoFetch: mp.fetchImpl });
  return { data, shop, mp,
    confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId) };
}
const customer = { name: "Maria", phone: "27999990001",
  street: "Rua das Flores", number: "10" };
const base = (over = {}) => ({
  slug: "loja-exemplo", requestId: "req-1",
  items: [{ productId: "prod1", qty: 2 }],
  customer, neighborhood: "Guanabara", ...over,
});

test("retirada + Pix automático: sem endereço/motoboy e retirado", async () => {
  const { data, shop, confirmPaid } = setup(async () => {
    throw new Error("não chama motoboy");
  });
  const store = await shop(null, { action: "getStorefront",
    input: { slug: "loja-exemplo" } });
  assert.equal(store.pickup.enabled, true);
  assert.deepEqual(store.paymentMethods.map(m => m.method), ["pix", "credit"]);
  const order = await shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "pix",
    customer: { name: "Maria", phone: "27999990001" }, neighborhood: "",
  }) });
  assert.equal(order.status, "awaiting_payment");
  assert.equal(order.deliveryFeeCents, 0);
  assert.equal(order.courierFeeCents, 0);
  // Taxa Pix configurada 0,99% repassada com gross-up: 5000 -> 5050.
  assert.equal(order.paymentFeeCents, 50);
  assert.equal(order.totalCents, 5050);
  assert.equal(order.payment.collectBy, "mercadopago");
  assert.equal(order.payment.automatic, true);
  assert.match(order.summaryMessage, /Retirada no local/);
  await confirmPaid(order.id);
  const ready = await shop(auth, { action: "markReady",
    input: { orderId: order.id } });
  assert.equal(ready.status, "ready");
  assert.equal(ready.statusLabel, "Pronto para retirada");
  assert.equal(data.shopOrders[order.id].deliveryOrderId, null);
  const done = await shop(auth, { action: "markPickedUp",
    input: { orderId: order.id } });
  assert.equal(done.status, "completed");
  assert.equal(done.payment.status, "confirmed");
});

test("cartão online: taxa conforme parcelas/prazo, motoboy cheio", async () => {
  let dispatched = null;
  const execute = async (a, payload) => {
    dispatched = payload; return { orderId: "corrida1" };
  };
  const { data, shop } = setup(execute);
  data.storefronts.loja1.paymentConfig.credit.feePayer = "customer";
  data.storefronts.loja1.paymentConfig.credit.releaseDays = 30;
  const quote = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 2 }],
    neighborhood: "Guanabara", paymentMethod: "credit", installments: 3,
  } });
  // Base 5700; 4,99% + 2x1% = 6,99%, gross-up = 429.
  assert.equal(quote.deliveryFeeCents, 700);
  assert.equal(quote.courierFeeCents, 700);
  assert.equal(quote.paymentFeeCents, 429);
  assert.equal(quote.totalCents, 6129);
  assert.equal(quote.payment.releaseDays, 30);
  assert.match(quote.summaryMessage, /Taxa de processamento/);
  const order = await shop(null, { action: "createOrder",
    input: base({ paymentMethod: "credit", installments: 3 }) });
  assert.equal(order.status, "awaiting_payment");
  assert.equal(order.payment.collectBy, "mercadopago");
  assert.equal(order.card.publicKey, "APP_USR-publica-1234");
  const paid = await shop(null, { action: "payCard", input: {
    code: order.code, phone: customer.phone, token: "token-teste",
    paymentMethodId: "visa", installments: 3 } });
  assert.equal(paid.status, "confirmed");
  await shop(auth, { action: "markReady", input: { orderId: order.id } });
  assert.equal(dispatched.input.expectedFee, 7);
  assert.doesNotMatch(dispatched.input.notes, /RECEBER DO CLIENTE|maquininha/i);
});

test("taxa absorvida pela loja não entra no total nem reduz motoboy", async () => {
  const { shop } = setup();
  const order = await shop(null, { action: "createOrder",
    input: base({ paymentMethod: "credit", installments: 1 }) });
  // Base 5700; 4,99% estimado = 284 por conta da loja.
  assert.equal(order.paymentFeeCents, 0);
  assert.equal(order.payment.storeFeeCostCents, 284);
  assert.equal(order.totalCents, 5700);
  assert.equal(order.courierFeeCents, 700);
  const paid = await shop(null, { action: "payCard", input: {
    code: order.code, phone: customer.phone, token: "token-teste",
    paymentMethodId: "visa", installments: 1 } });
  assert.equal(paid.status, "confirmed");
  const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
  const credit = dash.period.paymentMethods.find(m => m.method === "credit");
  assert.equal(credit.storeFeeCostCents, 284);
  assert.equal(dash.period.deliveryOrders, 1);
  assert.equal(dash.period.pickupOrders, 0);
});

test("validações: dinheiro desligado, débito removido, troco só dinheiro", async () => {
  const { data, shop } = setup();
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "cash" }) }), /não aceita Dinheiro/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "debit" }) }), /Dinheiro, Pix.*Mercado Pago|cartão.*Mercado Pago/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "pix", changeForCents: 10000 }) }), /troco/i);
  delete data.shopMercadoPago.loja1;
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "pix" }) }), /Mercado Pago/);
  data.shopMercadoPago.loja1 = { accessToken: "APP_USR-bom-token-1234",
    enabled: true, nickname: "LOJAEXEMPLO" };
  const store = await shop(null, { action: "getStorefront",
    input: { slug: "loja-exemplo" } });
  assert.deepEqual(store.paymentMethods.map(m => m.method), ["pix"]);
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "credit" }) }), /Public Key|cartão/i);
  data.shopMercadoPago.loja1.publicKey = "APP_USR-publica-1234";
  data.storefronts.loja1.pickup.enabled = false;
  await assert.rejects(shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "pix", neighborhood: "",
    customer: { name: "Maria", phone: "27999990001" },
  }) }), /não oferece retirada/);
});

test("saveStore configura retirada e taxas automáticas", async () => {
  const { shop } = setup();
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo",
    pickup: { enabled: true, instructions: "Porta lateral", minutes: 15 },
    paymentConfig: {
      pix: { enabled: true, feePercent: 0.99, feePayer: "store" },
      credit: { enabled: true, feePercent: 3.99,
        installmentFeePercent: 1.5, feePayer: "customer",
        maxInstallments: 6, releaseDays: 30 },
    },
  } });
  assert.equal(saved.storefront.pickup.instructions, "Porta lateral");
  assert.equal(saved.storefront.paymentConfig.credit.feePercentBps, 399);
  assert.equal(saved.storefront.paymentConfig.credit.installmentFeePercentBps, 150);
  assert.equal(saved.storefront.paymentConfig.credit.maxInstallments, 6);
  assert.equal(saved.storefront.paymentConfig.credit.releaseDays, 30);
  assert.deepEqual(saved.storefront.paymentMethods.map(m => m.method),
    ["pix", "credit"]);
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo",
    paymentConfig: { pix: { enabled: false }, credit: { enabled: false } },
  } }), /Ative Dinheiro, Pix automático ou cartão/);
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo",
    paymentConfig: { credit: { enabled: true, releaseDays: 7 } },
  } }), /prazo|liberação/i);
});

test("painel salva retirada sem reenviar horários em lista do Realtime Database", async () => {
  const Modo = require("../../www/loja/loja-modo.js");
  const { data, shop } = setup();
  const before = data.storefronts.loja1;
  const hours = Object.values(allWeek);
  hours[0] = null;
  before.hours = hours;
  before.pickup.enabled = false;
  const { input: pickup } = Modo.buildPickupInput({
    enabled: true, instructions: "No balcão", minutes: "30",
  });
  await assert.rejects(shop(auth, { action: "saveStore",
    input: { hours, pickup } }), /Horários inválidos/);
  assert.equal(data.storefronts.loja1.pickup.enabled, false);
  for (const enabled of [true, false]) {
    const input = Modo.buildStorePayload({ pickup: { ...pickup, enabled } });
    assert.deepEqual(Object.keys(input), ["pickup"]);
    const result = await shop(auth, { action: "saveStore", input });
    assert.deepEqual(result.storefront.pickup, input.pickup);
    const stored = data.storefronts.loja1;
    for (const key of ["hours", "prepMinutes", "areas", "slug",
      "approvalStatus"]) {
      assert.deepEqual(stored[key], before[key], key);
    }
    assert.deepEqual(stored.paymentConfig.pix, before.paymentConfig.pix);
    assert.deepEqual(stored.paymentConfig.credit, before.paymentConfig.credit);
    assert.equal(stored.paymentConfig.cash.enabled, false);
    const publicStore = await shop(null, { action: "getStorefront",
      input: { slug: before.slug } });
    assert.equal(publicStore.pickup.enabled, enabled);
  }
});

test("sem retorno de maquininha: Pix e cartão usam tarifa regular cheia", async () => {
  const { data, shop } = setup();
  data.config.rates = { zones: { [Tariffs.SEDE]: 16 }, cardMinimum: 19 };
  const quote = paymentMethod => shop(null, { action: "quoteCart",
    input: base({ paymentMethod }) });
  for (const method of ["pix", "credit"]) {
    const result = await quote(method);
    assert.equal(result.deliveryFeeCents, 1600);
    assert.equal(result.courierFeeCents, 1600);
    assert.equal(result.returnPricing.policy, "none");
    assert.equal(result.returnPricing.costCents, 0);
  }
  const methods = (await quote("pix")).paymentMethods;
  assert.doesNotMatch(JSON.stringify(methods), /maquininha|retorno/i);
});

test("mínimo considera só produtos, em entrega e retirada", async () => {
  for (const fulfillment of ["delivery", "pickup"]) {
    const { shop, data } = setup();
    const input = base({ paymentMethod: "pix", fulfillment,
      ...(fulfillment === "pickup" ? { neighborhood: "",
        customer: { name: "Maria", phone: "27999990001" } } : {}) });
    data.storefronts.loja1.minOrderCents = 5001;
    const quote = await shop(null, { action: "quoteCart", input });
    assert.equal(quote.belowMinOrderCents, 1);
    assert.equal(quote.canOrder, false);
    await assert.rejects(shop(null, { action: "createOrder", input }),
      /abaixo do valor mínimo/);
    data.storefronts.loja1.minOrderCents = 5000;
    const exact = await shop(null, { action: "quoteCart", input });
    assert.equal(exact.canOrder, true);
  }
});

test("dinheiro sem Mercado Pago: entrega confirmada, troco e retorno", async () => {
  let dispatched = null;
  const { data, shop } = setup(async (a, payload) => {
    dispatched = payload; return { orderId: "corrida-dinheiro" };
  });
  delete data.shopMercadoPago.loja1;
  data.config.rates = { zones: { [Tariffs.SEDE]: 16 }, cardMinimum: 19 };
  data.storefronts.loja1.paymentConfig = {
    cash: { enabled: true, feePercentBps: 999, feeFixedCents: 500,
      returnPolicy: "automatic" },
    pix: { enabled: false }, credit: { enabled: false },
  };
  const store = await shop(null, { action: "getStorefront",
    input: { slug: "loja-exemplo" } });
  assert.deepEqual(store.paymentMethods.map(m => m.method), ["cash"]);
  assert.equal(store.acceptingOrders, true);
  const order = await shop(null, { action: "createOrder", input: base({
    paymentMethod: "cash", changeForCents: 10000 }) });
  assert.equal(order.status, "confirmed");
  assert.equal(order.payment.processingFeeCents, 0);
  assert.equal(order.paymentFeeCents, 300); // retorno automático, não taxa
  assert.equal(order.deliveryFeeCents, 1600);
  assert.equal(order.courierFeeCents, 1900);
  assert.equal(order.payment.returnPricing.policy, "automatic");
  assert.equal(order.payment.returnPricing.automaticCents, 300);
  assert.equal(order.totalCents, 6900);
  assert.equal(order.payment.changeForCents, 10000);
  assert.equal(order.payment.changeCents, 3100);
  assert.equal(order.payment.collectBy, "courier");
  await shop(auth, { action: "markReady", input: { orderId: order.id } });
  assert.equal(dispatched.input.expectedFee, 19);
  assert.match(dispatched.input.notes, /RECEBER DO CLIENTE.*dinheiro/i);
  assert.doesNotMatch(dispatched.input.notes, /maquininha/i);
  const received = await shop(auth, { action: "confirmOnDeliveryPayment",
    input: { orderId: order.id } });
  assert.equal(received.payment.status, "confirmed");
});

test("dinheiro retirada: sem retorno, paga na loja e troco validado", async () => {
  const { data, shop } = setup();
  delete data.shopMercadoPago.loja1;
  data.storefronts.loja1.paymentConfig = {
    cash: { enabled: true, returnPolicy: "store" },
    pix: { enabled: false }, credit: { enabled: false },
  };
  await assert.rejects(shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "cash", neighborhood: "",
    customer: { name: "Maria", phone: "27999990001" },
    changeForCents: 4000 }) }), /troco/i);
  const order = await shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "cash", neighborhood: "",
    customer: { name: "Maria", phone: "27999990001" },
    changeForCents: 6000 }) });
  assert.equal(order.status, "confirmed");
  assert.equal(order.totalCents, 5000);
  assert.equal(order.courierFeeCents, 0);
  assert.equal(order.payment.collectBy, "store");
  assert.equal(order.payment.changeCents, 1000);
});
