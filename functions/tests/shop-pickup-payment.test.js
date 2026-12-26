"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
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
        pix: { enabled: true, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
        cash: { enabled: true, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
        debit: { enabled: true, feePercentBps: 200, feeFixedCents: 0, feePayer: "customer" },
        credit: { enabled: true, feePercentBps: 300, feeFixedCents: 100, feePayer: "store" },
      },
    } },
    storefrontPix: { loja1: { key: "loja@exemplo.invalid",
      receiverName: "Loja Exemplo", city: "Aracruz", updatedAt: NOW } },
    shopSlugs: { "loja-exemplo": "loja1" },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
        priceCents: 2500, available: true, order: 1 } },
    } },
  };
  return { data, shop: createShop(fakeDb(data), () => NOW, execute) };
}
const customer = { name: "Maria", phone: "27999990001",
  street: "Rua das Flores", number: "10" };
const base = (over = {}) => ({
  slug: "loja-exemplo", requestId: "req-1",
  items: [{ productId: "prod1", qty: 2 }],
  customer, neighborhood: "Guanabara", ...over,
});

test("retirada + dinheiro: sem taxa/endereço/motoboy, troco e retirado", async () => {
  const { data, shop } = setup(async () => { throw new Error("não chama motoboy"); });
  const store = await shop(null, { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(store.pickup.enabled, true);
  assert.deepEqual(store.paymentMethods.map(m => m.method),
    ["pix", "cash", "debit", "credit"]);
  const order = await shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "cash", changeForCents: 10000,
    customer: { name: "Maria", phone: "27999990001" }, neighborhood: "",
  }) });
  assert.equal(order.status, "confirmed");
  assert.equal(order.deliveryFeeCents, 0);
  assert.equal(order.courierFeeCents, 0);
  assert.equal(order.totalCents, 5000);
  assert.equal(order.pix, null);
  assert.equal(order.payment.collectBy, "store");
  assert.equal(order.payment.changeCents, 5000);
  assert.match(order.summaryMessage, /Retirada no local/);
  assert.match(order.summaryMessage, /Troco para R\$ 100,00/);
  const ready = await shop(auth, { action: "markReady", input: { orderId: order.id } });
  assert.equal(ready.status, "ready");
  assert.equal(ready.statusLabel, "Pronto para retirada");
  assert.equal(data.shopOrders[order.id].deliveryOrderId, null);
  const done = await shop(auth, { action: "markPickedUp", input: { orderId: order.id } });
  assert.equal(done.status, "completed");
  assert.equal(done.payment.status, "confirmed");
  const status = await shop(null, { action: "orderStatus",
    input: { code: order.code, phone: "27999990001" } });
  assert.equal(status.status, "completed");
  assert.equal(status.updates.terminal, true);
});

test("cartão na entrega: taxa do cliente separada, motoboy cheio e coleta explícita", async () => {
  let dispatched = null;
  const execute = async (a, payload) => { dispatched = payload; return { orderId: "corrida1" }; };
  const { shop } = setup(execute);
  // Produtos 5000 + entrega 1000 = 6000; débito 2% = 120 do cliente.
  const quote = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 2 }],
    neighborhood: "Guanabara", paymentMethod: "debit",
  } });
  assert.equal(quote.paymentFeeCents, 120);
  assert.equal(quote.totalCents, 6120);
  assert.equal(quote.courierFeeCents, 1000);
  assert.match(quote.summaryMessage, /taxa de pagamento: R\$ 1,20/);
  const order = await shop(null, { action: "createOrder",
    input: base({ paymentMethod: "debit" }) });
  assert.equal(order.status, "confirmed");
  assert.equal(order.payment.collectBy, "courier");
  assert.equal(order.payment.collectAmountCents, 6120);
  await shop(auth, { action: "markReady", input: { orderId: order.id } });
  assert.equal(dispatched.input.expectedFee, 10);
  assert.match(dispatched.input.notes, /RECEBER DO CLIENTE: R\$ 61,20/);
  assert.match(dispatched.input.notes, /Corrida separada: R\$ 10,00/);
  const paid = await shop(auth,
    { action: "confirmOnDeliveryPayment", input: { orderId: order.id } });
  assert.equal(paid.payment.status, "confirmed");
});

