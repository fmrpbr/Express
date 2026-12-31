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

function setup(execute = null, debitOnline = false) {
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
    { mercadoPagoFetch: mp.fetchImpl, debitOnline });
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

async function stocked(quantity = 2) {
  const {shop,data} = setup();
  data.storefronts.loja1.paymentConfig.cash = {enabled:true, returnPolicy:"store"};
  const settings = {id:"prod1", enabled:true, quantity, minimum:1, costCents:1175, revision:0};
  const save = input => shop(auth,{action:"saveStock",input:{...settings,...input}});
  await save({});
  const inventory = () => data.catalogs.loja1.inventory;
  const balance = () => inventory().items.prod1.quantity;
  const order = extra => shop(null,{action:"createOrder",input:base({paymentMethod:"cash",fulfillment:"pickup",...extra})});
  return {shop,data,inventory,balance,order,save};
}

test("estoque: disputa pelas últimas unidades, retry e estorno único",async () => {
  const {order,shop,balance,save} = await stocked();
  const results = await Promise.allSettled([order({requestId:"a"}),order({requestId:"b"})]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  const created = results.find(r=>r.status==="fulfilled").value;
  assert.match(results.find(r=>r.status==="rejected").reason.message,/estoque/);
  assert.equal(balance(),0);
  assert.equal((await order({requestId:created.requestId})).duplicated,true);
  await assert.rejects(save({revision:1}),/estoque mudou/);
  await assert.rejects(shop(auth,{action:"deleteProduct",input:{id:"prod1"}}),/pedidos em aberto/);
  const reject = () => shop(auth,{action:"rejectOrder",input:{orderId:created.id}});
  await reject();
  await reject();
  assert.equal(balance(),2);
});
test("estoque: Pix expirado devolve saldo e reabre a vitrine sem expor custo",async () => {
  const {order,shop,balance,data} = await stocked();
  const storefront = () => shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.doesNotMatch(JSON.stringify(await storefront()),/costCents|stockToken|inventory/);
  const created = await order({paymentMethod:"pix"});
  assert.doesNotMatch(JSON.stringify(created),/"costCents":1175|stockToken|inventory|"stock":/);
  assert.equal((await storefront()).products.length,0);
  data.shopOrders[created.id].expiresAt = NOW-1;
  await shop.expireDue();
  await shop.expireDue();
  assert.equal(balance(),2);
  assert.equal((await storefront()).products.length,1);
});
test("estoque: conclusão de retirada mantém baixa, sem reservas pendentes",async () => {
  const {shop,order,balance,inventory} = await stocked(3);
  const input = {orderId:(await order()).id};
  await shop(auth,{action:"markReady",input});
  await shop(auth,{action:"markPickedUp",input});
  assert.equal(balance(),1);
  assert.equal(Object.keys(inventory().holds || {}).length,0);
});
test("estoque: cancelamento de agendamento devolve as unidades",async () => {
  const {shop,order,balance} = await stocked();
  const created = await order({scheduledFor:NOW+7200000});
  await shop(null,{action:"cancelScheduled",input:{code:created.code,phone:customer.phone}});
  assert.equal(balance(),2);
});
test("estoque: acesso do titular, validação de quantidade e controle opcional",async () => {
  const {shop,order,save,balance} = await stocked(0);
  for (const action of ["listStock","saveStock"]) {
    await assert.rejects(shop(null,{action}),/Entre/);
    await assert.rejects(shop({uid:"outra"},{action}),/Perfil/);
  }
  await assert.rejects(save({quantity:-1,revision:1}),/Quantidade/);
  await save({enabled:false,revision:1});
  await order();
  assert.equal(balance(),0);
  assert.equal((await shop(auth,{action:"listStock"})).products[0].stock.costCents,1175);
});
test("estoque: componentes do combo somados às linhas avulsas",() => {
  const {requirements} = require("../shop-stock");
  const needs = requirements([{productId:"a",qty:1},{productId:"a",qty:2},
    {qty:3,components:[{productId:"a",qty:2},{productId:"b",qty:1}]}]);
  assert.deepEqual([...needs],[["a",9],["b",3]]);
});
test("estoque: consulta de pedidos atualiza saldo sem custo, apenas quando solicitado", async () => {
  const {shop,order} = await stocked(3);
  await order();
  assert.equal((await shop(auth,{action:"listOrders"})).stockLevels,undefined);
  const {stockLevels} = await shop(auth,{action:"listOrders",input:{includeStock:true}});
  assert.deepEqual(stockLevels,[{id:"prod1",enabled:true,minimum:1,quantity:1,revision:2}]);
});
test("estoque: combo com item avulso respeita o saldo na cotação e na reserva",async () => {
  const {data,shop,order,balance} = await stocked(3);
  const products = data.catalogs.loja1.products;
  products.prod2 = {...products.prod1,name:"Bebida",priceCents:500};
  const combo = await shop(auth,{action:"savePromotion",input:{type:"combo",name:"Lanche duplo",
    items:[{productId:"prod1",qty:2},{productId:"prod2",qty:1}],priceCents:4900}});
  const items = [{comboId:combo.id,qty:1},{productId:"prod1",qty:2}];
  await assert.rejects(shop(null,{action:"quoteCart",input:base({items})}),/estoque/);
  assert.equal(balance(),3);
  items[1].qty=1;
  const result = await order({items});
  assert.equal(balance(),0);
  assert.equal((await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}})).combos.length,0);
  await shop(auth,{action:"rejectOrder",input:{orderId:result.id}});
  assert.equal(balance(),3);
});

