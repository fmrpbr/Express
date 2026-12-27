"use strict";

// Pedido do cliente pelo Muse: vínculo por código/link da loja,
// cotação sem criar pedido, confirmação explícita, mensagens prontas,
// status/remarcar/cancelar por código+telefone. Mesmo banco falso do
// shop.test.js (transação fria simulada).

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch } = require("./shop-fixture.cjs");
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
const museOrder = (overrides = {}) => ({
  slug: "loja-exemplo", requestId: "muse-req-1", channel: "muse",
  confirmed: true, items, customer, neighborhood: "Guanabara", notes: "",
  ...overrides,
});

function setup() {
  const data = seed();
  const shop = createShop(fakeDb(data), () => NOW, null, null, { mercadoPagoFetch: fakeMercadoPagoFetch().fetchImpl });
  return { data, shop };
}

test("museStore resolve código e link, entrega vínculo sem vazar Pix", async () => {
  const { shop } = setup();
  for (const input of [
    { code: "loja-exemplo" },
    { link: "https://www.expressentregas.com.br/loja/?loja=loja-exemplo&origem=muse" },
    { slug: "loja-exemplo" },
  ]) {
    const store = await shop(null, { action: "museStore", input });
    assert.equal(store.name, "Loja Exemplo");
    assert.equal(store.muse.code, "loja-exemplo");
    assert.equal(store.muse.origin, "muse");
    assert.match(store.muse.link, /origem=muse/);
    assert.match(store.muse.instruction, /Código da loja: loja-exemplo/);
    assert.ok(!JSON.stringify(store).includes("loja-exemplo@exemplo.invalid"));
    // Opções de montagem vêm para a conversa montar o item.
    assert.equal(store.products[0].optionGroups[0].min, 1);
  }
});

test("quoteCart cota com opções e taxa do servidor, sem criar pedido", async () => {
  const { data, shop } = setup();
  const quote = await shop(null, { action: "quoteCart", input: {
    code: "loja-exemplo", items, neighborhood: "Guanabara",
  } });
  assert.equal(quote.canOrder, true);
  assert.equal(quote.itemsTotalCents, 2300); // 1800 + 500 do tamanho
  assert.equal(quote.deliveryFeeCents, 700); // sede, tarifa do servidor
  assert.equal(quote.totalCents, 3000);
  assert.match(quote.confirmationMessage, /Total: R\$ 30,00/);
  assert.match(quote.confirmationMessage, /Posso confirmar/);
  assert.equal(data.shopOrders, undefined); // cotar não cria pedido
  // Sem bairro: só produtos, aviso pede o bairro, sem inventar taxa.
  const partial = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items,
  } });
  assert.equal(partial.deliveryFeeCents, null);
  assert.equal(partial.totalCents, null);
  assert.equal(partial.canOrder, false);
  assert.ok(partial.areas.length > 0);
  // Montagem inválida (sem tamanho obrigatório / opção que acabou) falha.
  await assert.rejects(shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", neighborhood: "Guanabara",
    items: [{ productId: "acai", qty: 1, options: [] }],
  } }), /Escolha uma opção em "Tamanho"/);
  await assert.rejects(shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", neighborhood: "Guanabara",
    items: [{ productId: "acai", qty: 1, options: [
      { groupId: "tamanho", optionId: "300" },
      { groupId: "frutas", optionId: "kiwi" },
    ] }],
  } }), /acabou/);
});

test("quoteCart avisa loja pausada e abaixo do mínimo sem fingir pedido", async () => {
  const { data, shop } = setup();
  data.storefronts.loja1.paused = true;
  data.storefronts.loja1.minOrderCents = 5000;
  const quote = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items, neighborhood: "Guanabara",
  } });
  assert.equal(quote.canOrder, false);
  assert.equal(quote.belowMinOrderCents, 2700);
  assert.ok(quote.warnings.some(w => /pausou/.test(w)));
  assert.ok(quote.warnings.some(w => /Pedido mínimo/.test(w)));
});

test("createOrder pelo Muse exige confirmação explícita e força origem", async () => {
  const { data, shop } = setup();
  await assert.rejects(
    shop(null, { action: "createOrder", input: museOrder({ confirmed: false }) }),
    error => {
      assert.equal(error.code, "failed-precondition");
      assert.equal(error.details?.needsConfirmation, true);
      return true;
    });
  assert.equal(data.shopOrders, undefined);
  const order = await shop(null, {
    action: "createOrder",
    input: museOrder({ origin: "instagram" }), // origem forçada p/ muse
  });
  assert.equal(order.origin, "muse");
  assert.equal(order.channel, "muse");
  assert.equal(order.totalCents, 3000);
  assert.match(order.summaryMessage, new RegExp(`Pedido ${order.code}`));
  assert.match(order.summaryMessage, /Açaí montável \(Banana, 500 ml\)/);
  assert.ok(!order.summaryMessage.includes("Rua das Flores"));
  assert.ok(!order.summaryMessage.includes("99999"));
  assert.match(order.pixMessage, /Pix copia-e-cola/);
  assert.ok(order.pixMessage.includes(order.pix.brCode));
  assert.match(order.pixMessage, /Loja Exemplo/);
  assert.match(order.statusMessage, /pagamento automático/);
  // Retry idempotente com o mesmo requestId devolve o mesmo pedido.
  const retry = await shop(null, { action: "createOrder", input: museOrder() });
  assert.equal(retry.code, order.code);
  assert.equal(retry.duplicated, true);
  assert.equal(Object.keys(data.shopOrders).length, 1);
  // Dashboard do lojista vê origem/canal para identificar o pedido.
  const { orders } = await shop({ uid: "loja1" },
    { action: "listOrders", input: {} });
  assert.equal(orders[0].origin, "muse");
  assert.equal(orders[0].channel, "muse");
  assert.equal(orders[0].pix.brCode, undefined); // lista não carrega BR Code
});

test("status, já paguei, remarcar e cancelar pelo Muse com código+telefone", async () => {
  const { shop } = setup();
  const scheduledFor = NOW + 3 * 3600000;
  const order = await shop(null, {
    action: "createOrder", input: museOrder({ scheduledFor }),
  });
  // Telefone errado não encontra (não vaza existência nem dados).
  await assert.rejects(shop(null, { action: "orderStatus",
    input: { code: order.code, phone: "27988880000" } }), /não encontrado/);
  const status = await shop(null, { action: "orderStatus",
    input: { code: order.code, phone: customer.phone } });
  assert.equal(status.status, "awaiting_payment");
  assert.match(status.statusMessage, /Agendado para/);
  assert.ok(status.pixMessage.includes(status.pix.brCode));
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
  assert.equal(cancelled.pixMessage, null);
  assert.match(cancelled.statusMessage, /cancelado/);
});

test("loja pendente não entrega catálogo nem cotação pelo Muse", async () => {
  const { data, shop } = setup();
  data.storefronts.loja1.approvalStatus = "pending";
  for (const action of [
    { action: "museStore", input: { code: "loja-exemplo" } },
    { action: "quoteCart", input: { slug: "loja-exemplo", items,
      neighborhood: "Guanabara" } },
    { action: "createOrder", input: museOrder() },
  ]) {
    await assert.rejects(shop(null, action), error => {
      assert.equal(error.details?.storeStatus, "pending");
      assert.ok(!error.message.includes("Açaí"));
      return true;
    });
  }
});