test("taxa absorvida pela loja não entra no total nem reduz motoboy", async () => {
  const { shop } = setup();
  const order = await shop(null, { action: "createOrder",
    input: base({ paymentMethod: "credit" }) });
  // Base 6000; crédito 3% + R$1 = 280 por conta da loja.
  assert.equal(order.paymentFeeCents, 0);
  assert.equal(order.payment.storeFeeCostCents, 280);
  assert.equal(order.totalCents, 6000);
  assert.equal(order.courierFeeCents, 1000);
  const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
  const credit = dash.period.paymentMethods.find(m => m.method === "credit");
  assert.equal(credit.storeFeeCostCents, 280);
  assert.equal(dash.period.deliveryOrders, 1);
  assert.equal(dash.period.pickupOrders, 0);
});

test("validações: método desligado, troco inválido, retirada desligada", async () => {
  const { data, shop } = setup();
  data.storefronts.loja1.paymentConfig.cash.enabled = false;
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "cash" }) }), /não aceita Dinheiro/);
  data.storefronts.loja1.paymentConfig.cash.enabled = true;
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "cash", changeForCents: 100 }) }), /troco/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: base({ paymentMethod: "debit", changeForCents: 10000 }) }), /Troco só/);
  data.storefronts.loja1.pickup.enabled = false;
  await assert.rejects(shop(null, { action: "createOrder", input: base({
    fulfillment: "pickup", paymentMethod: "cash", neighborhood: "",
    customer: { name: "Maria", phone: "27999990001" },
  }) }), /não oferece retirada/);
});

test("saveStore configura retirada e taxas; Pix continua padrão", async () => {
  const { shop } = setup();
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo",
    pickup: { enabled: true, instructions: "Porta lateral", minutes: 15 },
    paymentConfig: {
      pix: { enabled: true },
      cash: { enabled: true },
      debit: { enabled: true, feePercent: 2.5, feePayer: "customer" },
      credit: { enabled: false },
    },
  } });
  assert.equal(saved.storefront.pickup.instructions, "Porta lateral");
  assert.equal(saved.storefront.paymentConfig.debit.feePercentBps, 250);
  assert.deepEqual(saved.storefront.paymentMethods.map(m => m.method),
    ["pix", "cash", "debit"]);
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo",
    paymentConfig: { pix: { enabled: false }, cash: { enabled: false },
      debit: { enabled: false }, credit: { enabled: false } },
  } }), /pelo menos uma forma/);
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
  // Reprodução do envio antigo: o servidor só aceita um objeto ao editar horários.
  await assert.rejects(shop(auth, { action: "saveStore", input: { hours, pickup } }),
    /Horários inválidos/);
  assert.equal(data.storefronts.loja1.pickup.enabled, false);
  for (const enabled of [true, false]) {
    const input = Modo.buildStorePayload({ pickup: { ...pickup, enabled } });
    assert.deepEqual(Object.keys(input), ["pickup"]);
    const result = await shop(auth, { action: "saveStore", input });
    assert.deepEqual(result.storefront.pickup, input.pickup);
    const stored = data.storefronts.loja1;
    for (const key of ["hours", "prepMinutes", "areas", "slug", "paymentConfig", "approvalStatus"]) {
      assert.deepEqual(stored[key], before[key], key);
    }
    const publicStore = await shop(null, { action: "getStorefront", input: { slug: before.slug } });
    assert.equal(publicStore.pickup.enabled, enabled);
  }
});

test("tarifa da maquininha é um mínimo, sem duplicar corrida ou alterar Pix", async () => {
  const { data, shop } = setup();
  data.config.rates = { zones: { [Tariffs.SEDE]: 16 }, cardMinimum: 12 };
  const quote = paymentMethod => shop(null, { action: "quoteCart", input: base({ paymentMethod }) });
  for (const method of ["cash", "debit", "credit", "pix"]) {
    assert.equal((await quote(method)).courierFeeCents, 1600);
  }
  // Texto coerente: sem Pix a entrega sobe pelo retorno, então a
  // opção não pode dizer "sem taxa extra"; Pix continua sem taxa.
  const methods = (await quote("cash")).paymentMethods;
  assert.match(methods.find(m => m.method === "cash").feeText,
    /entrega com retorno incluído/);
  assert.equal(methods.find(m => m.method === "pix").feeText, "sem taxa extra");
  data.config.rates.cardMinimum = 19;
  assert.equal((await quote("pix")).courierFeeCents, 1600);
  for (const method of ["cash", "debit", "credit"]) {
    assert.equal((await quote(method)).courierFeeCents, 1900);
  }
});