test("financeiro: só recebidos, custo histórico privado e confirmação de retirada",async () => {
  const {shop,order,save} = await stocked(3);
  const report = () => shop(auth,{action:"financeReport"});
  const created = await order();
  assert.equal(created.productCost,undefined);
  const initial = await report();
  assert.equal(initial.daily.pending,5000);
  assert.equal(initial.daily.gross,0);
  await save({revision:2,quantity:1,costCents:1800});
  const input = {orderId:created.id};
  await shop(auth,{action:"markReady",input});
  await shop(auth,{action:"markPickedUp",input});
  const {daily,monthly} = await report();
  assert.equal(daily.cost,2350);
  assert.equal(daily.drawer,5000);
  assert.equal(daily.profit,2650);
  assert.deepEqual(daily,monthly);
  assert.equal(daily.pending,0);
  assert.equal((await shop(null,{action:"orderStatus",input:{code:created.code,phone:customer.phone}})).productCost,undefined);
});
test("financeiro: caixa físico, estorno, diferença e reabertura auditável",async () => {
  const {shop,data} = setup();
  const call = (action,input={}) => shop(auth,{action,input});
  const entry = {type:"expense",cash:true,label:"Limpeza",amount:500,revision:0};
  await call("financeEntry",entry);
  await assert.rejects(call("financeEntry",entry),/alterado/);
  await call("financeEntry",{...entry,type:"income",cash:false,amount:1500,revision:1});
  await call("financeEntry",{...entry,type:"deposit",amount:10000,revision:2});
  await call("financeEntry",{...entry,type:"withdrawal",amount:1000,revision:3});
  const report = await call("financeReport");
  assert.equal(report.daily.drawer,8500);
  assert.equal(report.daily.profit,1000);
  await call("closeRegister",{revision:4,stamp:report.stamp,opening:100,counted:8550});
  const closed = await call("financeReport");
  assert.equal(closed.closed.difference,-50);
  assert.equal(closed.changed,false);
  await assert.rejects(call("financeEntry",{...entry,revision:5}),/fechado/);
  await call("reopenRegister",{revision:5,reason:"Corrigir despesa"});
  await call("voidFinanceEntry",{id:"e0",revision:6,reason:"Duplicidade"});
  assert.equal((await call("financeReport")).daily.profit,1500);
  assert.equal(data.shopFinance.loja1["2026-12"][report.date].history.r5.difference,-50);
  await assert.rejects(call("voidFinanceEntry",{id:"e0",revision:7,reason:"De novo"}),/indisponível/);
});
test("financeiro: divergência de vendas durante e após fechamento",async () => {
  const {shop,data} = setup();
  const call = (action,input={}) => shop(auth,{action,input});
  const original = await call("financeReport");
  const close = {revision:0,stamp:original.stamp,opening:0,counted:0};
  data.shopOrders = {a:{storeUid:"loja1",createdAt:NOW,pixStatus:"confirmed",confirmedAt:NOW,totalCents:3000,
    deliveryFeeCents:500,courierFeeCents:800,paymentFeeCents:150,payment:{method:"pix",storeFeeCostCents:100}}};
  await assert.rejects(call("closeRegister",close),/vendas mudaram/);
  const update = await call("financeReport");
  assert.equal(update.daily.net,2100);
  assert.equal(update.daily.unknown,1);
  assert.equal(update.daily.profit,null);
  await call("closeRegister",{...close,stamp:update.stamp});
  data.shopOrders.a.status="cancelled";
  const after = await call("financeReport");
  assert.equal(after.changed,true);
  assert.equal(after.daily.cancelledPaid,3000);
  assert.equal(after.closed.totals.gross,3000);
});
test("financeiro: validação de data, loja e valor",async () => {
  const {shop} = setup();
  for (const action of ["financeReport","financeEntry","closeRegister","reopenRegister","voidFinanceEntry"]) {
    await assert.rejects(shop(null,{action}),/Entre/);
    await assert.rejects(shop({uid:"outra"},{action}),/Perfil/);
  }
  await assert.rejects(shop(auth,{action:"financeReport",input:{date:"2026-02-30"}}),/Data/);
  await assert.rejects(shop(auth,{action:"financeEntry",input:{type:"income",label:"Venda",cash:false,amount:-1,revision:0}}),/Valor/);
});
test("financeiro 4.0.5: central separa Express, motoboy, provedor e comissão zero",async()=>{
  const {shop,data} = setup();
  data.shopOrders = {a:{storeUid:"loja1",createdAt:NOW,pixStatus:"confirmed",confirmedAt:NOW,totalCents:5000,
    deliveryFeeCents:700,courierFeeCents:700,payment:{method:"pix",storeFeeCostCents:50},
    productCost:{known:2000,missing:0}}};
  data.expressWeeklyFees = {loja1:{revision:3,enabled:true,
    windows:{w0:{start:NOW-86400000,weekday:3}},
    rows:{r1:{code:"A",completed:NOW-1000,origin:"Delivery",due:"2026-12-23",cents:100},
      r2:{code:"B",completed:NOW-1000,origin:"Entregas",due:"2026-12-30",cents:100},
      r3:{code:"C",completed:NOW-1000,origin:"Delivery",due:"2026-12-16",cents:100}},
    payments:{"2026-12-16":{status:"paid",at:NOW,txid:"x",cents:100,reason:"ref"}}}};
  data.shopSubscriptions = {records:{"2026-12":{loja1:{due:10,grace:5,expected:2990,received:1000}}}};
  const report = await shop(auth,{action:"financeReport"});
  assert.equal(report.express.commissionCents,0);
  assert.equal(report.express.weekly.active,true);
  assert.equal(report.express.weekly.dueCents,100);
  assert.equal(report.express.weekly.open,100);
  assert.equal(report.express.weekly.paidMonthCents,100);
  assert.equal(report.express.monthly.balance,1990);
  assert.equal(report.express.dueCents,2090);
  // Express a pagar não distorce resultado nem caixa antes do pagamento.
  assert.equal(report.daily.net,5000-700-50);
  assert.equal(report.daily.drawer,0);
  const empty = setup();
  const blank = await empty.shop(auth,{action:"financeReport"});
  assert.deepEqual([blank.express.dueCents,blank.express.weekly.enabled,blank.express.monthly],[0,false,null]);
});
test("financeiro: virada de dia em Brasília, CMV de combo e custo zero conhecido",()=>{
  const {summarize,captureCost} = require("../shop-finance");
  const cost = captureCost([{qty:2,components:[{productId:"a",qty:3},{productId:"b",qty:1}]}],
    {items:{a:{costCents:100},b:{costCents:0}}});
  assert.deepEqual(cost,{known:600,missing:0});
  const o = {createdAt:NOW,pixConfirmedAt:Date.parse("2026-12-21T02:59:00Z"),
    pixStatus:"confirmed",totalCents:1000,productCost:cost};
  assert.equal(summarize([o],{},"2026-12-20").profit,400);
  assert.equal(summarize([o],{},"2026-12-21").gross,0);
});
test("financeiro: separa taxa absorvida da repassada sem duplicar custo de retorno",()=>{
  const {summarize} = require("../shop-finance");
  const order = {createdAt:NOW,status:"dispatched",totalCents:7000,deliveryFeeCents:700,
    courierFeeCents:1200,paymentFeeCents:300,productCost:{known:2000,missing:0},
    payment:{method:"credit",status:"confirmed",confirmedAt:NOW,storeFeeCostCents:100,returnPricing:{costCents:500}}};
  const t = summarize([order],{},"2026-12");
  assert.equal(t.profit,3700);
  assert.equal(t.cardFees,100);
  assert.equal(t.passed,300);
  assert.equal(t.drawer,0);
});

