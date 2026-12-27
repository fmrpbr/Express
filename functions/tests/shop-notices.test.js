"use strict";

// Avisos de status da loja própria: eventos por código+telefone com
// código+telefone) e lojista (dashboard) veem o link da corrida sem
// marco since, sem push inventado e sem vazar endereço/telefone.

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
  const query = (path, field, value) => ({
    once: async () => {
      const entries = Object.entries(node(path) || {})
        .filter(([, item]) => item?.[field] === value);
      return { val: () => structuredClone(Object.fromEntries(entries)) };
    },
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
      orderByChild: field => ({ equalTo: value => query(path, field, value) }),
    }),
  };
}

const NOW = Date.parse("2026-12-23T15:00:00-03:00");
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "Perto da praça",
};

function setup({ trackingFails = false } = {}) {
  const data = {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: { loja1: {
      slug: "loja-exemplo", name: "Loja Exemplo", whatsapp: "27999990000",
      hours: allWeek, paused: false, prepMinutes: 30, minOrderCents: 0,
      areas: [Tariffs.SEDE], cityId: "aracruz", city: "Aracruz",
      approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
    } },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: { loja1: {
      key: "loja-exemplo@exemplo.invalid", receiverName: "Loja Exemplo LTDA",
      city: "Aracruz", updatedAt: NOW, updatedBy: "loja1",
    } },
    shopSlugs: { "loja-exemplo": "loja1" },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
        description: "", priceCents: 2500, photoUrl: "", available: true, order: 1 } },
    } },
    orders: {},
  };
  let now = NOW;
  let tokenSeq = 0;
  const calls = [];
  // Mesmo contrato do orderCommand real: saveOrder cria a corrida open;
  // tracking gera/reaproveita token de 24h só para corrida open/run.
  const execute = async (auth, command) => {
    calls.push({ auth, command });
    if (command.action === "saveOrder") {
      data.orders.corrida1 = { orderCode: "EXP-CORRIDA1", status: "open",
        storeId: auth.uid, picked: false };
      return { ok: true, orderId: "corrida1" };
    }
    if (command.action === "tracking") {
      if (trackingFails) {
        const error = new Error("indisponível"); error.code = "unavailable";
        throw error;
      }
      const order = data.orders[command.orderId];
      assert.equal(auth.uid, order.storeId);
      assert.ok(["open", "run"].includes(order.status));
      if (!order.trackingToken || order.trackingExpiresAt <= now) {
        tokenSeq += 1;
        order.trackingToken = String(tokenSeq).padStart(64, "a");
        order.trackingExpiresAt = now + 86400000;
      }
      return { ok: true, orderId: command.orderId,
        token: order.trackingToken, storeDisplayName: "Loja Exemplo" };
    }
    throw new Error(`ação inesperada ${command.action}`);
  };
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => now, execute, null, { mercadoPagoFetch: mp.fetchImpl });
  return { data, shop, mp, confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId), calls, setNow: value => { now = value; },
    trackingCalls: () => calls.filter(c => c.command.action === "tracking").length };
}


async function createdOrder(shop, data, requestId = "req-aviso-1") {
  const created = await shop(null, { action: "createOrder", input: {
    slug: "loja-exemplo", requestId, channel: "loja-chat", confirmed: true,
    items: [{ productId: "prod1", qty: 1 }],
    customer, neighborhood: "Guanabara", notes: "",
  } });
  return { created, orderId: Object.keys(data.shopOrders)[0] };
}
const updates = (shop, created, extra = {}) => shop(null,
  { action: "orderUpdates", input: { code: created.code,
    phone: customer.phone, channel: "loja-chat", ...extra } });

