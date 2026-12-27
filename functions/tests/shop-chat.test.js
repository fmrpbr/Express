"use strict";

// Chat da loja (assistente na página pública): canal loja-chat com
// confirmação explícita, origem forçada, cotação no servidor,
// idempotência, acompanhamento/remarcar/cancelar e relatórios.
// Mesmo banco falso do shop.test.js (transação fria simulada).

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
        if (!parts(path).length) {
          for (const [child, value] of Object.entries(values)) setAt(child, value);
        } else {
          for (const [child, value] of Object.entries(values)) {
            setAt(`${path}/${child}`, value);
          }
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

const NOW = Date.parse("2026-12-23T15:00:00-03:00"); // quarta, 15h
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));

function seed() {
  return {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: { loja1: {
      slug: "loja-exemplo", name: "Loja Exemplo", hours: allWeek,
      paused: false, prepMinutes: 30, minOrderCents: 1000,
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
      categories: { cat1: { name: "Açaí", order: 1, active: true } },
      products: {
        acai: { categoryId: "cat1", name: "Açaí montável", description: "",
          priceCents: 1800, photoUrl: "", available: true, order: 1,
          optionGroups: [
            { id: "tamanho", name: "Tamanho", min: 1, max: 1, options: [
              { id: "300", name: "300 ml", priceCents: 0, available: true },
              { id: "500", name: "500 ml", priceCents: 500, available: true },
            ] },
            { id: "frutas", name: "Frutas", min: 0, max: 2, options: [
              { id: "banana", name: "Banana", priceCents: 0, available: true },
              { id: "kiwi", name: "Kiwi", priceCents: 300, available: false },
            ] },
          ] },
      },
    } },
  };
}

const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "",
};
const items = [{ productId: "acai", qty: 1, options: [
  { groupId: "tamanho", optionId: "500" },
  { groupId: "frutas", optionId: "banana" },
] }];
const chatOrder = (overrides = {}) => ({
  slug: "loja-exemplo", requestId: "chat-req-1", channel: "loja-chat",
  confirmed: true, items, customer, neighborhood: "Guanabara", notes: "",
  ...overrides,
});

function setup() {
  const data = seed();
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => NOW, null, null, { mercadoPagoFetch: mp.fetchImpl });
  return { data, shop, mp, confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId) };
}


test("getStorefront anuncia o chat da loja sem vazar Pix", async () => {
  const { shop } = setup();
  const store = await shop(null, { action: "getStorefront",
    input: { slug: "loja-exemplo" } });
  assert.equal(store.chat.channel, "loja-chat");
  assert.equal(store.chat.origin, "loja-chat");
  assert.equal(store.chat.label, "Chat da loja");
  assert.ok(!JSON.stringify(store).includes("loja-exemplo@exemplo.invalid"));
});

test("createOrder pelo chat exige confirmação e força origem loja-chat", async () => {
  const { data, shop } = setup();
  await assert.rejects(
    shop(null, { action: "createOrder", input: chatOrder({ confirmed: false }) }),
    error => {
      assert.equal(error.code, "failed-precondition");
      assert.equal(error.details?.needsConfirmation, true);
      assert.match(error.message, /chat da loja/);
      return true;
    });
  assert.equal(data.shopOrders, undefined); // sem "sim", nada é criado
  const order = await shop(null, {
    action: "createOrder",
    input: chatOrder({ origin: "instagram" }), // origem forçada p/ loja-chat
  });
  assert.equal(order.origin, "loja-chat");
  assert.equal(order.channel, "loja-chat");
  assert.equal(order.totalCents, 3000); // 1800 + 500 tamanho + 700 entrega
  assert.match(order.pixMessage, /Pix copia-e-cola/);
  assert.ok(!order.summaryMessage.includes("Rua das Flores"));
  assert.ok(!order.summaryMessage.includes("99999"));
  // Retry idempotente com o mesmo requestId devolve o mesmo pedido.
  const retry = await shop(null, { action: "createOrder", input: chatOrder() });
  assert.equal(retry.code, order.code);
  assert.equal(retry.duplicated, true);
  assert.equal(Object.keys(data.shopOrders).length, 1);
  // Dashboard do lojista identifica a origem (Veio de: Chat da loja).
  const { orders } = await shop({ uid: "loja1" },
    { action: "listOrders", input: {} });
  assert.equal(orders[0].origin, "loja-chat");
  assert.equal(orders[0].channel, "loja-chat");
});

test("cotação do chat monta com opções e taxa do servidor, sem criar pedido", async () => {
  const { data, shop } = setup();
  const quote = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items, neighborhood: "Guanabara",
  } });
  assert.equal(quote.canOrder, true);
  assert.equal(quote.itemsTotalCents, 2300);
  assert.equal(quote.deliveryFeeCents, 700);
  assert.equal(quote.totalCents, 3000);
  assert.match(quote.nextStep, /loja-chat/);
  assert.equal(data.shopOrders, undefined);
  // Montagem inválida continua erro, igual ao createOrder.
  await assert.rejects(shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", neighborhood: "Guanabara",
    items: [{ productId: "acai", qty: 1, options: [] }],
  } }), /Escolha uma opção em "Tamanho"/);
});

test("acompanhar, já paguei, remarcar e cancelar pelo chat", async () => {
  const { shop } = setup();
  const scheduledFor = NOW + 3 * 3600000;
  const order = await shop(null, {
    action: "createOrder", input: chatOrder({ scheduledFor }),
  });
  await assert.rejects(shop(null, { action: "orderStatus",
    input: { code: order.code, phone: "27988880000" } }), /não encontrado/);
  const reported = await shop(null, { action: "reportPaid",
    input: { code: order.code, phone: customer.phone } });
  assert.equal(reported.status, "awaiting_payment");
  const moved = await shop(null, { action: "rescheduleOrder",
    input: { code: order.code, phone: customer.phone,
      scheduledFor: NOW + 5 * 3600000 } });
  assert.equal(moved.scheduledFor, NOW + 5 * 3600000);
  const cancelled = await shop(null, { action: "cancelScheduled",
    input: { code: order.code, phone: customer.phone } });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.pix, null);
});

test("relatório separa a origem Chat da loja", async () => {
  const { shop, confirmPaid } = setup();
  await shop(null, { action: "trackVisit", input: {
    slug: "loja-exemplo", origin: "loja-chat", visitorId: "visitante-1",
  } });
  const order = await shop(null, { action: "createOrder", input: chatOrder() });
await confirmPaid(order.id);
  const stats = await shop({ uid: "loja1" },
    { action: "dashboard", input: { days: 7 } });
  const chat = stats.origins.find(o => o.origin === "loja-chat");
  assert.ok(chat);
  assert.equal(chat.visits, 1);
  assert.equal(chat.orders, 1);
  assert.equal(chat.paidOrders, 1);
  assert.equal(chat.revenueCents, 3000);
  assert.equal(chat.conversionPercent, 100);
});

test("loja incompleta não cria pedido pelo chat", async () => {
  const { data, shop } = setup();
  delete data.shopMercadoPago.loja1;
  await assert.rejects(
    shop(null, { action: "createOrder", input: chatOrder() }),
    /Mercado Pago|pagamento automático/);
  assert.equal(data.shopOrders, undefined);
});