const employee = {uid:"func1",token:{email:"equipe@example.invalid"}};
async function inviteTeam(shop,role) {
  const owner = (action,input={}) => shop(auth,{action,input});
  const staff = (action,input={}) => shop(employee,{action,input:{slug:"loja-exemplo",...input}});
  const invitation = await owner("teamInvite",{role,revision:0,email:employee.token.email,name:"Equipe"});
  const {members} = await owner("teamList");
  return {owner,staff,invitation,id:members[0].id};
}
test("equipe: convite individual de uso único, revisão, troca de função e revogação",async()=>{
  const {shop,data} = setup();
  const {owner,staff,invitation,id} = await inviteTeam(shop,"kitchen");
  assert.equal(JSON.stringify(data).includes(invitation.token),false);
  assert.equal(JSON.stringify(await owner("teamList")).includes(invitation.token),false);
  await assert.rejects(shop({uid:"outro",token:{email:"outro@example.invalid"}},{action:"teamAccept",input:invitation}),/Convite/);
  await staff("teamAccept",invitation);
  await assert.rejects(staff("teamAccept",invitation),/Convite/);
  await assert.rejects(owner("teamRole",{id,role:"manager",revision:1}),/mudou/);
  await owner("teamRole",{id,role:"manager",revision:2});
  assert.equal((await staff("teamDesk")).role,"Gerente");
  await owner("teamRevoke",{id,revision:3});
  await assert.rejects(staff("teamDesk"),/indisponível/);
  assert.equal((await owner("teamList")).history.length,4);
});
test("equipe: cozinha recebe apenas dados de preparo e não chama motoboy",async()=>{
  const {shop,data} = setup();
  data.storefronts.loja1.paymentConfig.cash = {enabled:true};
  const {staff,invitation} = await inviteTeam(shop,"kitchen");
  await staff("teamAccept",invitation);
  const order = await shop(null,{action:"createOrder",input:base({fulfillment:"delivery",paymentMethod:"cash"})});
  const view = await staff("teamDesk");
  assert.equal(view.orders.length,1);
  assert.doesNotMatch(JSON.stringify(view),/priceCents|customer|stockToken|costCents|phone|totalCents|27999990001/);
  assert.equal(view.orders[0].total,undefined);
  assert.equal(view.serverAt,NOW);
  assert.equal(view.canPrepare,true);
  assert.equal(view.orders[0].prepMinutes,30);
  assert.equal(view.orders[0].confirmedAt,NOW);
  const step = step => staff("teamOrder",{orderId:order.id,step,callCourier:true});
  await assert.rejects(step("confirmOnDeliveryPayment"),/permitida/);
  await step("markPreparing");
  await step("markReady");
  const stored = data.shopOrders[order.id];
  assert.equal(stored.status,"ready");
  assert.equal(stored.deliveryOrderId,null);
  assert.equal(stored.teamActions.markReady.uid,employee.uid);
  const ticket = (await staff("teamDesk")).orders[0];
  assert.equal(ticket.preparingAt,NOW);
  assert.equal(ticket.readyAt,NOW);
  await assert.rejects(staff("teamList"),/Perfil/);
  await assert.rejects(staff("financeReport"),/Perfil/);
  await assert.rejects(staff("teamStock",{id:"prod1"}),/Sem acesso/);
});
test("equipe: estoquista ajusta só o saldo e não consulta custos ou pedidos",async()=>{
  const {shop,inventory} = await stocked();
  const {staff,invitation} = await inviteTeam(shop,"inventory");
  await staff("teamAccept",invitation);
  const view = await staff("teamDesk");
  assert.equal(view.orders,undefined);
  assert.equal(view.canPrepare,false);
  assert.equal(view.stock[0].costCents,undefined);
  await staff("teamStock",{id:"prod1",quantity:8,revision:1,costCents:9999});
  assert.equal(inventory().items.prod1.costCents,1175);
  assert.equal(inventory().items.prod1.quantity,8);
  await assert.rejects(staff("teamStock",{id:"prod1",quantity:10,revision:1}),/Saldo alterado/);
});
test("equipe: caixa confirma dinheiro na retirada sem acesso de proprietário; Pix MP não é manual",async()=>{
  const {shop,order,data} = await stocked(4);
  const {staff,invitation} = await inviteTeam(shop,"cashier");
  await staff("teamAccept",invitation);
  const pix = await order({paymentMethod:"pix",requestId:"req-pix-equipe"});
  assert.equal((await staff("teamDesk")).orders.length,0);
  await assert.rejects(staff("teamOrder",{step:"confirmPix",orderId:pix.id}),/permitida/);
  const {id:orderId} = await order({requestId:"req-dinheiro-equipe"});
  await shop(auth,{action:"markReady",input:{orderId}});
  assert.equal((await staff("teamDesk")).orders[0].total,5000);
  await staff("teamOrder",{step:"markPickedUp",orderId});
  assert.equal(data.shopOrders[orderId].pickedUpBy,employee.uid);
  assert.equal(data.shopOrders[orderId].payment.confirmedBy,employee.uid);
  await assert.rejects(staff("myStore"),/Perfil/);
});
test("equipe: convite vencido não cria vínculo e loja bloqueada não concede acesso",async()=>{
  const {shop,data} = setup();
  const {staff,invitation,id} = await inviteTeam(shop,"attendant");
  data.shopTeam.loja1.members[id].expires = NOW;
  await assert.rejects(staff("teamAccept",invitation),/Convite/);
  data.storefronts.loja1.approvalStatus = "blocked";
  await assert.rejects(staff("teamDesk"),/bloqueada/);
});
test("equipe: atendente não baixa dinheiro na retirada nem opera pedidos de outra loja",async()=>{
  const {shop,order,data} = await stocked();
  const {staff,invitation} = await inviteTeam(shop,"attendant");
  await staff("teamAccept",invitation);
  const {id:orderId} = await order();
  data.shopOrders.outra = {...data.shopOrders[orderId],id:"outra",storeUid:"outraLoja"};
  await assert.rejects(staff("teamOrder",{orderId:"outra",step:"markPreparing"}),/permitida/);
  assert.equal((await staff("teamDesk")).orders.length,1);
  await shop(auth,{action:"markReady",input:{orderId}});
  await assert.rejects(staff("teamOrder",{step:"markPickedUp",orderId}),/permitida/);
  await shop(auth,{action:"confirmOnDeliveryPayment",input:{orderId}});
  await staff("teamOrder",{step:"markPickedUp",orderId});
  assert.equal(data.shopOrders[orderId].status,"completed");
  assert.equal(data.shopOrders.outra.status,"confirmed");
});
test("equipe: limite do gerente e invalidação de convite cancelado",async()=>{
  const {shop} = setup();
  const {staff,owner,invitation,id} = await inviteTeam(shop,"manager");
  await owner("teamRevoke",{id,revision:1});
  await assert.rejects(staff("teamAccept",invitation),/Convite/);
  const fresh = await owner("teamInvite",{role:"manager",revision:2,email:employee.token.email,name:"Gerência"});
  await staff("teamAccept",fresh);
  assert.ok((await staff("teamDesk")).stock);
  await assert.rejects(staff("teamInvite",{revision:4,role:"manager"}),/Perfil/);
  await assert.rejects(staff("adminSubscriptions"),/administrador/);
  await assert.rejects(staff("financeReport"),/Perfil/);
});