test("eventos do pedido e da corrida só trazem novidades desde since", async () => {
  const { data, shop, setNow, confirmPaid } = setup();
  const { created, orderId } = await createdOrder(shop, data);

  // Criação já devolve o marco; nada de aviso duplicado do recebido.
  assert.equal(created.updates.latest.type, "order_received");
  let since = created.updates.nextSince;
  let result = await updates(shop, created, { since });
  assert.deepEqual(result.events, []);
  assert.equal(result.polling.active, true);
  assert.equal(result.polling.intervalSeconds, 20);
  assert.equal(result.pushAutomatic, false);

  setNow(NOW + 60000);
  await shop(null, { action: "reportPaid",
    input: { code: created.code, phone: customer.phone } });
  setNow(NOW + 120000);
  await confirmPaid(orderId);
  result = await updates(shop, created, { since });
  assert.deepEqual(result.events.map(e => e.type),
    ["pix_confirmed"]);
  assert.match(result.events[0].message, /Pix confirmado|Pagamento confirmado/);
  since = result.nextSince;
  assert.deepEqual((await updates(shop, created, { since })).events, []);

  setNow(NOW + 180000);
  await shop({ uid: "loja1" }, { action: "markPreparing", input: { orderId } });
  setNow(NOW + 240000);
  await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });
  result = await updates(shop, created, { since });
  assert.deepEqual(result.events.map(e => e.type),
    ["preparing", "ready", "courier_called"]);
  // Com corrida ativa, o aviso leva o link de rastreio; antes do
  // aceite nenhum motoboy é identificado.
  assert.match(result.events[2].message, /\/rastreio\/#track=[a-f0-9]{64}/);
  assert.equal(result.events[2].courierFirstName, null);
  assert.ok(!JSON.stringify(result).includes("Rua das Flores"));
  assert.ok(!JSON.stringify(result).includes("99999"));
  since = result.nextSince;

  // Aceite, coleta e chegada são horários reais da corrida.
  const corrida = data.orders.corrida1;
  corrida.status = "run";
  corrida.accepted = NOW + 300000;
  corrida.courierName = "Carlos Motoboy Exemplo";
  setNow(NOW + 300000);
  result = await updates(shop, created, { since });
  assert.deepEqual(result.events.map(e => e.type), ["courier_accepted"]);
  assert.equal(result.events[0].courierFirstName, "Carlos");
  assert.ok(!result.events[0].message.includes("Motoboy Exemplo"));
  since = result.nextSince;

  corrida.picked = NOW + 420000;
  setNow(NOW + 420000);
  result = await updates(shop, created, { since });
  assert.deepEqual(result.events.map(e => e.type), ["picked_up"]);
  assert.match(result.events[0].message, /coletou seu pedido e está a caminho/);
  assert.equal(result.delivery.picked, true);
  since = result.nextSince;

  // Chegada à loja não avisa; chegada ao destino, sim.
  corrida.arrivedAt = NOW + 480000;
  corrida.arrivalPhase = "to-pickup";
  setNow(NOW + 480000);
  assert.deepEqual((await updates(shop, created, { since })).events, []);
  corrida.arrivedAt = NOW + 540000;
  corrida.arrivalPhase = "to-delivery";
  setNow(NOW + 540000);
  result = await updates(shop, created, { since });
  assert.deepEqual(result.events.map(e => e.type), ["courier_arrived"]);
  assert.match(result.events[0].message, /chegou ao destino/);
  since = result.nextSince;

  corrida.status = "done";
  corrida.completed = NOW + 600000;
  setNow(NOW + 600000);
  result = await updates(shop, created, { since,
    ackEventIds: result.events.map(e => e.id) });
  assert.deepEqual(result.events.map(e => e.type), ["delivered"]);
  assert.equal(result.terminal, true);
  assert.equal(result.polling.active, false);
  // Ack do aviso anterior + consulta registrada para o dashboard.
  assert.equal(result.notice.lastChannel, "loja-chat");
  assert.equal(result.notice.lastSeenType, "courier_arrived");
  const listed = await shop({ uid: "loja1" },
    { action: "listOrders", input: {} });
  assert.equal(listed.orders[0].customerNotice.lastSeenLabel, "Motoboy chegou");
  assert.ok(listed.orders[0].customerNotice.lastCheckedAt >= NOW + 600000);
  assert.ok(!JSON.stringify(listed.orders[0].customerNotice).includes("#track="));
});

test("since numérico, telefone errado e marco inválido", async () => {
  const { data, shop, setNow, confirmPaid } = setup();
  const { created, orderId } = await createdOrder(shop, data, "req-aviso-2");
  setNow(NOW + 60000);
  await confirmPaid(orderId);
  const numeric = await updates(shop, created, { since: NOW });
  assert.deepEqual(numeric.events.map(e => e.type), ["pix_confirmed"]);
  await assert.rejects(updates(shop, created, { phone: "(27) 98888-0002" }),
    /não encontrado/);
  await assert.rejects(updates(shop, created, { since: "ontem" }),
    /Marco de avisos inválido/);
  await assert.rejects(updates(shop, created, { ackEventIds: "x" }),
    /Avisos vistos inválidos/);
});

test("cancelamento e expiração encerram a verificação", async () => {
  const { data, shop, setNow, confirmPaid } = setup();
  const { created, orderId } = await createdOrder(shop, data, "req-aviso-3");
  setNow(NOW + 60000);
  await shop({ uid: "loja1" },
    { action: "rejectOrder", input: { orderId, reason: "sem estoque" } });
  const rejected = await updates(shop, created,
    { since: created.updates.nextSince });
  assert.deepEqual(rejected.events.map(e => e.type), ["rejected"]);
  assert.equal(rejected.terminal, true);
  assert.equal(rejected.polling.active, false);
});