for (const [policy, freight, fee, absorbed] of [
  ["delivery", 1000, 120, 0],
  ["store", 700, 114, 300],
  ["automatic", 700, 414, 0],
  ["percent", 700, 114, 186],
]) {
  test("retorno " + policy + ": cotação, cobrança, corrida, relatório e retirada", async () => {
    let trip;
    const { shop, data } = setup(async (_, payload) => {
      trip = payload.input;
      return { orderId: "corrida1" };
    });
    const paymentConfig = data.storefronts.loja1.paymentConfig;
    paymentConfig.debit.returnPolicy = policy;
    await shop(auth, { action: "saveStore", input: { paymentConfig } });
    const input = base({ paymentMethod: "debit" });
    const quote = await shop(null, { action: "quoteCart", input });
    assert.equal(quote.deliveryFeeCents, freight);
    assert.equal(quote.paymentFeeCents, fee);
    assert.equal(quote.totalCents, 5000 + freight + fee);
    assert.equal(quote.returnPricing.absorbedCents, absorbed);
    await assert.rejects(shop(null, { action: "createOrder",
      input: { ...input, expectedTotalCents: 1 } }), /total mudou/);
    const sale = await shop(null, { action: "createOrder",
      input: { ...input, expectedTotalCents: quote.totalCents } });
    assert.equal(sale.payment.collectAmountCents, quote.totalCents);
    assert.equal(sale.payment.returnPricing.policy, policy);
    await shop(auth, { action: "markReady", input: { orderId: sale.id } });
    assert.equal(trip.expectedFee, 10);
    assert.equal(trip.paymentMethod, "card");
    const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
    const [row] = dash.period.paymentMethods;
    assert.equal(row.absorbedReturnCents, absorbed);
    assert.equal(row.estimatedNetCents, quote.totalCents - 1000);
    const pickup = await shop(null, { action: "quoteCart",
      input: { ...input, fulfillment: "pickup", neighborhood: "" } });
    assert.equal(pickup.totalCents, 5100);
    assert.equal(pickup.returnPricing.costCents, 0);
    data.storefronts.loja1.deliveryDiscount = { type: "free", value: 0, minOrderCents: 0 };
    const free = await shop(null, { action: "quoteCart", input });
    assert.equal(free.deliveryFeeCents, 0);
    assert.equal(free.courierFeeCents, 1000);
    assert.equal(free.paymentFeeCents, policy === "automatic" ? 400 : 100);
  });
}

test("retorno automático separado da taxa da loja e sem diferença acima do piso", async () => {
  const { shop, data } = setup();
  data.storefronts.loja1.paymentConfig.credit.returnPolicy = "automatic";
  const input = base({ paymentMethod: "credit" });
  const quote = await shop(null, { action: "quoteCart", input });
  assert.equal(quote.storeFeeCostCents, 271);
  assert.equal(quote.paymentFeeCents, 300);
  assert.equal(quote.totalCents, 6000);
  data.config.rates = { zones: { [Tariffs.SEDE]: 15 }, cardMinimum: 10 };
  assert.equal((await shop(null, { action: "quoteCart", input })).paymentFeeCents, 0);
});

test("recusa retorno inválido, percentual sem repasse e retorno no Pix", async () => {
  const { shop } = setup();
  for (const paymentConfig of [
    { pix: { enabled: true, returnPolicy: "store" } },
    { cash: { enabled: true, returnPolicy: "extra" } },
    { debit: { enabled: true, returnPolicy: "percent", feePayer: "store", feePercent: 5 } },
  ]) await assert.rejects(shop(auth, { action: "saveStore", input: { paymentConfig } }), /retorno/);
});

test("mínimo considera só produtos, em entrega e retirada", async () => {
  for (const fulfillment of ["delivery", "pickup"]) {
    const {shop, data} = setup();
    const input = base({paymentMethod:"cash", fulfillment});
    data.storefronts.loja1.minOrderCents = 5001;
    const quote = await shop(null, {action:"quoteCart", input});
    assert.equal(quote.belowMinOrderCents, 1);
    assert.equal(quote.canOrder, false);
    await assert.rejects(shop(null, {action:"createOrder", input}), /abaixo do valor mínimo/);
    data.storefronts.loja1.minOrderCents = 5000;
    const exact = await shop(null, {action:"quoteCart", input});
    assert.equal(exact.canOrder, true);
  }
});