test("boas-vindas: apenas uma reserva por loja e telefone mesmo com dois cupons e estoque",async()=>{
  const {shop,order,balance} = await stocked(8);
  for (const code of ["BEM10","BEM20"]) await shop(auth,{action:"saveCoupon",input:{
    code,type:"percent",value:10,firstOrderOnly:true}});
  const attempts = ["BEM10","BEM20"].map(couponCode=>({requestId:couponCode,couponCode}));
  const results = await Promise.allSettled(attempts.map(order));
  const winner = results.findIndex(r=>r.status==="fulfilled");
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.match(results[1-winner].reason.message,/Cupom indisponível/);
  assert.equal((await order(attempts[winner])).duplicated,true);
  assert.equal(balance(),6);
  const stats = await shop(auth,{action:"dashboard"});
  assert.equal(stats.marketing.welcomeOrders,1);
  assert.equal(stats.marketing.couponDiscount,500);
});
test("boas-vindas: pedido anterior sem cupom impede uso e campanha de reativação",async()=>{
  const {shop,order} = await stocked(8);
  await order();
  await shop(auth,{action:"saveCoupon",input:{code:"NOVO",type:"fixed",value:200,firstOrderOnly:true}});
  await assert.rejects(order({requestId:"req2",couponCode:"NOVO"}),/Cupom indisponível/);
  await assert.rejects(shop(auth,{action:"deliveryCampaign",input:{segment:"inactive30",code:"NOVO"}}),/vigente/);
});

