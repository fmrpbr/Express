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

async function stocked(quantity = 2) {
  const {shop,data} = setup();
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
test("equipe: caixa confirma Pix e retirada sem conceder acesso de proprietário",async()=>{
  const {shop,order,data} = await stocked();
  const {staff,invitation} = await inviteTeam(shop,"cashier");
  await staff("teamAccept",invitation);
  const {id:orderId} = await order({paymentMethod:"pix"});
  assert.equal((await staff("teamDesk")).orders[0].total,5000);
  await staff("teamOrder",{step:"confirmPix",orderId});
  assert.equal(data.shopOrders[orderId].pixConfirmedBy,employee.uid);
  await shop(auth,{action:"markReady",input:{orderId}});
  await staff("teamOrder",{step:"markPickedUp",orderId});
  assert.equal(data.shopOrders[orderId].pickedUpBy,employee.uid);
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