test("acompanhamento usa início real e prazo de retirada salvo no pedido",async()=>{
  const {data,shop}=setup();
  data.storefronts.loja1.paymentConfig.cash = {enabled:true};
  const order=await shop(null,{action:"createOrder",input:base({
    fulfillment:"pickup",paymentMethod:"cash",neighborhood:""
  })});
  data.storefronts.loja1.pickup.minutes=45;
  await shop(auth,{action:"markPreparing",input:{orderId:order.id}});
  const view=await shop(null,{action:"orderStatus",input:{code:order.code,phone:customer.phone}});
  assert.equal(view.preparingAt,NOW);
  assert.equal(view.prepMinutes,20);
  assert.equal(view.delivery,null);
});

test("débito online exige conta habilitada, cartão de débito e parcela única",async()=>{
  const {shop,data,mp}=setup(null,true);
  data.storefronts.loja1.paymentConfig.debito={enabled:true};
  const create = installments=>shop(null,{action:"createOrder",input:base({paymentMethod:"debito",installments})});
  await assert.rejects(create(1),/Débito/);
  data.shopMercadoPago.loja1.debitReady=true;
  await assert.rejects(create(2),/Débito/);
  const order=await create(1);
  const pay=paymentMethodId=>shop(null,{action:"payCard",input:{code:order.code,phone:customer.phone,token:"token-teste",paymentMethodId,installments:1}});
  await assert.rejects(pay("visa"),/modalidade/);
  assert.equal((await pay("debvisa")).status,"confirmed");
  const paymentId=data.shopOrders[order.id].card.paymentId;
  const event={type:"payment",data:{id:paymentId}};
  mp.payments.get(paymentId).payment_type_id="credit_card";
  assert.equal((await shop.mercadoPagoWebhook(event)).reason,"mismatch");
  mp.payments.get(paymentId).payment_type_id="debit_card";
  assert.equal((await shop.mercadoPagoWebhook(event)).confirmed,true);
});

function securePix(){
  const {data}=setup();
  const db=fakeDb(data);
  let now=NOW;
  const email="owner@example.invalid";
  const owner={uid:"loja1",token:{email,email_verified:true,auth_time:Math.floor(now/1000)}};
  const shop=createShop(db,()=>now,null,null,{pixSecurity:true,
    lookupOwner:async()=>({email,emailVerified:true,tokensValidAfterTime:new Date(NOW-5000).toISOString()})});
  const call=(action,input,user=owner)=>shop(user,{action,input},{ip:"127.0.0.1"});
  const key="pix@example.invalid";
  const start=()=>call("startDirectPix",{key,repeatKey:key,receiverName:"Loja Teste",city:"Aracruz"});
  async function challenge(){
    const {id}=await start();
    let message;
    await require("../shop-pix-security").notify({db,uid:owner.uid,id,event:data.shopPixSecurity.loja1.events[id],
      secret:"test",now,send:async(url,options)=>{message=JSON.parse(options.body);return {ok:true};}});
    assert.deepEqual(message.to,[email]);
    assert.ok(!message.text.includes(key));
    return {id,code:message.text.match(/Código (\d{8})/)[1]};
  }
  return {call,data,owner,challenge,start,tick:ms=>{now+=ms;}};
}

test("Pix direto só após senha e código, sem troca pelo cliente ou confirmação automática",async()=>{
  const {call,data,challenge}=securePix();
  const confirmation=await challenge();
  assert.ok(!data.shopPixSecurity.loja1.active);
  await call("confirmDirectPix",{...confirmation,key:"outra@example.invalid"});
  await assert.rejects(call("confirmDirectPix",confirmation));
  delete data.shopMercadoPago;
  const store=await call("getStorefront",{slug:"loja-exemplo"},null);
  assert.equal(store.paymentMethods[0].provider,"manual");
  assert.ok(!JSON.stringify(store).includes("pix@example.invalid"));
  await assert.rejects(call("createOrder",base({paymentMethod:"pix"}),null),/mudou/);
  const order=await call("createOrder",base({paymentMethod:"pix",pixVersion:confirmation.id}),null);
  assert.equal(order.paymentFeeCents,0);
  assert.equal(order.payment.automatic,false);
  assert.match(order.pix.brCode,/pix@example.invalid/);
  const report=await call("reportPaid",{code:order.code,phone:customer.phone},null);
  assert.equal(report.status,"awaiting_confirmation");
  const paid=await call("confirmPix",{orderId:order.id});
  assert.equal(paid.status,"confirmed");
  await call("blockDirectPix",{});
  assert.ok(!data.shopPixSecurity.loja1.active);
  assert.equal(data.shopOrders[order.id].pix.brCode,order.pix.brCode);
});

test("Pix direto bloqueia tentativas, sessão antiga, e-mail trocado e código expirado",async()=>{
  const {call,owner,challenge,tick,start}=securePix();
  const first=await challenge();
  for(let i=0;i<5;i++) await assert.rejects(call("confirmDirectPix",{id:first.id,code:"errado"}));
  await assert.rejects(call("confirmDirectPix",first));
  tick(70000);
  await assert.rejects(start(),/Aguarde/);
  tick(900000);
  await assert.rejects(start(),/novamente/);
  owner.token.auth_time+=970;
  const second=await challenge();
  tick(601000);
  owner.token.auth_time+=601;
  await assert.rejects(call("confirmDirectPix",second),/expirada/);
  owner.token.email="other@example.invalid";
  await assert.rejects(start(),/e-mail/);
});

test("Pix direto desligado ignora configuração privada e rejeita todas as alterações",async()=>{
  const {data,shop}=setup();
  data.shopPixSecurity={loja1:{active:{key:"old@example.invalid",version:"old"}}};
  for(const action of ["startDirectPix","confirmDirectPix","blockDirectPix"]){
    await assert.rejects(shop(auth,{action,input:{}}),/indisponível/);
  }
  const store=await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.equal(store.paymentMethods.find(m=>m.method==="pix").provider,"mercadopago");
  await assert.rejects(shop(null,{action:"createOrder",input:base({pixVersion:"old"})}),/mudou/);
});

test("produção sem homologação oculta e recusa débito mesmo com configuração anterior",async()=>{
  const {shop,data}=setup();
  data.shopMercadoPago.loja1.debitReady=true;
  data.storefronts.loja1.paymentConfig.debito={enabled:true};
  const store=await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.deepEqual(store.paymentMethods.map(m=>m.method),["pix","credit"]);
  await assert.rejects(shop(null,{action:"createOrder",input:base({paymentMethod:"debito"})}),/Débito/);
});

test("galeria da loja mantém a foto principal e recusa links inseguros ou em excesso",async()=>{
  const {shop,data}=setup();
  const photoUrl="https://example.invalid/capa.jpg";
  const gallery=[1,2,3,4].map(i=>"https://example.invalid/"+i+".jpg");
  const save=fields=>shop(auth,{action:"saveProduct",input:{id:"prod1",...fields}});
  await save({photoUrl,gallery});
  await save({name:"Produto atualizado"});
  const before=structuredClone(data.catalogs);
  for(const invalid of [[...gallery,photoUrl],["javascript:void(0)"],[photoUrl,photoUrl],["http://example.invalid"],["https://x:y@example.invalid"]]){
    await assert.rejects(save({gallery:invalid}),/foto|HTTPS/);
  }
  assert.deepEqual(data.catalogs,before);
  const store=await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.deepEqual(store.products[0].gallery,gallery);
  assert.equal(store.products[0].photoUrl,photoUrl);
  assert.equal((await save({gallery:[]})).photoUrl,photoUrl);
});

test("cores e destaque são opcionais e persistem após edição pelo painel anterior",async()=>{
  const {shop,data}=setup();
  const save=input=>shop(auth,{action:"saveStore",input});
  await assert.rejects(save({accent:"url(abc)"}),/paleta/);
  await save({accent:"ocean",spotlight:true});
  await save({description:"Nova descrição"});
  assert.equal(data.storefronts.loja1.accent,"ocean");
  const market=await shop(null,{action:"marketplace",input:{}});
  assert.equal(market.stores[0].spotlight,true);
  await save({accent:"",spotlight:false});
  assert.equal(data.storefronts.loja1.spotlight,false);
});

async function tableFixture(role="kitchen"){
  const {shop,data}=setup();
  const {staff,invitation}=await inviteTeam(shop,role);
  await staff("teamAccept",invitation);
  const owner=(step,input={})=>shop(auth,{action:"table",input:{step,number:1,...input}});
  const current=async()=>(await owner("list")).tables[0];
  await owner("open");
  const credentials={number:1,slug:"loja-exemplo",token:(await current()).token};
  const guest=(step,input={})=>shop(null,{action:"table",input:{step,...credentials,...input}});
  const req={items:[{productId:"prod1",qty:2}],amount:5000,requestId:"a".repeat(32)};
  return {owner,current,guest,req,staff,data,shop};
}
test("mesa · pedido idempotente, estoque no aceite e encerramento preservado",async()=>{
  const {owner,current,guest,req,staff,data}=await tableFixture();
  const stock=()=>data.catalogs.loja1.inventory.items.prod1;
  data.catalogs.loja1.inventory={items:{prod1:{enabled:true,quantity:3,revision:1}}};
  await assert.rejects(guest("menu",{token:"fake"}),/inválido/);
  await assert.rejects(guest("send",{...req,amount:1}),/Valor/);
  await guest("send",req); await guest("send",req);
  assert.equal(stock().quantity,3);
  const t=await current();
  assert.equal(t.items.length,1);
  assert.equal(t.total,5000);
  const args={number:1,line:t.items[0].id,revision:t.revision};
  const kitchen=(await staff("teamDesk")).tables[0];
  assert.equal(kitchen.token,undefined);
  assert.equal(kitchen.total,undefined);
  assert.equal(kitchen.items[0].amount,undefined);
  await assert.rejects(staff("teamTable",{step:"close",...args}),/caixa/);
  await assert.rejects(owner("close",args),/pendentes/);
  await staff("teamTable",{step:"accept",...args});
  assert.equal(stock().quantity,1);
  await assert.rejects(owner("accept",args),/alterada/);
  await staff("teamTable",{...args,step:"ready",revision:(await current()).revision});
  await owner("serve",{...args,revision:(await current()).revision});
  await guest("help");await guest("bill");
  assert.equal((await current()).help,true);
  await assert.rejects(guest("send",{...req,requestId:"b".repeat(32)}),/fechamento/);
  await owner("close",{revision:(await current()).revision,method:"cash",amount:5000});
  await assert.rejects(guest("menu"),/encerrada/);
  await owner("open",{revision:(await current()).revision});
  await assert.rejects(guest("menu"),/inválido/);
  assert.equal((await current()).total,0);
  const receipt=Object.values(data.shopTableReceipts.loja1["2026-12-23"])[0];
  assert.equal((await owner("receipts")).total,5000);
  await assert.rejects(staff("teamTable",{step:"receipts"}),/Sem acesso/);
  assert.equal(receipt.total,5000);
  assert.equal(receipt.token,undefined);
  assert.equal(data.shopOrders,undefined);
});
test("mesa · sem saldo não inicia preparo e caixa não recebe itens recusados",async()=>{
  const {owner,current,guest,req,staff,data}=await tableFixture("cashier");
  await guest("send",req);
  const t=await current(),args={line:t.items[0].id,revision:t.revision,number:1};
  data.catalogs.loja1.inventory={items:{prod1:{enabled:true,quantity:1,revision:1}}};
  await assert.rejects(staff("teamTable",{step:"accept",...args}),/permitida/);
  await assert.rejects(owner("accept",args),/Estoque/);
  await owner("reject",args);
  assert.equal((await current()).total,0);
  await staff("teamTable",{step:"close",number:1,amount:0,method:"empty",revision:(await current()).revision});
  assert.ok((await current()).closed);
});
