"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch } = require("./shop-fixture.cjs");
const Tariffs = require("../tariffs");

// Banco falso no padrão dos testes da chatBridge, com transação,
// atualização multipath na raiz e consultas orderByChild.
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
        // Simula a conexão fria do SDK real: a função é chamada primeiro
        // com null (especulativo); abortar aí aborta de verdade, devolver
        // valor com dado existente no servidor faz repetir com o valor
        // real. Sem isso, o teste não pegava o 404 ao aprovar loja.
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

const NOW = Date.parse("2026-12-23T15:00:00-03:00"); // quarta, 15h em Aracruz
const PIX_KEY = "loja-exemplo@exemplo.invalid"; // chave fictícia de exemplo
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));

function seed() {
  return {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
      pendente: { name: "Loja Pendente", accessStatus: "pending", city: "Aracruz" },
    } },
    config: {},
    storefronts: {
      loja1: {
        slug: "loja-exemplo", name: "Loja Exemplo", description: "Lanches",
        whatsapp: "27999990000", hours: allWeek, paused: false,
        prepMinutes: 30, minOrderCents: 1000,
        areas: [Tariffs.SEDE, "Coqueiral (Bairros)"],
        cityId: "aracruz", city: "Aracruz", approvalStatus: "approved",
        createdAt: NOW, updatedAt: NOW,
      },
      loja2: {
        slug: "loja-pendente", name: "Loja Pendente", hours: allWeek,
        paused: false, areas: [Tariffs.SEDE], cityId: "aracruz",
        approvalStatus: "pending", createdAt: NOW, updatedAt: NOW,
      },
    },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: {
      loja1: { key: PIX_KEY, receiverName: "Loja Exemplo LTDA", city: "Aracruz",
        updatedAt: NOW, updatedBy: "loja1" },
    },
    shopSlugs: { "loja-exemplo": "loja1", "loja-pendente": "loja2" },
    catalogs: { loja1: {
      categories: {
        cat1: { name: "Lanches", order: 1, active: true },
        catOff: { name: "Fora de linha", order: 2, active: false },
      },
      products: {
        prod1: { categoryId: "cat1", name: "X-Exemplo", description: "",
          priceCents: 2500, photoUrl: "", available: true, order: 1 },
        prod2: { categoryId: "cat1", name: "Acabou", description: "",
          priceCents: 1000, photoUrl: "", available: false, order: 2 },
        prod3: { categoryId: "catOff", name: "Oculto", description: "",
          priceCents: 1000, photoUrl: "", available: true, order: 1 },
      },
    } },
  };
}

const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "Perto da praça",
};
const orderInput = (overrides = {}) => ({
  slug: "loja-exemplo", requestId: "req-1",
  items: [{ productId: "prod1", qty: 2 }],
  customer, neighborhood: "Guanabara", notes: "",
  ...overrides,
});

function setup(execute = null, options = {}) {
  const data = seed();
  let now = NOW;
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => now, execute, null,
    { mercadoPagoFetch: mp.fetchImpl, ...options });
  const confirmPaid = async order => {
    const paymentId = order.pix?.paymentId ||
      Object.values(data.shopOrders).find(o => o.id === order.id)?.pix?.paymentId;
    mp.payments.get(paymentId).status = "approved";
    return shop.mercadoPagoWebhook({ type: "payment", data: { id: paymentId } });
  };
  return { data, shop, mp, confirmPaid, setNow: value => { now = value; } };
}

test("public storefront exposes catalog and fees, never Pix or personal data", async () => {
  const { shop } = setup();
  const store = await shop(null, { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(store.name, "Loja Exemplo");
  assert.equal(store.acceptingOrders, true);
  assert.deepEqual(store.products.map(product => product.id), ["prod1"]);
  assert.deepEqual(store.categories.map(category => category.id), ["cat1"]);
  assert.deepEqual(store.areas.map(a => [a.zone, a.deliveryFeeCents, a.courierFeeCents]), [
    [Tariffs.SEDE, 700, 700],
    ["Coqueiral (Bairros)", 5000, 5000],
  ]);
  assert.equal(store.pixConfigured, true);
  assert.ok(!JSON.stringify(store).includes(PIX_KEY));
});

test("pending, blocked and unknown slugs are distinct public answers", async () => {
  const { data, shop } = setup();
  data.storefronts.loja2.whatsapp = "27999990000";
  data.storefrontPix.loja2 = { key: "pendente@exemplo.invalid",
    receiverName: "Loja Pendente", city: "Aracruz" };
  const failsWith = async (promise, code, storeStatus, pattern) => {
    await assert.rejects(promise, error => {
      assert.equal(error.code, code);
      assert.equal(error.details?.storeStatus, storeStatus);
      assert.match(error.message, pattern);
      // Nada da loja não aprovada vaza: nem Pix, nem telefone, nem catálogo.
      assert.ok(!error.message.includes("pendente@exemplo.invalid"));
      assert.ok(!error.message.includes("27999990000"));
      return true;
    });
  };
  for (const action of [
    { action: "getStorefront", input: { slug: "loja-pendente" } },
    { action: "deliveryZones", input: { slug: "loja-pendente" } },
    { action: "createOrder", input: orderInput({ slug: "loja-pendente" }) },
  ]) {
    await failsWith(shop(null, action), "failed-precondition", "pending",
      /foi criada e está aguardando aprovação da Express/);
  }
  data.storefronts.loja2.approvalStatus = "blocked";
  for (const action of [
    { action: "getStorefront", input: { slug: "loja-pendente" } },
    { action: "deliveryZones", input: { slug: "loja-pendente" } },
    { action: "createOrder", input: orderInput({ slug: "loja-pendente" }) },
  ]) {
    await failsWith(shop(null, action), "failed-precondition", "blocked",
      /está bloqueada na Express/);
  }
  for (const action of [
    { action: "getStorefront", input: { slug: "nao-existe" } },
    { action: "deliveryZones", input: { slug: "nao-existe" } },
    { action: "createOrder", input: orderInput({ slug: "nao-existe" }) },
  ]) {
    await assert.rejects(shop(null, action), error => {
      assert.equal(error.code, "not-found");
      assert.match(error.message, /não encontrada/);
      return true;
    });
  }
  // Aprovada continua abrindo normalmente.
  const store = await shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(store.acceptingOrders, true);
});

test("listStoreApprovals is admin-only and never leaks the full Pix key", async () => {
  const { data, shop } = setup();
  data.storefronts.loja2.city = "Aracruz";
  data.storefronts.loja2.whatsapp = "27999990000";
  data.storefrontPix.loja2 = { key: "pendente@exemplo.invalid",
    receiverName: "Loja Pendente", city: "Aracruz" };
  data.catalogs.loja2 = { categories: {}, products: {
    p1: { categoryId: "c1", name: "Item", priceCents: 1000 },
  } };
  data.storefronts.bloqueada = {
    slug: "loja-bloqueada", name: "Loja Bloqueada", city: "Aracruz",
    approvalStatus: "blocked", createdAt: NOW - 1000, updatedAt: NOW,
  };
  await assert.rejects(shop(null, { action: "listStoreApprovals", input: {} }),
    /administrador/);
  await assert.rejects(
    shop({ uid: "loja1" }, { action: "listStoreApprovals", input: {} }),
    /administrador/);
  await assert.rejects(
    shop({ uid: "loja1", token: { admin: false } },
      { action: "approveStore",
        input: { storeUid: "loja2", approvalStatus: "approved" } }),
    /administrador/);
  const admin = { uid: "admin1", token: { admin: true } };
  const { stores } = await shop(admin, { action: "listStoreApprovals", input: {} });
  // Pendente primeiro, bloqueada depois; aprovada fora da fila.
  assert.deepEqual(stores.map(s => s.slug), ["loja-pendente", "loja-bloqueada"]);
  const pending = stores[0];
  assert.equal(pending.name, "Loja Pendente");
  assert.equal(pending.city, "Aracruz");
  assert.equal(pending.approvalStatus, "pending");
  assert.equal(pending.createdAt, NOW);
  assert.equal(pending.productCount, 1);
  assert.equal(pending.pixConfigured, false);
  assert.equal(pending.hoursConfigured, true);
  const serialized = JSON.stringify(stores);
  assert.ok(!serialized.includes("pendente@exemplo.invalid"));
  // Admin gerencia a loja: contato e recebedor mascarado são visíveis.
  assert.equal(pending.whatsapp, "27999990000");
  assert.equal(pending.pixReceiverName, "Loja Pendente");
  assert.equal(pending.pixKeyMasked, "p***@exemplo.invalid");
  // Aprovar pela fila abre o link; bloquear fecha com estado próprio.
  await shop(admin, { action: "approveStore",
    input: { storeUid: pending.storeUid, approvalStatus: "approved" } });
  const opened = await shop(null,
    { action: "getStorefront", input: { slug: "loja-pendente" } });
  assert.equal(opened.name, "Loja Pendente");
  await shop(admin, { action: "approveStore",
    input: { storeUid: pending.storeUid, approvalStatus: "blocked" } });
  await assert.rejects(shop(null,
    { action: "getStorefront", input: { slug: "loja-pendente" } }),
    /bloqueada/);
});

test("admin manages every store: list all statuses and pause/resume", async () => {
  const { data, shop } = setup();
  const admin = { uid: "admin1", token: { admin: true } };
  const { stores } = await shop(admin, { action: "listStoreApprovals",
    input: { approvalStatuses: ["pending", "approved", "blocked"] } });
  assert.deepEqual(stores.map(s => s.slug).sort(),
    ["loja-exemplo", "loja-pendente"]);
  const approved = stores.find(s => s.slug === "loja-exemplo");
  assert.equal(approved.paused, false);
  assert.equal(approved.areasCount, 2);
  assert.ok(!JSON.stringify(stores).includes(PIX_KEY));
  await assert.rejects(shop({ uid: "loja1" },
    { action: "adminSetStorePaused", input: { storeUid: "loja1", paused: true } }),
    /administrador/);
  const paused = await shop(admin, { action: "adminSetStorePaused",
    input: { storeUid: "loja1", paused: true } });
  assert.equal(paused.paused, true);
  assert.equal(data.storefronts.loja1.paused, true);
  assert.equal(data.storefronts.loja1.approvalStatus, "approved");
  const publicStore = await shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(publicStore.paused, true);
  assert.equal(publicStore.acceptingOrders, false);
  await shop(admin, { action: "adminSetStorePaused",
    input: { storeUid: "loja1", paused: false } });
  assert.equal(data.storefronts.loja1.paused, false);
  await assert.rejects(shop(admin, { action: "adminSetStorePaused",
    input: { storeUid: "inexistente", paused: true } }), /não encontrada/);
});

test("saveStore não desfaz bloqueio/pausa do admin nem deixa slug órfão", async () => {
  const { data, shop } = setup();
  const auth = { uid: "loja1" };
  const admin = { uid: "admin1", token: { admin: true } };
  await shop(admin, { action: "approveStore",
    input: { storeUid: "loja1", approvalStatus: "blocked" } });
  await shop(admin, { action: "adminSetStorePaused",
    input: { storeUid: "loja1", paused: true } });
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo", areas: [Tariffs.SEDE],
    description: "Nova descrição",
  } });
  assert.equal(saved.storefront.approvalStatus, "blocked");
  assert.equal(saved.storefront.paused, true);
  assert.equal(saved.storefront.description, "Nova descrição");
  assert.equal(data.storefronts.loja1.reviewedBy, "admin1");
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "slug-novo", areas: [Tariffs.SEDE],
    whatsapp: "123",
  } }), /WhatsApp/);
  assert.equal(data.shopSlugs["slug-novo"], undefined);
  data.shopSlugs["slug-antigo"] = "loja1";
  await assert.rejects(shop(null,
    { action: "getStorefront", input: { slug: "slug-antigo" } }),
    /não encontrada/);
});

test("saveStore sem areas descarta zona extinta e só marca áreas no save explícito", async () => {
  const { data, shop } = setup();
  const auth = { uid: "loja1" };
  data.storefronts.loja1.areas = ["Zona Extinta", Tariffs.SEDE];
  delete data.storefronts.loja1.areasConfigured;
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo", description: "Horários salvos",
  } });
  assert.deepEqual(saved.storefront.areas, [Tariffs.SEDE]);
  assert.equal(saved.storefront.areasConfigured, false);
  const explicit = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo", areas: [Tariffs.SEDE],
  } });
  assert.equal(explicit.storefront.areasConfigured, true);
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", slug: "loja-exemplo", areas: ["Zona Extinta"],
  } }), /sem tarifa vigente/);
});

test("savePix manual foi removido e dado antigo é preservado", async () => {
  const { data, shop } = setup();
  const auth = { uid: "loja1" };
  await assert.rejects(shop(auth, { action: "savePix", input: {
    key: "+55 (27) 99999-0000", receiverName: "Loja Exemplo", city: "Aracruz",
  } }), /Pix manual foi removido/);
  assert.equal(data.storefrontPix.loja1.key, PIX_KEY);
});

test("createOrder prices items and delivery on the server, ignoring browser prices", async () => {
  const { data, shop } = setup();
  const result = await shop(null, { action: "createOrder", input: orderInput({
    items: [{ productId: "prod1", qty: 2, priceCents: 1, price: 0.01 }],
    totalCents: 1, deliveryFeeCents: 0,
  }) });
  assert.equal(result.status, "awaiting_payment");
  assert.equal(result.itemsTotalCents, 5000);
  assert.equal(result.deliveryFeeCents, 700);
  assert.equal(result.totalCents, 5700);
  assert.equal(result.pix.amountCents, 5700);
  assert.equal(result.pix.receiverName, "Loja Exemplo");
  assert.equal(result.pix.provider, "mercadopago");
  assert.equal(result.pix.txid, `EXP${result.code}`);
  assert.match(result.pix.brCode, /^000201MP-/);
  assert.ok(!result.pix.brCode.includes(PIX_KEY));
  const stored = Object.values(data.shopOrders)[0];
  assert.equal(stored.items[0].priceCents, 2500);
  assert.equal(stored.customer.phone, "27999990001");
  assert.equal(stored.requestId, "req-1");
  assert.equal(stored.deliveryOrderId, null);
  assert.equal(data.shopOrderCodes[result.code], stored.id);
});

test("createOrder resolves neighborhood zone and refuses unserved areas", async () => {
  const { shop } = setup();
  const coqueiral = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-coqueiral", neighborhood: "Coqueiral",
  }) });
  assert.equal(coqueiral.zone, "Coqueiral (Bairros)");
  assert.equal(coqueiral.deliveryFeeCents, 5000);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-zona-errada", neighborhood: "Coqueiral", selectedZone: Tariffs.SEDE,
  }) }), /região correspondente/);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-fora", neighborhood: "Santa Rosa", selectedZone: "Santa Rosa",
  }) }), /não entrega neste bairro/);
});

test("deliveryZones exposes every current zone/fee from the server tariff plan", async () => {
  const { shop } = setup();
  const result = await shop(null, { action: "deliveryZones", input: {} });
  const byZone = Object.fromEntries(result.areas.map(a => [a.zone, a.deliveryFeeCents]));
  // Tabela vigente completa (fallback sem config/), não a lista curta da demo.
  assert.equal(result.areas[0].zone, Tariffs.SEDE);
  assert.equal(byZone[Tariffs.SEDE], 700);
  assert.equal(byZone["Coqueiral (Bairros)"], 5000);
  assert.equal(byZone["Barra do Riacho"], 6000);
  assert.equal(byZone["Santa Rosa"], 6000);
  assert.equal(byZone["Vila do Riacho"], 7000);
  assert.ok(result.areas.length >= 20, `zonas: ${result.areas.length}`);
  for (const zone of ["Rancho Triunfo", "Jacupemba", "Fundão", "Guaraná"]) {
    assert.ok(zone in byZone, zone);
  }
  assert.ok(!JSON.stringify(result).includes(PIX_KEY));
  const bySlug = await shop(null, { action: "deliveryZones", input: { slug: "loja-exemplo" } });
  assert.deepEqual(bySlug.areas, result.areas);
});

test("store without configured areas serves every current zone; unknown zone refused", async () => {
  const { data, shop } = setup();
  delete data.storefronts.loja1.areas;
  const store = await shop(null, { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.ok(store.areas.length >= 20);
  const order = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-santa-rosa", neighborhood: "Santa Rosa", selectedZone: "Santa Rosa",
  }) });
  assert.equal(order.deliveryFeeCents, 6000);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-zona-inexistente", neighborhood: "Nárnia", selectedZone: "Nárnia",
  }) }), /não entrega neste bairro|sem tarifa/);
});

test("createOrder is idempotent by requestId", async () => {
  const { data, shop } = setup();
  const first = await shop(null, { action: "createOrder", input: orderInput() });
  const retry = await shop(null, { action: "createOrder", input: orderInput() });
  assert.equal(retry.code, first.code);
  assert.equal(retry.duplicated, true);
  assert.equal(Object.keys(data.shopOrders).length, 1);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    items: [{ productId: "prod1", qty: 1 }],
  }) }), /reutilizado com outros dados/);
});

test("paused, closed, below-minimum and unavailable orders are refused", async () => {
  const paused = setup();
  paused.data.storefronts.loja1.paused = true;
  await assert.rejects(
    paused.shop(null, { action: "createOrder", input: orderInput() }), /pausou os pedidos/);
  const store = await paused.shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(store.paused, true);
  assert.equal(store.acceptingOrders, false);

  const closed = setup();
  closed.data.storefronts.loja1.hours = { "3": { open: "08:00", close: "12:00" } };
  await assert.rejects(
    closed.shop(null, { action: "createOrder", input: orderInput() }), /fechada neste horário/);

  const { shop } = setup();
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-indisponivel", items: [{ productId: "prod2", qty: 1 }],
  }) }), /não está disponível/);
  const minimum = setup();
  minimum.data.storefronts.loja1.minOrderCents = 6000;
  await assert.rejects(
    minimum.shop(null, { action: "createOrder", input: orderInput() }),
    /abaixo do valor mínimo/);
});

test("public status needs code + phone and hides the full address", async () => {
  const { shop } = setup();
  const created = await shop(null, { action: "createOrder", input: orderInput() });
  const status = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: "27999990001" } });
  assert.equal(status.status, "awaiting_payment");
  assert.equal(status.neighborhood, "Guanabara");
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes("Rua das Flores"));
  assert.ok(!serialized.includes("27999990001"));
  // Com código+telefone o cliente recupera o copia-e-cola p/ pagar.
  assert.match(status.pix.brCode, /^000201MP-/);
  await assert.rejects(shop(null, { action: "orderStatus",
    input: { code: created.code, phone: "27988880001" } }), /não encontrado/);
});

test("reportPaid não confirma manual; webhook confirma automático", async () => {
  const { data, shop, confirmPaid } = setup();
  const created = await shop(null, { action: "createOrder", input: orderInput() });
  const reported = await shop(null, { action: "reportPaid",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(reported.status, "awaiting_payment");
  const orderId = Object.keys(data.shopOrders)[0];
  await assert.rejects(shop({ uid: "loja1" },
    { action: "confirmPix", input: { orderId } }), /confirma sozinho/);
  const result = await confirmPaid(created);
  assert.equal(result.confirmed, true);
  const confirmed = Object.values(data.shopOrders)[0];
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.pixStatus, "confirmed");
  assert.equal(confirmed.expiresAt, null);
});

test("unpaid orders expire lazily and via expireDue, without dispatch", async () => {
  const { data, shop, setNow } = setup();
  const created = await shop(null, { action: "createOrder", input: orderInput() });
  setNow(NOW + 31 * 60 * 1000);
  const status = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(status.status, "expired");
  const orderId = Object.keys(data.shopOrders)[0];
  await assert.rejects(shop({ uid: "loja1" },
    { action: "confirmPix", input: { orderId } }), /confirma sozinho/);
  await assert.rejects(shop(null, { action: "reportPaid",
    input: { code: created.code, phone: customer.phone } }), /expirou/);

  const second = setup();
  await second.shop(null, { action: "createOrder", input: orderInput() });
  second.setNow(NOW + 31 * 60 * 1000);
  assert.deepEqual(await second.shop.expireDue(), { expired: 1 });
  assert.deepEqual(await second.shop.expireDue(), { expired: 0 });
});

test("markReady calls the courier through execute with loja-propria origin", async () => {
  const calls = [];
  const execute = async (auth, command) => {
    calls.push({ auth, command });
    return { ok: true, orderId: "corrida1" };
  };
  const { data, shop, confirmPaid } = setup(execute);
  data.orders = { corrida1: { orderCode: "EXP-CORRIDA1", status: "open" } };
  const created = await shop(null, { action: "createOrder", input: orderInput() });
  const orderId = Object.keys(data.shopOrders)[0];
  await confirmPaid(created);
  await shop({ uid: "loja1" }, { action: "markPreparing", input: { orderId } });
  const ready = await shop({ uid: "loja1" }, { action: "markReady", input: { orderId } });
  assert.equal(ready.status, "dispatched");
  assert.equal(ready.deliveryOrderId, "corrida1");
  assert.equal(ready.delivery.orderCode, "EXP-CORRIDA1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth.uid, "loja1");
  assert.equal(calls[0].command.action, "saveOrder");
  assert.equal(calls[0].command.requestId, `shop-${orderId}`);
  assert.equal(calls[0].command.input.manualOrigin, "loja-propria");
  assert.equal(calls[0].command.input.expectedFee, 7);
  assert.equal(calls[0].command.input.selectedZone, Tariffs.SEDE);
  assert.equal(calls[0].command.input.clientNeighborhood, "Guanabara");
  assert.match(calls[0].command.input.notes, new RegExp(`Loja própria ${created.code}`));
  const again = await shop({ uid: "loja1" }, { action: "callCourier", input: { orderId } });
  assert.equal(again.deliveryOrderId, "corrida1");
  assert.equal(calls.length, 1);
  const status = await shop(null, { action: "orderStatus",
    input: { code: created.code, phone: customer.phone } });
  assert.equal(status.status, "dispatched");
  assert.equal(status.delivery.status, "open");
});

test("fee change blocks dispatch until the store accepts it", async () => {
  let attempts = 0;
  const execute = async (auth, command) => {
    attempts += 1;
    if (command.input.expectedFee !== undefined) {
      const error = new Error("O valor da corrida mudou.");
      error.code = "failed-precondition";
      throw error;
    }
    return { ok: true, orderId: "corrida2" };
  };
  const { data, shop, confirmPaid } = setup(execute);
  const createdOrder = await shop(null, { action: "createOrder", input: orderInput() });
  const orderId = Object.keys(data.shopOrders)[0];
  await confirmPaid(createdOrder);
  await assert.rejects(shop({ uid: "loja1" },
    { action: "markReady", input: { orderId } }), /valor da corrida mudou/);
  assert.equal(data.shopOrders[orderId].status, "ready");
  const dispatched = await shop({ uid: "loja1" }, { action: "callCourier",
    input: { orderId, acceptFeeChange: true } });
  assert.equal(dispatched.status, "dispatched");
  assert.equal(attempts, 2);
});

test("store setup flow: pending until admin approval, Pix stays masked", async () => {
  const { data, shop } = setup();
  const auth = { uid: "loja2" };
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Outra Loja", slug: "outra-loja", areas: [Tariffs.SEDE],
    approvalStatus: "approved", // lojista não se aprova
  } });
  assert.equal(saved.storefront.approvalStatus, "pending");
  await assert.rejects(shop(null,
    { action: "getStorefront", input: { slug: "outra-loja" } }),
    /aguardando aprovação da Express/);
  await assert.rejects(shop(auth, { action: "approveStore",
    input: { storeUid: "loja2", approvalStatus: "approved" } }), /administrador/);
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Outra Loja", slug: "loja-exemplo", areas: [Tariffs.SEDE],
  } }), /já está em uso/);

  const pix = await shop(auth, { action: "connectMercadoPago", input: {
    accessToken: "APP_USR-bom-token-9999",
    publicKey: "APP_USR-publica-9999",
  } });
  assert.equal(pix.connected, true);
  assert.equal(pix.cardReady, true);
  const category = await shop(auth, { action: "saveCategory",
    input: { name: "Geral", order: 1 } });
  const product = await shop(auth, { action: "saveProduct", input: {
    categoryId: category.id, name: "Item", priceCents: 1500,
  } });
  assert.equal(product.priceCents, 1500);
  await shop({ uid: "admin1", token: { admin: true } }, { action: "approveStore",
    input: { storeUid: "loja2", approvalStatus: "approved" } });
  const store = await shop(null, { action: "getStorefront", input: { slug: "outra-loja" } });
  assert.equal(store.acceptingOrders, true);
  assert.equal(store.products[0].name, "Item");
  const mine = await shop(auth, { action: "myStore", input: {} });
  assert.ok(!JSON.stringify(mine).includes("APP_USR-bom-token-9999"));
  assert.equal(data.shopSlugs["loja-pendente"], undefined);
  await shop(auth, { action: "setPaused", input: { paused: true } });
  assert.equal(data.storefronts.loja2.paused, true);
});

test("reject, list own orders, rate limit and unknown action", async () => {
  const { data, shop } = setup();
  await shop(null, { action: "createOrder", input: orderInput() });
  const orderId = Object.keys(data.shopOrders)[0];
  const rejected = await shop({ uid: "loja1" }, { action: "rejectOrder",
    input: { orderId, reason: "Sem estoque" } });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.rejectReason, "Sem estoque");
  const mine = await shop({ uid: "loja1" }, { action: "listOrders", input: {} });
  assert.equal(mine.orders.length, 1);
  assert.equal(mine.orders[0].customer.street, "Rua das Flores");
  const other = await shop({ uid: "loja2" }, { action: "listOrders", input: {} });
  assert.equal(other.orders.length, 0);

  const limited = setup();
  const crypto = require("node:crypto");
  const phoneHash = crypto.createHash("sha256").update("27999990001").digest("hex");
  limited.data.shopPhoneOrders = { loja1: { [phoneHash]:
    Object.fromEntries([1, 2, 3, 4, 5].map(index => [`old${index}`, NOW - 60000])) } };
  await assert.rejects(
    limited.shop(null, { action: "createOrder", input: orderInput() }),
    /Muitos pedidos/);
  await assert.rejects(shop(null, { action: "nada", input: {} }), /não suportada/);
});

const acaiGroups = [
  { id: "tamanho", name: "Tamanho", min: 1, max: 1, options: [
    { id: "300ml", name: "300 ml", priceCents: 0 },
    { id: "500ml", name: "500 ml", priceCents: 500 },
    { id: "700ml", name: "700 ml", priceCents: 900 },
  ] },
  { id: "cobertura", name: "Cobertura", min: 0, max: 2, options: [
    { id: "leite-ninho", name: "Leite ninho", priceCents: 0 },
    { id: "nutella", name: "Nutella", priceCents: 400 },
  ] },
  { id: "frutas", name: "Frutas", min: 0, max: 3, options: [
    { id: "banana", name: "Banana", priceCents: 0 },
    { id: "morango", name: "Morango", priceCents: 300 },
    { id: "kiwi", name: "Kiwi", priceCents: 300, available: false },
  ] },
  { id: "complementos", name: "Complementos", min: 0, max: 3, options: [
    { id: "granola", name: "Granola", priceCents: 0 },
    { id: "pacoca", name: "Paçoca", priceCents: 200 },
  ] },
];

async function seedAcai(shop) {
  const auth = { uid: "loja1" };
  const saved = await shop(auth, { action: "saveProduct", input: {
    id: "acai", categoryId: "cat1", name: "Açaí montável", priceCents: 1800,
    optionGroups: acaiGroups,
  } });
  assert.equal(saved.optionGroups.length, 4);
  return saved;
}

test("montagem de açaí: grupos no catálogo público e preço com adicionais no servidor", async () => {
  const { shop } = setup();
  await seedAcai(shop);
  const store = await shop(null, { action: "getStorefront", input: { slug: "loja-exemplo" } });
  const acai = store.products.find(product => product.id === "acai");
  assert.deepEqual(acai.optionGroups.map(group => group.name),
    ["Tamanho", "Cobertura", "Frutas", "Complementos"]);
  // Opção indisponível some da vitrine pública.
  assert.ok(!JSON.stringify(acai.optionGroups).includes("Kiwi"));

  const order = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-acai",
    items: [{ productId: "acai", qty: 2, note: "sem açúcar", options: [
      { groupId: "tamanho", optionId: "500ml" },
      { groupId: "cobertura", optionId: "nutella" },
      { groupId: "cobertura", optionId: "leite-ninho" },
      { groupId: "frutas", optionId: "banana" },
      { groupId: "frutas", optionId: "morango" },
      { groupId: "complementos", optionId: "granola" },
      { groupId: "complementos", optionId: "pacoca" },
    ] }],
  }) });
  // Unidade: 1800 + 500 + 400 + 0 + 0 + 300 + 0 + 200 = 3200; 2 un. = 6400.
  assert.equal(order.items[0].basePriceCents, 1800);
  assert.equal(order.items[0].priceCents, 3200);
  assert.equal(order.itemsTotalCents, 6400);
  assert.equal(order.totalCents, 6400 + 700);
  assert.equal(order.items[0].options.length, 7);
  assert.ok(order.items[0].options.some(option => option.name === "Nutella" && option.priceCents === 400));
});

test("montagem inválida é recusada: obrigatório, limite, inexistente e indisponível", async () => {
  const { shop } = setup();
  await seedAcai(shop);
  const attempt = (requestId, options) => shop(null, { action: "createOrder", input: orderInput({
    requestId, items: [{ productId: "acai", qty: 1, options }],
  }) });
  await assert.rejects(attempt("req-sem-tamanho", [
    { groupId: "frutas", optionId: "banana" },
  ]), /Escolha uma opção em "Tamanho"/);
  await assert.rejects(attempt("req-dois-tamanhos", [
    { groupId: "tamanho", optionId: "300ml" },
    { groupId: "tamanho", optionId: "500ml" },
  ]), /só uma opção em "Tamanho"/);
  await assert.rejects(attempt("req-frutas-demais", [
    { groupId: "tamanho", optionId: "300ml" },
    { groupId: "frutas", optionId: "banana" },
    { groupId: "frutas", optionId: "morango" },
    { groupId: "frutas", optionId: "kiwi" },
  ]), /acabou|no máximo/);
  await assert.rejects(attempt("req-inexistente", [
    { groupId: "tamanho", optionId: "1l" },
  ]), /não existe mais/);
  await assert.rejects(attempt("req-indisponivel", [
    { groupId: "tamanho", optionId: "300ml" },
    { groupId: "frutas", optionId: "kiwi" },
  ]), /acabou/);
  // Mesmo produto em duas montagens diferentes entra como duas linhas.
  const order = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-duas-montagens",
    items: [
      { productId: "acai", qty: 1, options: [{ groupId: "tamanho", optionId: "300ml" }] },
      { productId: "acai", qty: 1, options: [{ groupId: "tamanho", optionId: "700ml" }] },
    ],
  }) });
  assert.equal(order.items.length, 2);
  assert.equal(order.itemsTotalCents, 1800 + 2700);
});

test("saveProduct valida grupos de opções", async () => {
  const { shop } = setup();
  const auth = { uid: "loja1" };
  await assert.rejects(shop(auth, { action: "saveProduct", input: {
    id: "x1", categoryId: "cat1", name: "X", priceCents: 1000,
    optionGroups: [{ id: "g", name: "G", min: 2, max: 1,
      options: [{ id: "a", name: "A", priceCents: 0 }] }],
  } }), /máximo do grupo/);
  await assert.rejects(shop(auth, { action: "saveProduct", input: {
    id: "x2", categoryId: "cat1", name: "X", priceCents: 1000,
    optionGroups: [{ id: "g", name: "G", min: 0, max: 1,
      options: [{ id: "a", name: "A", priceCents: -1 }] }],
  } }), /Preço adicional inválido/);
});

test("dashboard: cupom percentual, limite de uso e retry idempotente", async () => {
  const { shop, data: dbData, confirmPaid } = setup();
  const auth = { uid: "loja1" };
  const coupon = await shop(auth, { action: "saveCoupon", input: {
    code: "bemvindo10", type: "percent", value: 10, minOrderCents: 1000, maxUses: 1,
  } });
  assert.equal(coupon.code, "BEMVINDO10");
  const order = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-cupom", couponCode: "bemvindo10",
  }) });
  // 2 x R$25 = R$50; -10% = R$45 + entrega sede R$7 = R$52.
  assert.equal(order.discountCents, 500);
  assert.equal(order.totalCents, 5200);
  assert.equal(order.pix.amountCents, 5200);
  const retry = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-cupom", couponCode: "BEMVINDO10",
  }) });
  assert.equal(retry.duplicated, true);
  assert.equal(dbData.shopCoupons.loja1[coupon.id].usedCount, 1);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-cupom-2", couponCode: "BEMVINDO10",
    customer: { ...customer, phone: "(27) 99999-0002" },
  }) }), /limite de usos/);
});

test("dashboard: cupom fixo, mínimo, vencido e inexistente", async () => {
  const { shop } = setup();
  const auth = { uid: "loja1" };
  await shop(auth, { action: "saveCoupon", input: {
    code: "MENOS5", type: "fixed", value: 500, minOrderCents: 6000,
  } });
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-min", couponCode: "MENOS5",
  }) }), /valor mínimo deste cupom/);
  await shop(auth, { action: "saveCoupon", input: {
    code: "VELHO", type: "percent", value: 10, endsAt: NOW - 1000,
  } });
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-velho", couponCode: "VELHO",
  }) }), /já venceu/);
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-nada", couponCode: "NAOEXISTE",
  }) }), /não encontrado/);
});

test("dashboard: pausa temporária, configurações da loja e destaque", async () => {
  const { shop } = setup();
  const auth = { uid: "loja1" };
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo", category: "Lanches", coverUrl: "https://exemplo.invalid/capa.jpg",
    pickupAddress: "Rua A, 10 - Centro", phone: "(27) 3333-0000",
    pauseUntil: NOW + 3600000, settings: { notifyNewOrder: false },
  } });
  assert.equal(saved.storefront.category, "Lanches");
  assert.equal(saved.storefront.settings.notifyNewOrder, false);
  assert.equal(saved.storefront.settings.notifyPix, true);
  assert.ok(saved.zones.length >= 20);
  const pub = await shop(null, { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(pub.paused, true);
  assert.equal(pub.acceptingOrders, false);
  assert.equal(pub.category, "Lanches");
  assert.ok(!JSON.stringify(pub).includes(PIX_KEY));
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput() }),
    /pausou os pedidos/);
  const product = await shop(auth, { action: "saveProduct", input: {
    id: "prod1", categoryId: "cat1", featured: true,
  } });
  assert.equal(product.featured, true);
});

test("dashboard: teste automático, importCatalog e números do dia", async () => {
  const { shop, data: dbData, confirmPaid } = setup();
  const auth = { uid: "loja1" };
  const pix = await shop(auth, { action: "mercadoPagoTest", input: {} });
  assert.equal(pix.amountCents, 1);
  assert.match(pix.brCode, /^000201MP-/);
  assert.ok(!("key" in pix)); // chave só dentro do BR Code de pagamento
  await assert.rejects(shop(auth, { action: "importCatalog", input: { rows: [
    { name: "Novo Item", category: "Novidades", priceCents: 1500 },
    { name: "X-Exemplo", category: "Lanches", priceCents: 1000 },
  ] } }), /duplicado/);
  assert.ok(!Object.values(dbData.catalogs.loja1.products)
    .some(product => product.name === "Novo Item"));
  const imported = await shop(auth, { action: "importCatalog", input: { rows: [
    { name: "Novo Item", category: "Novidades", priceCents: 1500 },
  ] } });
  assert.deepEqual(imported, { imported: 1, categoriesCreated: 1 });

  const order = await shop(null, { action: "createOrder", input: orderInput() });
  await confirmPaid(order);
  const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
  assert.equal(dash.today.orders, 1);
  assert.equal(dash.today.revenueCents, order.totalCents);
  assert.equal(dash.today.preparing, 1);
  assert.equal(dash.period.avgTicketCents, order.totalCents);
  assert.equal(dash.period.topProducts[0].name, "X-Exemplo");
  assert.equal(dash.period.topProducts[0].qty, 2);
});

test("approveStore works on cold transaction (speculative null is not 404)", async () => {
  // Regressão 2026-12-23: aprovar a loja pendente na aba Aprovações
  // respondia "Loja própria não encontrada." porque a transação recebia
  // null especulativo na conexão fria e abortava. O fakeDb simula isso
  // em toda transação; aqui o cenário exato da tela.
  const { data, shop } = setup();
  const admin = { uid: "admin1", token: { admin: true } };
  const { stores } = await shop(admin, { action: "listStoreApprovals", input: {} });
  const pending = stores.find(s => s.slug === "loja-pendente");
  const approved = await shop(admin, { action: "approveStore",
    input: { storeUid: pending.storeUid, approvalStatus: "approved" } });
  assert.equal(approved.approvalStatus, "approved");
  assert.equal(data.storefronts.loja2.approvalStatus, "approved");
  const blocked = await shop(admin, { action: "approveStore",
    input: { storeUid: pending.storeUid, approvalStatus: "blocked" } });
  assert.equal(blocked.approvalStatus, "blocked");
  const back = await shop(admin, { action: "approveStore",
    input: { storeUid: pending.storeUid, approvalStatus: "pending" } });
  assert.equal(back.approvalStatus, "pending");
  // Loja inexistente de verdade continua not-found.
  await assert.rejects(shop(admin, { action: "approveStore",
    input: { storeUid: "nao-existe", approvalStatus: "approved" } }),
    error => error.code === "not-found");
});

test("scheduled order validates lead time and store hours, keeps Pix window open", async () => {
  const { data, shop } = setup();
  const scheduledFor = NOW + 3 * 3600000; // 18h, loja aberta até 22h
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-agendado", scheduledFor, origin: "instagram" }) });
  assert.equal(order.scheduledFor, scheduledFor);
  assert.equal(order.origin, "instagram");
  assert.ok(order.expiresAt > NOW + 30 * 60000);
  assert.match(order.message, /agendado/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-cedo", scheduledFor: NOW + 10 * 60000 }) }),
    /antecedência/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-fechado",
      scheduledFor: Date.parse("2026-12-24T23:30:00-03:00") }) }),
    /fechada no horário/);
  await assert.rejects(shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-longe", scheduledFor: NOW + 30 * 86400000 }) }),
    /no máximo 7 dias/);
  data.storefronts.loja1.schedulingEnabled = false;
  await assert.rejects(shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-sem-agenda", scheduledFor }) }),
    /não aceita pedidos agendados/);
});

test("customer can reschedule and cancel a scheduled order with code and phone", async () => {
  const { shop } = setup();
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-remarcar", scheduledFor: NOW + 3 * 3600000 }) });
  const moved = await shop(null, { action: "rescheduleOrder", input: {
    code: order.code, phone: customer.phone, scheduledFor: NOW + 4 * 3600000 } });
  assert.equal(moved.scheduledFor, NOW + 4 * 3600000);
  await assert.rejects(shop(null, { action: "cancelScheduled", input: {
    code: order.code, phone: "(27) 99999-9999" } }), /não encontrado/);
  const cancelled = await shop(null, { action: "cancelScheduled", input: {
    code: order.code, phone: customer.phone } });
  assert.equal(cancelled.status, "cancelled");
});

test("courier is not called too early for a scheduled order", async () => {
  let dispatched = 0;
  const execute = async () => { dispatched += 1; return { orderId: "corrida-1" }; };
  const { shop, setNow, confirmPaid } = setup(execute);
  const auth = { uid: "loja1" };
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-cedo-motoboy", scheduledFor: NOW + 3 * 3600000 }) });
  const listed = await shop(auth, { action: "listOrders", input: {} });
  const orderId = listed.orders[0].id;
  await confirmPaid(order);
  await assert.rejects(shop(auth, { action: "markPreparing", input: { orderId } }),
    /cedo para preparar/);
  await assert.rejects(shop(auth, { action: "callCourier", input: { orderId } }),
    /cedo para chamar o motoboy/);
  assert.equal(dispatched, 0);
  setNow(NOW + 3 * 3600000 - 20 * 60000); // 20 min antes: hora de preparar/chamar
  await shop(auth, { action: "markPreparing", input: { orderId } });
  const ready = await shop(auth, { action: "markReady", input: { orderId } });
  assert.equal(ready.status, "dispatched");
  assert.equal(dispatched, 1);
  assert.equal(order.scheduledFor, NOW + 3 * 3600000);
});

test("trackVisit dedupes visitor per day/origin and dashboard reports origins", async () => {
  const { data, shop, confirmPaid } = setup();
  const visit = visitorId => shop(null, { action: "trackVisit",
    input: { slug: "loja-exemplo", origin: "whatsapp", visitorId } });
  assert.equal((await visit("visitante-1")).counted, true);
  assert.equal((await visit("visitante-1")).counted, false);
  assert.equal((await visit("visitante-2")).counted, true);
  assert.ok(!JSON.stringify(data.shopStats).includes("visitante"));
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-origem", origin: "whatsapp" }) });
  const auth = { uid: "loja1" };
  const listed = await shop(auth, { action: "listOrders", input: {} });
  await confirmPaid(order);
  const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
  const whatsapp = dash.origins.find(entry => entry.origin === "whatsapp");
  assert.equal(whatsapp.visits, 2);
  assert.equal(whatsapp.orders, 1);
  assert.equal(whatsapp.paidOrders, 1);
  assert.equal(whatsapp.revenueCents, order.totalCents);
  assert.equal(whatsapp.conversionPercent, 50);
  await assert.rejects(shop(null, { action: "trackVisit",
    input: { slug: "loja-exemplo", origin: "origem com espaço", visitorId: "v" } }),
    /Origem/);
});

test("entrega grátis/desconto/preço da loja: cliente paga menos, motoboy recebe cheio", async () => {
  const calls = [];
  const execute = async (auth, command) => {
    calls.push(command);
    return { orderId: `corrida-${calls.length}` };
  };
  const { data, shop, confirmPaid } = setup(execute);
  const auth = { uid: "loja1" };
  // Grátis: cliente 0, motoboy 700, loja banca 700.
  data.storefronts.loja1.deliveryDiscount = { type: "free", value: 0, minOrderCents: 0 };
  const free = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-gratis" }) });
  assert.equal(free.deliveryFeeCents, 0);
  assert.equal(free.courierFeeCents, 700);
  assert.equal(free.deliveryDiscountCents, 700);
  assert.equal(free.totalCents, 5000);
  assert.match(free.summaryMessage, /Entrega \(Guanabara.*Grátis/);
  const listed = await shop(auth, { action: "listOrders", input: {} });
  await confirmPaid(free);
  await shop(auth, { action: "callCourier", input: { orderId: listed.orders[0].id } });
  assert.equal(calls[0].input.expectedFee, 7); // valor cheio, nunca 0
  const dash = await shop(auth, { action: "dashboard", input: { days: 7 } });
  assert.equal(dash.period.courierFeesCents, 700);
  assert.equal(dash.period.deliveryDiscountCents, 700);
  assert.equal(dash.period.customerDeliveryFeesCents, 0);
  // Percentual com pedido mínimo: abaixo não promete, acima aplica.
  data.storefronts.loja1.deliveryDiscount =
    { type: "percent", value: 50, minOrderCents: 6000 };
  const below = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 2 }],
    neighborhood: "Guanabara" } });
  assert.equal(below.deliveryFeeCents, 700);
  assert.match(below.summaryMessage, /50% de desconto na entrega em pedidos a partir de/);
  const above = await shop(null, { action: "quoteCart", input: {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 3 }],
    neighborhood: "Guanabara" } });
  assert.equal(above.deliveryFeeCents, 350);
  assert.equal(above.courierFeeCents, 700);
  // Preço definido pela loja acima da tarifa: diferença fica com a
  // loja, motoboy continua recebendo 700.
  data.storefronts.loja1.deliveryDiscount =
    { type: "price", value: 1000, minOrderCents: 0 };
  const priced = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-preco-loja" }) });
  assert.equal(priced.deliveryFeeCents, 1000);
  assert.equal(priced.courierFeeCents, 700);
  assert.equal(priced.deliveryAdjustmentCents, -300);
  assert.equal(priced.totalCents, 6000);
  // saveStore valida a configuração.
  await assert.rejects(shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo",
    deliveryDiscount: { type: "percent", value: 150, minOrderCents: 0 } } }),
    /Percentual/);
  const saved = await shop(auth, { action: "saveStore", input: {
    name: "Loja Exemplo",
    deliveryDiscount: { type: "fixed", value: 200, minOrderCents: 3000 } } });
  assert.deepEqual(saved.storefront.deliveryDiscount,
    { type: "fixed", value: 200, minOrderCents: 3000, passExtraPercent: 0 });
  // Repasse do excedente: cobra 1000, tabela 700, repassa 50% dos 300.
  data.storefronts.loja1.deliveryDiscount =
    { type: "price", value: 1000, minOrderCents: 0, passExtraPercent: 50 };
  const shared = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-repasse" }) });
  assert.equal(shared.courierBaseFeeCents, 700);
  assert.equal(shared.courierExtraCents, 150);
  assert.equal(shared.courierFeeCents, 850); // piso da tabela + extra
  assert.equal(shared.deliveryFeeCents, 1000);
});

test("cupom de entrega é custo da loja e não reduz o valor do motoboy", async () => {
  const calls = [];
  const execute = async (auth, command) => {
    calls.push(command);
    return { orderId: "corrida-cupom" };
  };
  const { data, shop, confirmPaid } = setup(execute);
  const auth = { uid: "loja1" };
  const coupon = await shop(auth, { action: "saveCoupon", input: {
    code: "FRETE3", type: "fixed", value: 300, scope: "delivery",
    minOrderCents: 0, startsAt: null, endsAt: null, maxUses: null,
    active: true } });
  assert.equal(coupon.scope, "delivery");
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ requestId: "req-cupom-frete", couponCode: "FRETE3" }) });
  assert.equal(order.deliveryFeeCents, 400);
  assert.equal(order.courierFeeCents, 700);
  assert.equal(order.couponDeliveryDiscountCents, 300);
  assert.equal(order.couponProductDiscountCents, 0);
  assert.equal(order.totalCents, 5400);
  assert.match(order.summaryMessage, /Cupom na entrega: - R\$ 3,00 \(custo da loja\)/);
  const listed = await shop(auth, { action: "listOrders", input: {} });
  await confirmPaid(order);
  await shop(auth, { action: "callCourier", input: { orderId: listed.orders[0].id } });
  assert.equal(calls[0].input.expectedFee, 7);
  assert.ok(data.shopOrders);
  await assert.rejects(shop(auth, { action: "saveCoupon", input: {
    code: "X1", type: "fixed", value: 100, scope: "tudo" } }), /Escopo/);
});

test("A fila de lojas pagina datas iguais sem duplicar e conserva o resumo global", async () => {
  const {data, shop} = setup();
  data.storefronts = Object.fromEntries(Array.from({length:103}, (_, i) =>
    ["s" + i, {name:"Loja " + i, createdAt:NOW, approvalStatus:"pending"}]));
  const page = after => shop({uid:"adm", token:{admin:true}},
    {action:"listStoreApprovals", input:{after}});
  const first = await page();
  assert.equal(first.stores.length,100);
  const last = await page(first.next);
  assert.equal(last.next,null);
  assert.equal(last.summary.pending,103);
  assert.equal(new Set([...first.stores,...last.stores].map(s=>s.storeUid)).size,103);
  await assert.rejects(page("removida"), /fila mudou/);
});

test("shopPushStatus confere somente o cadastro da própria loja e retorna indicadores", async () => {
  const {data,shop}=setup();
  const subscriptionId="a".repeat(64);
  data.pushSubscriptions={loja1:{[subscriptionId]:{deviceId:"device",endpoint:"privado"}}};
  data.pushPreferences={loja1:{enabled:false}};
  data.storefronts.loja1.settings={notifyNewOrder:false};
  const request={action:"shopPushStatus",input:{subscriptionId,deviceId:"device",uid:"loja1"}};
  await assert.rejects(shop(null,request),/Entre/);
  assert.deepEqual(await shop({uid:"loja1"},request),{registered:true,enabled:false,newOrders:false});
  data.profiles.stores.loja2={accessStatus:"approved"};
  assert.equal((await shop({uid:"loja2"},request)).registered,false);
  request.input.deviceId="other";
  assert.equal((await shop({uid:"loja1"},request)).registered,false);
});

test("Destaques por plano, exceção, expiração e preservação de estrelas", async()=>{
  const {data,shop} = setup();
  const auth = {uid:"loja1"};
  const benefits = require("../shop-highlights");
  assert.equal(benefits({planId:"profissional"},NOW).limit,5);
  assert.equal(benefits({planId:"premium"},NOW).limit,10);
  assert.equal(benefits({planId:"premium",end:NOW},NOW).limit,2);
  data.shopSubscriptions={stores:{loja1:{planId:"inicial"}}};
  data.storefronts.loja1.spotlight=true;
  const list=async()=> (await shop(null,{action:"marketplace"})).stores.find(s=>s.slug==="loja-exemplo");
  assert.equal((await list()).spotlight,false);
  data.shopSubscriptions.grants={loja1:{features:["spotlight"]}};
  assert.equal((await list()).spotlight,true);
  const star=(id,featured=true)=>shop(auth,{action:"saveProduct",input:{id,categoryId:"cat1",name:"Item",priceCents:100,featured}});
  await star("item1"); await star("item2");
  await assert.rejects(star("item3"),/Limite de 2/);
  await star("item1"); await star("item2",false); await star("item3");
  await assert.rejects(shop(auth,{action:"deliveryCampaign",input:{}}),/Premium/);
});

test("Destaques separam visualização, clique e visita sem duplicação",async()=>{
  const {shop}=setup();
  for(const metric of ["views","clicks","visits"]){
    const track=()=>shop(null,{action:"trackVisit",input:{slug:"loja-exemplo",origin:"destaque",visitorId:"v1",metric}});
    assert.equal((await track()).counted,true);
    assert.equal((await track()).counted,false);
  }
  const row=(await shop({uid:"loja1"},{action:"dashboard",input:{days:7}})).origins.find(o=>o.origin==="destaque");
  assert.deepEqual([row.views,row.clicks,row.visits],[1,1,1]);
});

test("Impulsionamento exige oferta, loja e aprovação única pelo administrador",async()=>{
  const {shop,data,setNow}=setup();
  const offer={days:1,priceCents:500};
  const request=()=>shop({uid:"loja1"},{action:"manageBoost",input:{operation:"request",...offer}});
  await assert.rejects(request(),/Oferta/);
  data.config.shopMarketplace={boost:{enabled:true,...offer}};
  const ad=await request();
  await assert.rejects(request(),/Já existe/);
  const approve=token=>shop({uid:"admin",token},{action:"manageBoost",input:{operation:"approve",storeUid:"loja1",requestedAt:ad.requestedAt}});
  await assert.rejects(approve({}),/administrador/);
  await approve({admin:true});
  await assert.rejects(approve({admin:true}),/indisponível/);
  const active=async()=> (await shop(null,{action:"marketplace"})).stores.find(s=>s.slug==="loja-exemplo").sponsored;
  assert.equal(await active(),true);
  setNow(NOW+86400000);
  assert.equal(await active(),false);
});

function feeFixture(){
  const ctx=setup(),admin={uid:"adm",token:{admin:true,auth_time:NOW/1000}},owner={uid:"loja1"};
  const send=(auth,input)=>ctx.shop(auth,{action:"weeklyFees",input});
  const manage=(operation,revision,extra)=>send(admin,{storeUid:"loja1",operation,revision,...extra});
  const store=(operation,revision,extra)=>send(owner,{operation,revision,...extra});
  const register=()=>manage("receiver",0,{pix:PIX_KEY,confirm:PIX_KEY,cnpj:"67731179000128"});
  const init=async()=>{
    await register();
    const cfg=await manage("enable",0);
    return store("accept",1,{version:cfg.version,weekday:4});
  };
  const ride={storeId:"loja1",status:"done",created:NOW+1,completed:NOW+100,courierId:"courier",fee:7};
  return {...ctx,manage,store,send,owner,register,init,ride};
}

test("Taxa Express desligada por padrão, Pix protegido e controle administrativo isolado",async()=>{
  const {store,manage,send,owner,register,data}=feeFixture();
  assert.equal((await store("view")).enabled,false);
  assert.equal(data.expressWeeklyFees,undefined);
  await assert.rejects(store("enable",0),/administrador/);
  await assert.rejects(send(owner,{storeUid:"loja2"}),/administrador/);
  await assert.rejects(manage("enable",0),/Pix empresarial/);
  await assert.rejects(send({uid:"adm",token:{admin:true}},{storeUid:"loja1",operation:"receiver"}),/novamente/);
  await register();
  await assert.rejects(register(),/Já existe/);
  assert.equal((await manage("enable",0)).active,false);
  assert.equal((await send({uid:"loja2"},{})).enabled,false);
  await assert.rejects(store("accept",1,{weekday:9}),/termos/);
  assert.equal((await store("view")).receiver,"");
  await assert.rejects(manage("disable",0),/atualização/);
  await manage("disable",1);
  data.shopSubscriptions={stores:{loja1:{founder:true}}};
  await assert.rejects(manage("enable",2),/isento/);
});

test("Taxa Express considera uma vez cada entrega elegível e exige baixa administrativa",async()=>{
  const {store,manage,data,init,ride,setNow}=feeFixture();
  await init();
  data.storeOrders={loja1:{a:ride,b:{...ride,manualOrigin:"loja-propria",paymentMethod:"cash"},
    c:{...ride,serviceType:"roundtrip"},old:{...ride,created:NOW-100},
    x:{...ride,status:"cancelled"},other:{...ride,storeId:"loja2"},
    collect:{...ride,fulfillment:"pickup"},parent:{...ride,status:"route_done"}}};
  setNow(NOW+200);
  const open=await store("view");
  assert.equal(open.bills[0].cents,300);
  assert.equal(open.bills[0].brCode,undefined);
  assert.equal((await store("view")).revision,open.revision);
  const {txid,cents}=open.bills[0], input={txid,cents};
  await assert.rejects(store("report",open.revision,input),/aberta/);
  setNow(Date.parse("2026-12-24T00:00:00-03:00"));
  const due=await store("view");
  assert.match(due.bills[0].brCode,/54043.00/);
  await assert.rejects(store("report",due.revision,{...input,cents:1}),/alterada/);
  const sent=await store("report",due.revision,input);
  assert.equal(sent.bills[0].status,"reported");
  assert.equal(sent.bills[0].brCode,undefined);
  await assert.rejects(store("confirm",sent.revision,input),/administrador/);
  const paid=await manage("confirm",sent.revision,{...input,reason:"teste-1234"});
  assert.equal(paid.bills[0].status,"paid");
  await assert.rejects(manage("confirm",sent.revision,input),/atualização/);
  assert.deepEqual(data.storeOrders.loja1.a,ride);
});

test("Taxa Express preserva fatura após pausa, intervalo isento e próxima mudança de dia",async()=>{
  const {init,ride,manage,store,data,setNow}=feeFixture();
  const first=await init();
  const changed=await store("weekday",first.revision,{weekday:1});
  assert.equal(changed.next,"2026-12-24");
  data.storeOrders={loja1:{a:ride}};
  setNow(NOW+300);
  const paused=await manage("disable",changed.revision);
  data.storeOrders.loja1.b={...ride,created:NOW+400,completed:NOW+500};
  setNow(NOW+600);
  const enabled=await manage("enable",paused.revision);
  assert.equal(enabled.active,false);
  await store("accept",enabled.revision,{version:first.version,weekday:1});
  data.storeOrders.loja1.c={...ride,created:NOW+700,completed:NOW+800};
  setNow(NOW+900);
  assert.deepEqual((await store("view")).bills.map(b=>[b.due,b.cents]),[["2026-12-28",100],["2026-12-24",100]]);
});

test("Pix consolidado só usa corridas abertas do mesmo titular e da própria loja",async()=>{
  const {store,ride,data}=feeFixture();
  const order={...ride,paymentPix:{holder:"Teste",key:PIX_KEY}};
  data.storeOrders={loja1:{a:order,b:order}};
  const pix=()=>store("courierPix",0,{ids:["a","b"],cents:1400});
  assert.equal((await pix()).cents,1400);
  for(const patch of [{paid:true},{paymentStatus:"reported"},{storeId:"loja2"},{courierId:"outro"},{fee:8}]){
    data.storeOrders.loja1.b={...order,...patch};
    await assert.rejects(pix());
  }
});

test("plano Inicial limita ativação, cupom e importação; exceções individuais são respeitadas", async () => {
  const {shop,data} = setup(null, {commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const call = (action,input) => shop({uid:"loja1"},{action,input});
  data.shopSubscriptions = {stores:{loja1:{plan:defaults.inicial}}};
  const products = data.catalogs.loja1.products;
  const base = {categoryId:"cat1",name:"Produto",priceCents:100};
  for (const product of Object.values(products)) product.available = false;
  for (let i = 0; i < 30; i++) products["active"+i] = {...base,available:true};
  await assert.rejects(call("saveProduct",base),/30 produtos ativos/);
  const paused = await call("saveProduct",{...base,available:false});
  await assert.rejects(call("saveProduct",{id:paused.id,available:true}),/30 produtos ativos/);
  const coupon = {code:"TESTE",type:"percent",value:10};
  await assert.rejects(call("saveCoupon",coupon),/não inclui cupons/);
  const batch = {rows:[{name:"Novo",priceCents:123}]};
  await assert.rejects(call("importCatalog",batch),/não inclui importação/);
  data.shopSubscriptions.grants = {loja1:{features:["import","coupons"]}};
  await assert.rejects(call("importCatalog",batch),/30 produtos ativos/);
  data.shopSubscriptions.grants.loja1.products = 31;
  assert.equal((await call("importCatalog",batch)).imported,1);
  assert.equal((await call("saveCoupon",coupon)).code,"TESTE");
});

test("aprovação sem identidade confiável aguarda revisão; primeiro cadastro concede 30 dias uma vez", async () => {
  const {shop,data,setNow} = setup(null, {commercialPlans:true});
  const call = (auth,action,input={}) => shop(auth,{action,input});
  const admin = {uid:"admin1",token:{admin:true}};
  const owner = {uid:"loja1"};
  data.storefronts.loja1.approvalStatus = "pending";
  const approve = () => call(admin,"approveStore",{storeUid:"loja1",approvalStatus:"approved"});
  await approve();
  // Sem CNPJ nem vínculo confiável, aprovar não concede teste.
  assert.equal(data.storefronts.loja1.commercialTrial,undefined);
  assert.equal(data.storefronts.loja1.commercialTrialReview,"sem-identidade-confiavel");
  let pendingView = (await call(owner,"mySubscription")).current;
  assert.equal(pendingView.trial,null);
  assert.equal(pendingView.trialReview.status,"pending");
  assert.equal(pendingView.commercialState.id,"teste-em-revisao");
  await call(admin,"adminTrialReviewDecision",{uid:"loja1",decision:"distinct",
    reason:"Primeiro cadastro conferido",decisionId:"primeiro-loja1",
    expectedVersion:data.shopSubscriptions.trialReviews.loja1.version});
  const end = NOW + 30 * 86400000;
  assert.equal(data.storefronts.loja1.commercialTrial.trialEnd,end);
  assert.equal((await call(owner,"mySubscription")).current.name,"Profissional");
  assert.equal((await call(owner,"weeklyFees")).exempt,true);
  setNow(end-1);
  await approve();
  data.storefronts.loja1.paymentConfig = {cash:{enabled:true}};
  const input = orderInput({paymentMethod:"cash"});
  await call(null,"createOrder",input);
  setNow(end);
  assert.equal((await call(owner,"mySubscription")).current.phase,"Aguardando escolha");
  assert.equal((await call(null,"getStorefront",{slug:input.slug})).paused,true);
  assert.equal((await call(null,"createOrder",input)).duplicated,true);
  await assert.rejects(call(null,"createOrder",{...input,requestId:"novo"}),/escolha do plano/);
});

test("aviso de vencimento segue o relógio do servidor e some após a adesão", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const call = (action,input={}) => shop({uid:"loja1"},{action,input});
  const end = NOW + 30 * 86400000;
  data.storefronts.loja1.commercialTrial = {start:NOW,trialEnd:end,
    plan:require("../shop-subscriptions").defaults.profissional};
  let current = (await call("mySubscription")).current;
  assert.equal(current.trial.planName,"Profissional");
  assert.equal(current.trial.daysRemaining,30);
  assert.equal(current.trial.warn,false);
  setNow(end - 7 * 86400000);
  current = (await call("mySubscription")).current;
  assert.equal(current.trial.phase,"last7");
  assert.equal(current.trial.daysRemaining,7);
  assert.equal(current.trial.warn,true);
  setNow(end - 60000);
  current = (await call("mySubscription")).current;
  assert.equal(current.trial.phase,"lastDay");
  assert.equal(current.trial.daysRemaining,1);
  setNow(end);
  current = (await call("mySubscription")).current;
  assert.equal(current.phase,"Aguardando escolha");
  assert.equal(current.trial.phase,"expired");
  assert.equal(current.trial.awaitingChoice,true);
  const offer = await call("previewPlanChoice");
  const plan = offer.plans.find(p=>p.id==="profissional");
  await call("choosePlan",{planId:"profissional",version:plan.version,
    activeIds:offer.items.map(p=>p.id),terms:offer.terms,accepted:true});
  current = (await call("mySubscription")).current;
  assert.equal(current.trial,null);
  assert.equal(current.canChange,true);
});

test("4.0.2 prorrogação admin do teste e estado comercial formal", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  const owner = {uid:"loja1"};
  const call = (auth,action,input={}) => shop(auth,{action,input});
  data.storefronts.loja1.approvalStatus = "pending";
  // Aguardando aprovação: estado formal sem pedidos, antes de qualquer teste.
  let adminView = await call(admin,"adminSubscriptions");
  assert.equal(adminView.stores.find(s=>s.uid==="loja1").commercialState.id,
    "aguardando-aprovacao");
  await call(admin,"approveStore",{storeUid:"loja1",approvalStatus:"approved"});
  assert.equal(data.storefronts.loja1.commercialTrial,undefined);
  await call(admin,"adminTrialReviewDecision",{uid:"loja1",decision:"distinct",
    reason:"Primeiro cadastro conferido",decisionId:"primeiro-prorrogacao",
    expectedVersion:data.shopSubscriptions.trialReviews.loja1.version});
  const end = NOW + 30 * 86400000;
  let current = (await call(owner,"mySubscription")).current;
  assert.equal(current.commercialState.id,"teste");
  assert.equal(current.commercialState.acceptsOrders,true);
  const extend = (input={}) => call(admin,"adminExtendTrial",
    {uid:"loja1",days:7,reason:"Loja pediu mais tempo",decisionId:"prorrogacao-1",
     expectedTrialEnd:end,...input});
  // Lojista não prorroga; dias/motivo validados no servidor.
  await assert.rejects(call(owner,"adminExtendTrial",
    {uid:"loja1",days:7,reason:"x",decisionId:"prorrogacao-x",expectedTrialEnd:end}),
    /administrador/);
  await assert.rejects(extend({days:0}),/Dias de prorrogação/);
  await assert.rejects(extend({days:91}),/Dias de prorrogação/);
  await assert.rejects(extend({reason:""}),/Texto inválido/);
  const done = await extend();
  assert.equal(done.trialEnd,end + 7 * 86400000);
  assert.equal(done.duplicated,false);
  assert.equal(data.storefronts.loja1.commercialTrial.trialEnd,end + 7 * 86400000);
  assert.equal(data.storefronts.loja1.commercialTrial.start,NOW);
  const records = Object.values(data.shopSubscriptions.trialEligibility)
    .filter(r=>r.storeUids?.loja1);
  assert.ok(records.length && records.every(r=>r.trialEnd===end + 7 * 86400000));
  // Repetir a mesma decisão não prorroga de novo; tela desatualizada barra.
  const again = await extend();
  assert.equal(again.duplicated,true);
  assert.equal(again.trialEnd,end + 7 * 86400000);
  await assert.rejects(extend({decisionId:"prorrogacao-2"}),/teste mudou/);
  const history = Object.values(data.shopSubscriptions.history)
    .filter(e=>e.trialExtension);
  assert.equal(history.length,1);
  assert.equal(history[0].by,"admin1");
  // No fim prorrogado ainda é teste; depois, aguardando escolha sem pedidos.
  setNow(end + 7 * 86400000 - 1);
  current = (await call(owner,"mySubscription")).current;
  assert.equal(current.commercialState.id,"teste");
  setNow(end + 7 * 86400000);
  current = (await call(owner,"mySubscription")).current;
  assert.equal(current.commercialState.id,"aguardando-escolha");
  assert.equal(current.commercialState.acceptsOrders,false);
  // Prorrogar depois do vencimento conta de hoje e reabre o teste.
  const reopened = await call(admin,"adminExtendTrial",
    {uid:"loja1",days:3,reason:"Retomada combinada",decisionId:"prorrogacao-3",
     expectedTrialEnd:end + 7 * 86400000});
  assert.equal(reopened.trialEnd,end + 10 * 86400000);
  current = (await call(owner,"mySubscription")).current;
  assert.equal(current.commercialState.id,"teste");
  // Com contrato, prorrogação de teste é recusada e o estado é o plano.
  setNow(end + 10 * 86400000);
  const offer = await call(owner,"previewPlanChoice");
  const plan = offer.plans.find(p=>p.id==="inicial");
  await call(owner,"choosePlan",{planId:"inicial",version:plan.version,
    activeIds:offer.items.map(p=>p.id).slice(0,30),terms:offer.terms,accepted:true});
  current = (await call(owner,"mySubscription")).current;
  assert.equal(current.commercialState.id,"inicial");
  await assert.rejects(call(admin,"adminExtendTrial",
    {uid:"loja1",days:7,reason:"x",decisionId:"prorrogacao-4",
     expectedTrialEnd:end + 10 * 86400000}),/contrato/);
});

test("um teste por estabelecimento: recadastro, titular, slug, CNPJ e filiais", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  const call = (auth,action,input={}) => shop(auth,{action,input});
  const approve = uid => call(admin,"approveStore",{storeUid:uid,approvalStatus:"approved"});
  const addStore = (uid,slug,profile={}) => {
    data.profiles.stores[uid] = {name:"Loja "+uid,accessStatus:"approved",city:"Aracruz",...profile};
    data.storefronts[uid] = {slug,name:"Loja "+uid,hours:allWeek,paused:false,
      areas:[Tariffs.SEDE],cityId:"aracruz",approvalStatus:"pending",
      whatsapp:"27999990000",pickupAddress:"Rua Igual, 1",createdAt:NOW,updatedAt:NOW};
    data.shopSlugs[slug] = uid;
  };
  const confirmFirst = uid => call(admin,"adminTrialReviewDecision",
    {uid,decision:"distinct",reason:"Primeiro cadastro conferido",
     decisionId:"primeiro-"+uid,
     expectedVersion:data.shopSubscriptions.trialReviews[uid].version});
  data.storefronts.loja1.approvalStatus = "pending";
  await approve("loja1");
  assert.equal(data.storefronts.loja1.commercialTrial,undefined);
  await confirmFirst("loja1");
  const originalEnd = NOW + 30 * 86400000;
  assert.equal(data.storefronts.loja1.commercialTrial.trialEnd,originalEnd);
  // Nova conta/titular com o mesmo endereço, dez dias depois: mesmo prazo.
  setNow(NOW + 10 * 86400000);
  addStore("lojaNova","loja-exemplo");
  await approve("lojaNova");
  assert.equal(data.storefronts.lojaNova.commercialTrial.start,NOW);
  assert.equal(data.storefronts.lojaNova.commercialTrial.trialEnd,originalEnd);
  // Estabelecimento distinto (mesmo nome/telefone/endereço): teste próprio.
  addStore("lojaDistinta","loja-distinta");
  data.storefronts.lojaDistinta.name = data.storefronts.loja1.name;
  await approve("lojaDistinta");
  assert.equal(data.storefronts.lojaDistinta.commercialTrial,undefined);
  await confirmFirst("lojaDistinta");
  assert.equal(data.storefronts.lojaDistinta.commercialTrial.trialEnd,
    NOW + 40 * 86400000);
  // Mesmo CNPJ, conta e slug novos: CNPJ não prova titularidade, então
  // não vincula nem concede — pendência para o administrador vincular.
  // Filial (CNPJ 0002): período próprio.
  addStore("matriz","matriz",{legal:{document:"11.222.333/0001-81"}});
  await approve("matriz");
  const matrizEnd = data.storefronts.matriz.commercialTrial.trialEnd;
  addStore("matrizNova","matriz-nova",{legal:{document:"11222333000181"}});
  await approve("matrizNova");
  assert.equal(data.storefronts.matrizNova.commercialTrial,undefined);
  assert.equal(data.storefronts.matrizNova.commercialTrialReview,"cnpj-ja-utilizado");
  const pendency = (await call(admin,"adminSubscriptions")).trialReviews
    .find(r=>r.uid==="matrizNova");
  assert.equal(pendency.previous[0].uid,"matriz");
  assert.equal(pendency.previous[0].trial.trialEnd,matrizEnd);
  await call(admin,"adminTrialReviewDecision",{uid:"matrizNova",decision:"link",
    previousUid:"matriz",reason:"Mesmo estabelecimento conferido",
    decisionId:"vinculo-matriz",expectedVersion:pendency.version,
    expectedTrialEnd:matrizEnd});
  assert.equal(data.storefronts.matrizNova.commercialTrial.trialEnd,matrizEnd);
  assert.equal(data.storefronts.matrizNova.commercialTrialReview,null);
  addStore("filial","filial",{legal:{document:"11.222.333/0002-62"}});
  setNow(NOW + 20 * 86400000);
  await approve("filial");
  assert.equal(data.storefronts.filial.commercialTrial.trialEnd,NOW + 50 * 86400000);
  // CPF do titular não funde lojas distintas do mesmo dono.
  addStore("donoA","dono-a",{legal:{document:"529.982.247-25"}});
  addStore("donoB","dono-b",{legal:{document:"529.982.247-25"}});
  await approve("donoA");
  await confirmFirst("donoA");
  setNow(NOW + 25 * 86400000);
  await approve("donoB");
  await confirmFirst("donoB");
  assert.equal(data.storefronts.donoB.commercialTrial.trialEnd,NOW + 55 * 86400000);
  // Registro de elegibilidade sem dado pessoal.
  const registry = JSON.stringify(data.shopSubscriptions.trialEligibility);
  assert.ok(!registry.includes("11222333") && !registry.includes("529982247"));
});

test("troca de slug registra alias e recadastro com endereço novo não renova", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  const call = (auth,action,input={}) => shop(auth,{action,input});
  data.storefronts.loja1.approvalStatus = "pending";
  await call(admin,"approveStore",{storeUid:"loja1",approvalStatus:"approved"});
  await call(admin,"adminTrialReviewDecision",{uid:"loja1",decision:"distinct",
    reason:"Primeiro cadastro conferido",decisionId:"primeiro-slug",
    expectedVersion:data.shopSubscriptions.trialReviews.loja1.version});
  const end = data.storefronts.loja1.commercialTrial.trialEnd;
  setNow(NOW + 5 * 86400000);
  await call({uid:"loja1"},"saveStore",{slug:"loja-renomeada"});
  data.profiles.stores.outra = {name:"Outra",accessStatus:"approved",city:"Aracruz"};
  data.storefronts.outra = {...data.storefronts.loja1,approvalStatus:"pending",
    reviewedAt:null,commercialTrial:null,slug:"loja-renomeada"};
  await call(admin,"approveStore",{storeUid:"outra",approvalStatus:"approved"});
  assert.equal(data.storefronts.outra.commercialTrial.trialEnd,end);
});

test("aprovações simultâneas com mesmo CNPJ concedem um único período", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  const call = uid => shop(admin,{action:"approveStore",
    input:{storeUid:uid,approvalStatus:"approved"}});
  for (const uid of ["simA","simB"]) {
    data.profiles.stores[uid] = {name:uid,accessStatus:"approved",city:"Aracruz",
      legal:{document:"11.222.333/0001-81"}};
    data.storefronts[uid] = {slug:uid.toLowerCase(),name:uid,hours:allWeek,
      areas:[Tariffs.SEDE],cityId:"aracruz",approvalStatus:"pending",
      createdAt:NOW,updatedAt:NOW};
  }
  await Promise.all([call("simA"),call("simB")]);
  const granted = ["simA","simB"].filter(uid=>data.storefronts[uid].commercialTrial);
  const pending = ["simA","simB"].filter(uid=>!data.storefronts[uid].commercialTrial);
  assert.equal(granted.length,1);
  assert.equal(data.storefronts[granted[0]].commercialTrial.trialEnd,NOW + 30 * 86400000);
  assert.equal(data.storefronts[pending[0]].commercialTrialReview,"cnpj-ja-utilizado");
  const records = Object.values(data.shopSubscriptions.trialEligibility);
  assert.equal(new Set(records.map(r=>r.trialEnd)).size,1);
});

test("legado sem identificação preserva a situação e sinaliza revisão", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  data.storefronts.loja1.approvalStatus = "pending";
  data.storefronts.loja1.reviewedAt = NOW - 86400000;
  await shop(admin,{action:"approveStore",
    input:{storeUid:"loja1",approvalStatus:"approved"}});
  assert.equal(data.storefronts.loja1.commercialTrial,undefined);
  assert.equal(data.storefronts.loja1.commercialTrialReview,"legado-sem-identificacao");
  const queue = await shop(admin,{action:"listStoreApprovals",
    input:{approvalStatuses:["approved"]}});
  assert.equal(queue.stores.find(s=>s.storeUid==="loja1").commercialTrialReview,
    "legado-sem-identificacao");
});


test("revisão administrativa do teste: vínculo, distinto, adiar e concorrência", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const admin = {uid:"admin1",token:{admin:true}};
  const admin2 = {uid:"admin2",token:{admin:true}};
  const call = (auth,action,input={}) => shop(auth,{action,input});
  const approve = uid => call(admin,"approveStore",{storeUid:uid,approvalStatus:"approved"});
  const addStore = (uid,slug,name,profile={}) => {
    data.profiles.stores[uid] = {name,accessStatus:"approved",city:"Aracruz",...profile};
    data.storefronts[uid] = {slug,name,hours:allWeek,paused:false,
      areas:[Tariffs.SEDE],cityId:"aracruz",city:"Aracruz",approvalStatus:"pending",
      whatsapp:"27999990000",pickupAddress:"Rua das Flores, 10",createdAt:NOW,updatedAt:NOW};
    data.shopSlugs[slug] = uid;
  };
  const decide = (auth,input) => call(auth,"adminTrialReviewDecision",input);
  const pendencyOf = async uid => (await call(admin,"adminSubscriptions"))
    .trialReviews.find(r=>r.uid===uid);

  // Dia 0: aprovar sem identidade confiável não concede; "Primeiro
  // cadastro" concede 30 dias a partir da decisão (vence no dia 30).
  data.storefronts.loja1.approvalStatus = "pending";
  data.storefronts.loja1.pickupAddress = "Rua das Flores, 10";
  await approve("loja1");
  assert.equal(data.storefronts.loja1.commercialTrial,undefined);
  assert.equal(data.storefronts.loja1.commercialTrialReview,"sem-identidade-confiavel");
  await decide(admin,{uid:"loja1",decision:"distinct",
    reason:"Primeiro cadastro conferido",decisionId:"primeiro-original",
    expectedVersion:(await pendencyOf("loja1")).version});
  const originalEnd = NOW + 30 * 86400000;
  assert.equal(data.storefronts.loja1.commercialTrial.start,NOW);
  assert.equal(data.storefronts.loja1.commercialTrial.trialEnd,originalEnd);
  // Dia 10: loja legítima e distinta também aguarda revisão; confirmada
  // como primeiro cadastro, recebe o próprio teste até o dia 40.
  setNow(NOW + 10 * 86400000);
  addStore("parecida","loja-exemplo-2","Loja Exemplo Dois");
  await approve("parecida");
  assert.equal(data.storefronts.parecida.commercialTrial,undefined);
  await decide(admin,{uid:"parecida",decision:"distinct",
    reason:"Primeiro cadastro, estabelecimento distinto conferido",
    decisionId:"primeiro-parecida",
    expectedVersion:(await pendencyOf("parecida")).version});
  assert.equal(data.storefronts.parecida.commercialTrial.start,NOW + 10 * 86400000);
  assert.equal(data.storefronts.parecida.commercialTrial.trialEnd,NOW + 40 * 86400000);
  assert.equal(await pendencyOf("parecida"),undefined);

  // Dia 10: recadastro com outra conta e outro endereço, sem identidade
  // confiável, NÃO recebe novo teste na aprovação. Banco e consulta de
  // benefícios mostram a elegibilidade pendente, sem período.
  addStore("recadastro","novo-endereco","Loja Exemplo");
  await approve("recadastro");
  assert.equal(data.storefronts.recadastro.commercialTrial,undefined);
  assert.equal(data.storefronts.recadastro.commercialTrialReview,"sem-identidade-confiavel");
  await approve("recadastro");
  const recadastroView = (await call({uid:"recadastro"},"mySubscription")).current;
  const coupon = {code:"REVISAO",type:"percent",value:10};
  const saveCoupon = () => call({uid:"recadastro"},"saveCoupon",coupon);
  await assert.rejects(saveCoupon(), /não inclui cupons/);
  assert.equal(recadastroView.trial,null);
  assert.equal(recadastroView.phase,"Aguardando revisão");
  assert.equal(recadastroView.canChange,false);
  assert.equal(recadastroView.trialReview.status,"pending");
  assert.equal(recadastroView.trialReview.reasonCode,"sem-identidade-confiavel");
  assert.equal(recadastroView.commercialState.id,"teste-em-revisao");
  let recadastroPendency = await pendencyOf("recadastro");
  assert.match(recadastroPendency.reasonLabel,/sem identidade confiável/);
  assert.equal(recadastroPendency.store.trial,null);
  // "Revisar depois" mantém a pendência e nenhum direito novo nasce.
  await decide(admin,{uid:"recadastro",decision:"postpone",
    reason:"Conferir com o lojista",decisionId:"adiar-recadastro",
    expectedVersion:recadastroPendency.version});
  assert.equal(data.storefronts.recadastro.commercialTrial,undefined);
  recadastroPendency = await pendencyOf("recadastro");
  assert.equal(recadastroPendency.status,"postponed");
  data.catalogs.recadastro = {categories:{},products:{p1:{name:"Item próprio",priceCents:100}}};
  data.shopOrders = {pedido1:{id:"pedido1",storeUid:"recadastro",status:"completed",totalCents:500}};
  data.storeOrders = {recadastro:{corrida1:{status:"done",fee:7,paid:true}}};
  data.shopTeam = {recadastro:{members:{m1:{uid:"func1",role:"kitchen",status:"active"}}},
    loja1:{members:{m2:{uid:"func2",role:"owner",status:"active"}}}};
  const preserved = structuredClone({catalog:data.catalogs.recadastro,
    orders:data.shopOrders,entregas:data.storeOrders,team:data.shopTeam,
    profile:data.profiles.stores.recadastro,previous:data.storefronts.loja1});
  await assert.rejects(call({uid:"recadastro"},"adminTrialCandidates",
    {uid:"recadastro",query:"flores"}),/administrador/);
  await assert.rejects(decide({uid:"recadastro"},{uid:"recadastro",decision:"link",
    previousUid:"loja1",reason:"tentativa",decisionId:"lojista-1",expectedVersion:0}),
    /administrador/);
  const found = await call(admin,"adminTrialCandidates",{uid:"recadastro",query:"Rua das Flores"});
  assert.ok(found.candidates.some(c=>c.uid==="loja1" && c.trial.trialEnd===originalEnd));
  await assert.rejects(decide(admin,{uid:"recadastro",decision:"link",
    previousUid:"loja1",reason:"",decisionId:"sem-motivo",
    expectedVersion:recadastroPendency.version}),/Texto/);
  const linkInput = {uid:"recadastro",decision:"link",previousUid:"loja1",
    reason:"Mesmo estabelecimento, conta nova conferida",decisionId:"vinculo-1",
    expectedVersion:recadastroPendency.version,expectedTrialEnd:originalEnd};
  const linked = await decide(admin,linkInput);
  assert.equal((await saveCoupon()).code,"REVISAO");
  assert.equal(linked.trialEnd,originalEnd); // dia 30, sem renovar para o dia 40
  assert.equal(data.storefronts.recadastro.commercialTrial.start,NOW);
  assert.equal(data.storefronts.recadastro.commercialTrial.trialEnd,originalEnd);
  // Clique duplo/repetição: idempotente, sem duplicar histórico.
  const again = await decide(admin,linkInput);
  assert.equal(again.already,true);
  assert.equal(again.version,linked.version);
  const history = Object.values(data.shopSubscriptions.history)
    .filter(h=>h.uid==="recadastro" && h.trialReview?.decision==="link");
  assert.equal(history.length,1);
  assert.equal(history[0].by,"admin1");
  assert.equal(history[0].trialReview.trialEnd,originalEnd);
  // Nada foi transferido e nenhum acesso à loja anterior foi criado.
  assert.deepEqual({catalog:data.catalogs.recadastro,orders:data.shopOrders,
    entregas:data.storeOrders,team:data.shopTeam,
    profile:data.profiles.stores.recadastro,previous:data.storefronts.loja1},preserved);
  assert.equal((await call({uid:"recadastro"},"mySubscription")).current.trial.trialEnd,
    originalEnd);

  // CNPJ repetido: pendência sem concessão; adiar mantém o direito pendente
  // e a decisão posterior confirma estabelecimento distinto com 30 dias.
  addStore("matriz","matriz","Matriz",{legal:{document:"11.222.333/0001-81"}});
  await approve("matriz");
  addStore("outraConta","outra-conta","Matriz Nova",{legal:{document:"11222333000181"}});
  await approve("outraConta");
  assert.equal(data.storefronts.outraConta.commercialTrial,undefined);
  let pendency = await pendencyOf("outraConta");
  assert.match(pendency.reasonLabel,/CNPJ já usado/);
  assert.equal(pendency.previous[0].uid,"matriz");
  // Dois administradores na mesma versão: um decide, o outro reconfere.
  const race = await Promise.allSettled([
    decide(admin,{uid:"outraConta",decision:"postpone",reason:"Aguardar documento",
      decisionId:"adiar-1",expectedVersion:pendency.version}),
    decide(admin2,{uid:"outraConta",decision:"distinct",reason:"Outro dono",
      decisionId:"distinto-cedo",expectedVersion:pendency.version}),
  ]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.match(race.find(r=>r.status==="rejected").reason.message,/Atualize e confira/);
  pendency = await pendencyOf("outraConta");
  if (!pendency) { // distinto venceu a corrida: recria o cenário de adiamento
    addStore("adiada","adiada","Adiada",{legal:{document:"11222333000181"}});
    await approve("adiada");
    pendency = await pendencyOf("adiada");
    await decide(admin,{uid:"adiada",decision:"postpone",reason:"Revisar depois",
      decisionId:"adiar-2",expectedVersion:pendency.version});
    pendency = await pendencyOf("adiada");
    assert.equal(pendency.status,"postponed");
    assert.equal(data.storefronts.adiada.commercialTrial,undefined);
    setNow(NOW + 12 * 86400000);
    const distinct = await decide(admin2,{uid:"adiada",decision:"distinct",
      reason:"Titularidade distinta conferida",decisionId:"distinto-1",
      expectedVersion:pendency.version});
    assert.equal(distinct.trialEnd,NOW + 42 * 86400000);
    assert.equal(await pendencyOf("adiada"),undefined);
  } else {
    assert.equal(pendency.status,"postponed");
    assert.equal(data.storefronts.outraConta.commercialTrial,undefined);
    setNow(NOW + 12 * 86400000);
    const distinct = await decide(admin2,{uid:"outraConta",decision:"distinct",
      reason:"Titularidade distinta conferida",decisionId:"distinto-1",
      expectedVersion:pendency.version});
    assert.equal(distinct.trialEnd,NOW + 42 * 86400000);
    assert.equal(await pendencyOf("outraConta"),undefined);
  }
  // Tela desatualizada depois da decisão exige nova conferência.
  await assert.rejects(decide(admin,{uid:"outraConta",decision:"link",
    previousUid:"matriz",reason:"tarde",decisionId:"tarde-1",expectedVersion:0}),
    /Atualize e confira/);

  // Vencido: vincular preserva o fim anterior, sem renovar.
  setNow(NOW + 45 * 86400000);
  addStore("recadastro2","endereco-tres","Loja Exemplo");
  await approve("recadastro2");
  assert.equal(data.storefronts.recadastro2.commercialTrial,undefined);
  const expired = await decide(admin,{uid:"recadastro2",decision:"link",
    previousUid:"loja1",reason:"Mesmo estabelecimento após o vencimento",
    decisionId:"vinculo-vencido",
    expectedVersion:(await pendencyOf("recadastro2")).version,
    expectedTrialEnd:originalEnd});
  assert.equal(expired.trialEnd,originalEnd);
  assert.equal((await call({uid:"recadastro2"},"mySubscription")).current.phase,
    "Aguardando escolha");

  // Contrato vigente, Fundador e isenção não são tocados pelo vínculo;
  // filial com CNPJ próprio mantém o período dela.
  const {defaults} = require("../shop-subscriptions");
  data.shopSubscriptions.stores = {parecida:{planId:"premium",plan:defaults.premium,
    founder:true,exempt:true,discount:0,start:NOW,trialEnd:NOW + 90 * 86400000,end:null}};
  data.shopSubscriptions.founders = {parecida:NOW};
  const contractBefore = structuredClone(data.shopSubscriptions.stores.parecida);
  await decide(admin,{uid:"parecida",decision:"link",previousUid:"loja1",
    reason:"Conferência sem mexer no contrato",decisionId:"vinculo-contrato",
    expectedVersion:data.shopSubscriptions.trialReviews.parecida.version,
    expectedTrialEnd:originalEnd});
  assert.deepEqual(data.shopSubscriptions.stores.parecida,contractBefore);
  assert.equal(data.shopSubscriptions.founders.parecida,NOW);
  addStore("filial","filial","Matriz Filial",{legal:{document:"11.222.333/0002-62"}});
  await approve("filial");
  assert.equal(data.storefronts.filial.commercialTrial.trialEnd,NOW + 75 * 86400000);
  assert.equal(await pendencyOf("filial"),undefined);
});

test("pedido aberto antes do vencimento conclui depois dele", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  const end = NOW + 86400000;
  data.storefronts.loja1.commercialTrial = {start:NOW-29*86400000,trialEnd:end,
    plan:require("../shop-subscriptions").defaults.profissional};
  data.storefronts.loja1.paymentConfig = {cash:{enabled:true}};
  data.storefronts.loja1.pickup = {enabled:true,minutes:30};
  data.storefronts.loja1.pickupAddress = "Rua de teste 1";
  const order = await shop(null,{action:"createOrder",
    input:orderInput({paymentMethod:"cash",fulfillment:"pickup"})});
  setNow(end + 1000);
  await owner("markPreparing",{orderId:order.id});
  await owner("markReady",{orderId:order.id});
  await owner("markPickedUp",{orderId:order.id});
  assert.equal(data.shopOrders[order.id].status,"completed");
  assert.equal((await owner("mySubscription")).current.trial.phase,"expired");
});

for (const planId of ["inicial","profissional","premium"]) {
  test("escolha após teste preserva catálogo, exige aceite e reabre a loja · "+planId, async () => {
    const {shop,data} = setup(null,{commercialPlans:true});
    const owner = {uid:"loja1"};
    const call = (action,input={}) => shop(owner,{action,input});
    data.storefronts.loja1.commercialTrial = {trialEnd:NOW-1};
    const products = data.catalogs.loja1.products;
    for(let i=0; i<32; i++) products["escolha"+i] = {...products.prod1,available:true};
    const count = Object.keys(products).length;
    const offer = await call("previewPlanChoice");
    const plan = offer.plans.find(p=>p.id===planId);
    const ids = offer.items.map(p=>p.id).slice(0,plan.limit);
    const input = {planId,version:plan.version,activeIds:ids,terms:offer.terms,accepted:true};
    await assert.rejects(call("choosePlan",{...input,accepted:false}),/aceite/);
    await assert.rejects(call("choosePlan",{...input,version:"antiga"}),/mudou/);
    if(planId==="inicial") await assert.rejects(call("choosePlan",{...input,activeIds:offer.items.map(p=>p.id)}),/Seleção/);
    const saved = await call("choosePlan",input);
    assert.deepEqual(await call("choosePlan",input),saved);
    assert.equal(data.shopSubscriptions.revision,1);
    assert.equal(data.shopSubscriptions.stores.loja1.planId,planId);
    const final = data.catalogs.loja1.products;
    assert.equal(Object.keys(final).length,count);
    const review = await call("myPlanReview");
    assert.equal(review.current.quotas.products.used,ids.length);
    assert.equal(review.usage.products,count);
    for(const p of offer.items) {
      assert.equal(final[p.id].available!==false,ids.includes(p.id));
      if(!ids.includes(p.id)) assert.equal(final[p.id].archivedByPlanAt,NOW);
    }
    assert.equal((await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}})).paused,false);
  });
}

test("escolha retoma após falha entre arquivamento e contrato e preserva outras lojas",async()=>{
  const {data}=setup();
  const db=fakeDb(data);
  const choices=require("../shop-plan-choice");
  const uid="loja1";
  data.storefronts[uid].commercialTrial={trialEnd:NOW-1};
  const items=data.catalogs[uid].products;
  for(let i=0;i<35;i++) items["qa"+i]={name:"QA "+i,available:true};
  let interrupt=true;
  const choose=choices({approvedStore:async auth=>({uid:auth.uid}),enabled:true,clock:()=>NOW,
    read:async path=>(await db.ref(path).once("value")).val(),
    fail:(condition,message,code)=>{if(!condition) throw Object.assign(new Error(message),{code});},
    transact:async(path,apply)=>{
      const value=(await db.ref(path).once("value")).val();
      const next=apply(value);
      if(interrupt && path==="shopSubscriptions" && next?.stores?.[uid]) {
        interrupt=false;
        throw Error("interrupção simulada");
      }
      await db.ref(path).set(next);
    }});
  const owner={uid};
  const view=await choose(owner,{},true);
  const plan=view.plans.find(p=>p.id==="inicial");
  const input={planId:"inicial",version:plan.version,terms:view.terms,accepted:true,
    activeIds:view.items.slice(0,30).map(p=>p.id)};
  await assert.rejects(choose(owner,input,false),/interrupção simulada/);
  const {resume}=await choose(owner,{},true);
  assert.ok(resume);
  const archived=structuredClone(data.catalogs[uid].products);
  await assert.rejects(choose({uid:"loja2"},{choiceId:resume},false));
  await choose(owner,{choiceId:resume},false);
  assert.deepEqual(data.catalogs[uid].products,archived);
  assert.equal(data.shopSubscriptions.stores[uid].choiceId,resume);
  assert.equal(Object.keys(data.shopSubscriptions.history).length,1);
});


test("troca para plano menor arquiva excedentes escolhidos e preserva contrato e pedido",async()=>{
  const {shop,data}=setup(null,{commercialPlans:true});
  const {defaults}=require("../shop-subscriptions");
  const owner=(action,input={})=>shop({uid:"loja1"},{action,input});
  const start=NOW-40*86400000, trialEnd=NOW-10*86400000;
  data.storefronts.loja1.commercialTrial={trialEnd};
  data.storefronts.loja1.paymentConfig={cash:{enabled:true}};
  data.storefronts.loja1.pickup={enabled:true,minutes:30};
  data.storefronts.loja1.pickupAddress="Rua de teste 1";
  const products=data.catalogs.loja1.products;
  for(let i=0;i<32;i++) products["troca"+i]={...products.prod1,name:"Troca "+i,available:true,
    photoUrl:"https://example.invalid/"+i+".jpg",gallery:["https://example.invalid/g"+i+".jpg"]};
  data.shopTeam={loja1:{members:{u1:{uid:"u1",id:"u1",role:"kitchen",status:"active",email:"u1@example.invalid",name:"u1"}},revision:0}};
  data.shopSubscriptions={revision:7,stores:{loja1:{choiceId:"origem",planId:"profissional",
    plan:defaults.profissional,start,trialEnd,discount:10,exempt:false,terms:"express-demo-v1",acceptedBy:"loja1"}},
    records:{"2026-12":{loja1:{received:123,expected:2691}}}};
  const weeklyBefore=structuredClone(data.shopSubscriptions.records);
  const order=await shop(null,{action:"createOrder",input:orderInput({paymentMethod:"cash",fulfillment:"pickup"})});
  assert.equal((await owner("mySubscription")).current.canChange,true);
  const offer=await owner("previewPlanChoice");
  assert.equal(offer.mode,"change");
  assert.equal(offer.current.name,"Profissional");
  assert.ok(!offer.plans.some(p=>p.id==="profissional"));
  const plan=offer.plans.find(p=>p.id==="inicial");
  assert.equal(plan.limit,30);
  const ids=offer.items.map(p=>p.id).slice(0,30);
  const input={planId:"inicial",version:plan.version,activeIds:ids,terms:offer.terms,accepted:true};
  await assert.rejects(owner("choosePlan",{...input,version:"vencida"}),/mudou/);
  await assert.rejects(shop({uid:"u1",token:{email:"u1@example.invalid"}},{action:"choosePlan",input}),/./);
  await assert.rejects(shop({uid:"loja2"},{action:"previewPlanChoice",input:{}}),/./);
  const saved=await owner("choosePlan",input);
  assert.deepEqual(await owner("choosePlan",input),saved);
  const contract=data.shopSubscriptions.stores.loja1;
  assert.equal(contract.planId,"inicial");
  assert.equal(contract.start,start);
  assert.equal(contract.trialEnd,trialEnd);
  assert.equal(contract.discount,10);
  assert.equal(contract.choiceId,"origem");
  assert.deepEqual(data.shopSubscriptions.records,weeklyBefore);
  const history=Object.values(data.shopSubscriptions.history);
  assert.equal(history.length,1);
  assert.equal(history[0].fromPlanId,"profissional");
  assert.equal(history[0].toPlanId,"inicial");
  const finalProducts=data.catalogs.loja1.products;
  for(const item of offer.items){
    assert.equal(finalProducts[item.id].available!==false,ids.includes(item.id));
    if(item.id.startsWith("troca")) assert.ok(finalProducts[item.id].gallery.length);
  }
  assert.equal(data.shopTeam.loja1.members.u1.status,"active");
  await owner("markPreparing",{orderId:order.id});
  await owner("markReady",{orderId:order.id});
  await owner("markPickedUp",{orderId:order.id});
  assert.equal(data.shopOrders[order.id].status,"completed");
  // Upgrade restaura limites sem reativar arquivados automaticamente.
  const up=await owner("previewPlanChoice");
  const premium=up.plans.find(p=>p.id==="premium");
  assert.equal(premium.cents,4491);
  const active=up.items.map(p=>p.id);
  await owner("choosePlan",{planId:"premium",version:premium.version,activeIds:active,terms:up.terms,accepted:true});
  assert.equal(data.shopSubscriptions.stores.loja1.planId,"premium");
  assert.equal(Object.values(data.catalogs.loja1.products).filter(p=>p.available!==false).length,30);
  const archivedId=offer.items.find(p=>!ids.includes(p.id)).id;
  await owner("saveProduct",{id:archivedId,available:true});
  assert.equal(data.catalogs.loja1.products[archivedId].available,true);
});

test("4.0.3 arquivado pelo plano é identificado e reativa em lote até o limite",async()=>{
  const {shop,data}=setup(null,{commercialPlans:true});
  const {defaults}=require("../shop-subscriptions");
  const owner=(action,input={})=>shop({uid:"loja1"},{action,input});
  const products=data.catalogs.loja1.products;
  for(let i=0;i<29;i++) products["ativo"+i]={...products.prod1,name:"Ativo "+i,available:true};
  for(let i=0;i<3;i++) products["arq"+i]={...products.prod1,name:"Arquivado "+i,
    available:false,archivedByPlanAt:NOW-1000};
  products.pausado={...products.prod1,name:"Pausado manual",available:false};
  data.shopSubscriptions={revision:1,stores:{loja1:{choiceId:"origem",planId:"inicial",
    plan:defaults.inicial,start:NOW-86400000,discount:0,terms:"express-demo-v1",acceptedBy:"loja1"}}};
  // Titular vê a marca; público não.
  const mine=await owner("myStore");
  assert.equal(mine.products.find(p=>p.id==="arq0").archivedByPlanAt,NOW-1000);
  assert.equal(mine.products.find(p=>p.id==="pausado").archivedByPlanAt,undefined);
  // Editar arquivado sem reativar preserva a marca.
  await owner("saveProduct",{id:"arq0",name:"Arquivado editado"});
  assert.equal(data.catalogs.loja1.products.arq0.archivedByPlanAt,NOW-1000);
  assert.equal(data.catalogs.loja1.products.arq0.available,false);
  // Prévia informa arquivados; sem vaga no Inicial, lote não reativa.
  assert.equal((await owner("previewPlanChoice")).archivedCount,3);
  assert.deepEqual(await owner("reactivateArchived"),{reactivated:0,remaining:3});
  // Upgrade (contrato simulado) abre vaga: lote reativa os 3, limpa a
  // marca e não toca no pausado manual; repetir é idempotente.
  data.shopSubscriptions.stores.loja1.planId="profissional";
  data.shopSubscriptions.stores.loja1.plan=defaults.profissional;
  assert.deepEqual(await owner("reactivateArchived"),{reactivated:3,remaining:0});
  assert.equal(data.catalogs.loja1.products.arq1.available,true);
  assert.equal(data.catalogs.loja1.products.arq1.archivedByPlanAt,undefined);
  assert.equal(data.catalogs.loja1.products.pausado.available,false);
  assert.deepEqual(await owner("reactivateArchived"),{reactivated:0,remaining:0});
});

test("troca preserva isenção, desconto e Fundador com preço simulado da loja",async()=>{
  const {defaults}=require("../shop-subscriptions");
  for(const special of [{exempt:true,discount:0},{exempt:false,discount:50},
      {exempt:false,discount:0,founder:true}]){
    const {shop,data}=setup(null,{commercialPlans:true});
    const owner=(action,input={})=>shop({uid:"loja1"},{action,input});
    const trialEnd=NOW-86400000;
    data.storefronts.loja1.commercialTrial={trialEnd};
    data.shopSubscriptions={stores:{loja1:{planId:"premium",plan:defaults.premium,
      start:NOW-90*86400000,trialEnd,...special}}};
    const offer=await owner("previewPlanChoice");
    assert.ok(offer.notes.length);
    const pro=offer.plans.find(p=>p.id==="profissional");
    assert.equal(pro.cents,special.exempt?0:special.discount?1495:2990);
    await owner("choosePlan",{planId:"profissional",version:pro.version,
      activeIds:offer.items.map(p=>p.id),terms:offer.terms,accepted:true});
    const contract=data.shopSubscriptions.stores.loja1;
    assert.equal(contract.exempt,special.exempt);
    assert.equal(contract.discount,special.discount);
    assert.equal(Boolean(contract.founder),Boolean(special.founder));
    assert.equal(contract.trialEnd,trialEnd);
    if(special.founder){
      const back=await owner("previewPlanChoice");
      assert.equal(back.plans.find(p=>p.id==="premium").cents,2990);
    }
  }
});

test("troca retoma após interrupção sem duplicar e admin concorrente é bloqueado",async()=>{
  const {data}=setup();
  const {defaults}=require("../shop-subscriptions");
  const db=fakeDb(data);
  const choices=require("../shop-plan-choice");
  const uid="loja1";
  data.storefronts[uid].commercialTrial={trialEnd:NOW-86400000};
  data.shopSubscriptions={revision:3,stores:{loja1:{planId:"profissional",plan:defaults.profissional,
    start:NOW-40*86400000,trialEnd:NOW-86400000,discount:0}}};
  const items=data.catalogs[uid].products;
  for(let i=0;i<32;i++) items["qa"+i]={name:"QA "+i,available:true};
  let interrupt=true;
  const choose=choices({approvedStore:async auth=>({uid:auth.uid}),enabled:true,clock:()=>NOW,
    read:async path=>(await db.ref(path).once("value")).val(),
    fail:(condition,message,code)=>{if(!condition) throw Object.assign(new Error(message),{code});},
    transact:async(path,apply)=>{
      const value=(await db.ref(path).once("value")).val();
      const next=apply(value);
      if(interrupt && path==="shopSubscriptions" && next?.stores?.[uid]?.planId==="inicial") {
        interrupt=false;
        throw Error("interrupção simulada");
      }
      await db.ref(path).set(next);
    }});
  const owner={uid};
  const view=await choose(owner,{},true);
  const plan=view.plans.find(p=>p.id==="inicial");
  const input={planId:"inicial",version:plan.version,terms:view.terms,accepted:true,
    activeIds:view.items.slice(0,30).map(p=>p.id)};
  await assert.rejects(choose(owner,input,false),/interrupção simulada/);
  assert.ok(data.shopSubscriptions.pendingChoices[uid]);
  const {resume}=await choose(owner,{},true);
  assert.ok(resume);
  await assert.rejects(choose({uid:"loja2"},{choiceId:resume},false));
  await choose(owner,{choiceId:resume},false);
  await choose(owner,{choiceId:resume},false);
  assert.equal(data.shopSubscriptions.stores[uid].planId,"inicial");
  assert.equal(Object.keys(data.shopSubscriptions.history).length,1);
  assert.equal(data.shopSubscriptions.revision,4);
  // Com troca pendente, atribuição administrativa concorrente é recusada.
  data.shopSubscriptions.pendingChoices={loja1:{choiceId:"pendente"}};
  const shop=createShop(fakeDb(data),()=>NOW,null,null,{commercialPlans:true});
  await assert.rejects(shop({uid:"admin1",token:{admin:true}},{action:"adminAssignSubscription",
    input:{uid:"loja1",planId:"premium",founder:false,exempt:false,discount:0,days:0,duration:0,
      revision:data.shopSubscriptions.revision,reason:"concorrência"}}),/Aguarde/);
});

test("redução preserva fotos, exibe principal e restaura galeria no upgrade",async()=>{
  const {shop,data}=setup(null,{commercialPlans:true});
  const {defaults}=require("../shop-subscriptions");
  const owner=(action,input={})=>shop({uid:"loja1"},{action,input});
  const storefront=()=>shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  const product=data.catalogs.loja1.products.prod1;
  const urls=[1,2,3].map(i=>"https://example.invalid/"+i+".jpg");
  product.photoUrl=urls[0];
  product.gallery=urls.slice(1);
  data.shopSubscriptions={stores:{loja1:{planId:"inicial",plan:defaults.inicial}}};
  await owner("saveProduct",{id:"prod1",primaryPhoto:urls[2]});
  const visible=async()=> (await storefront()).products.find(p=>p.id==="prod1");
  assert.deepEqual([(await visible()).photoUrl,...(await visible()).gallery],[urls[2]]);
  assert.deepEqual(data.catalogs.loja1.products.prod1.gallery,urls.slice(1));
  await assert.rejects(owner("saveProduct",{id:"prod1",gallery:[...urls.slice(1),"https://example.invalid/4.jpg"]}),/fotos supera/);
  data.shopSubscriptions.grants={loja1:{photos:2}};
  assert.deepEqual((await visible()).gallery,[urls[0]]);
  data.shopSubscriptions.stores.loja1={planId:"premium",plan:defaults.premium};
  assert.deepEqual((await visible()).gallery,[urls[0],urls[1]]);
});

test("redução suspende acessos excedentes, permite priorizar e mantém pedidos para o titular",async()=>{
  const {shop,data}=setup(null,{commercialPlans:true});
  const {defaults}=require("../shop-subscriptions");
  const owner=(action,input={})=>shop({uid:"loja1"},{action,input});
  const staff=(id,action,input={})=>shop({uid:id,token:{email:id+"@example.invalid"}},
    {action,input:{slug:"loja-exemplo",...input}});
  const members={};
  for(let i=1;i<=3;i++){
    const id="u"+i;
    members[id]={uid:id,id,role:"kitchen",status:"active",expires:NOW+i,email:id+"@example.invalid",name:id};
  }
  data.shopTeam={loja1:{members,revision:0}};
  data.shopSubscriptions={stores:{loja1:{planId:"profissional",plan:defaults.profissional}}};
  assert.equal((await owner("teamList")).members.find(m=>m.id==="u3").status,"suspended");
  await assert.rejects(staff("u3","teamDesk"),/suspenso/);
  await owner("teamPrioritize",{id:"u3",revision:0});
  assert.equal((await staff("u3","teamDesk")).name,"u3");
  await assert.rejects(staff("u2","teamDesk"),/suspenso/);
  data.storefronts.loja1.paymentConfig={cash:{enabled:true}};
  data.storefronts.loja1.pickup = {enabled:true,minutes:30};
  data.storefronts.loja1.pickupAddress = "Rua de teste 1";
  const order=await shop(null,{action:"createOrder",input:orderInput({paymentMethod:"cash",fulfillment:"pickup"})});
  data.shopSubscriptions.stores.loja1={planId:"inicial",plan:defaults.inicial};
  await assert.rejects(staff("u3","teamOrder",{orderId:order.id,step:"markPreparing"}),/suspenso/);
  await assert.rejects(owner("teamInvite",{role:"kitchen",revision:1,name:"QA",email:"qa@example.invalid"}),/vagas/);
  await owner("markPreparing",{orderId:order.id});
  await owner("markReady",{orderId:order.id});
  await owner("markPickedUp",{orderId:order.id});
  assert.equal(data.shopOrders[order.id].status,"completed");
  data.shopSubscriptions.stores.loja1={planId:"premium",plan:defaults.premium};
  assert.equal((await staff("u2","teamDesk")).name,"u2");
  assert.ok((await owner("teamList")).members.every(m=>m.status==="active"));
});

test("4.0.1 destaques usam limite efetivo do plano e exceção do administrador", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const auth = {uid:"loja1"};
  const star = id => shop(auth,{action:"saveProduct",
    input:{id,categoryId:"cat1",name:"Item "+id,priceCents:100,featured:true}});
  // Sem contrato: acesso integral atual (10 destaques do piloto).
  data.shopSubscriptions = {stores:{loja1:{planId:"inicial",plan:defaults.inicial}}};
  await star("d1"); await star("d2");
  await assert.rejects(star("d3"),/Limite de 2 destaques/);
  data.shopSubscriptions.grants = {loja1:{featured:3}};
  await star("d3");
  await assert.rejects(star("d4"),/Limite de 3 destaques/);
  // Editar produto já destacado e retirar estrela continuam permitidos.
  await shop(auth,{action:"saveProduct",input:{id:"d1",name:"Renomeado"}});
  await shop(auth,{action:"saveProduct",input:{id:"d1",featured:false}});
  await star("d4");
  // Legado sem featured no snapshot: padrão do plano conhecido.
  const legacy = structuredClone(defaults.profissional);
  delete legacy.featured; delete legacy.highlights; legacy.products = 0;
  data.shopSubscriptions = {stores:{loja1:{planId:"profissional",plan:legacy}}};
  assert.equal((await shop(auth,{action:"myStore"})).highlights.limit,5);
  const review = await shop(auth,{action:"myPlanReview",input:{}});
  assert.equal(review.current.quotas.products.limit,150);
  assert.equal(review.current.quotas.featured.limit,5);
});

test("4.0.1 gating de configuração e uso no Inicial, sem bloquear leitura nem desligar", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  data.shopSubscriptions = {stores:{loja1:{planId:"inicial",plan:defaults.inicial}}};
  data.storefronts.loja1.schedulingEnabled = false;
  await assert.rejects(owner("saveStore",{schedulingEnabled:true}),/agendamento/);
  await assert.rejects(owner("saveStore",
    {deliveryDiscount:{type:"free",minOrderCents:0}}),/frete grátis/);
  await assert.rejects(owner("saveStore",{loyalty:{enabled:true,
    ordersRequired:5,benefitType:"percent",value:10}}),/fidelidade/);
  await assert.rejects(owner("saveStore",{accent:"ocean"}),/cores/);
  await assert.rejects(owner("saveStore",{spotlight:true}),/destaque rotativo/);
  await assert.rejects(owner("deliveryCampaign",{code:"X",segment:"new"}),/Premium/);
  // Configuração legada inalterada não barra salvar o restante da loja;
  // desligar/limpar sempre pode. Leitura do titular preserva a config.
  Object.assign(data.storefronts.loja1,{schedulingEnabled:true,accent:"ocean",
    deliveryDiscount:{type:"free",value:0,minOrderCents:0,passExtraPercent:0},
    loyalty:{enabled:true,ordersRequired:5,benefitType:"percent",value:10,
      giftDescription:"",benefitValidityDays:30,minOrderCents:0,periods:[]}});
  await owner("saveStore",{name:"Loja Exemplo"});
  const mine = await owner("myStore");
  assert.equal(mine.storefront.accent,"ocean");
  assert.equal(mine.loyalty.enabled,true);
  // Público e preço de pedido novo não usam recurso fora do plano.
  const pub = await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.equal(pub.accent,"");
  assert.equal(pub.recovery,false);
  assert.equal(pub.scheduling.enabled,false);
  assert.equal(pub.deliveryDiscount.type,"none");
  assert.equal(pub.loyalty.enabled,false);
  await assert.rejects(shop(null,{action:"quoteCart",input:{
    slug:"loja-exemplo",items:[{productId:"prod1",qty:1}],
    neighborhood:"Guanabara",paymentMethod:"cash",
    scheduledFor:NOW+2*3600000}}),/Agendamento indisponível/);
  await owner("saveStore",{accent:"",schedulingEnabled:false,
    deliveryDiscount:{type:"none",value:0,minOrderCents:0},
    loyalty:{enabled:false,ordersRequired:5,benefitType:"percent",value:10}});
  assert.equal(data.storefronts.loja1.accent,"");
  // Promoções/combos, estoque e mesas: ativar/abrir barra; inativo,
  // desligar e listar continuam.
  const promo = {type:"discount",name:"Promo",scope:"all",valueType:"percent",value:10};
  await assert.rejects(owner("savePromotion",promo),/promoções/);
  const inactive = await owner("savePromotion",{...promo,active:false});
  assert.equal(inactive.active,false);
  await assert.rejects(owner("savePromotion",{type:"combo",name:"Combo",
    items:[{productId:"prod1",qty:1}],priceCents:1000}),/promoções|combos/);
  await assert.rejects(owner("saveStock",{id:"prod1",enabled:true,
    quantity:1,minimum:0,costCents:null,revision:0}),/estoque/);
  await owner("saveStock",{id:"prod1",enabled:false,quantity:1,minimum:0,
    costCents:null,revision:0});
  assert.equal((await owner("listStock")).products.length,3);
  await assert.rejects(owner("table",{step:"open",number:1}),/mesas/);
  assert.deepEqual((await owner("table",{step:"list"})).tables,[]);
  // Equipe: Inicial não tem vagas; Profissional convida comum, mas
  // cozinha e troca de função são Premium. Exceção libera.
  data.shopSubscriptions.stores.loja1 =
    {planId:"profissional",plan:defaults.profissional};
  await assert.rejects(owner("teamInvite",{role:"kitchen",revision:0,
    name:"Cozinha",email:"cozinha@example.invalid"}),/cozinha/);
  const invite = await owner("teamInvite",{role:"attendant",revision:0,
    name:"Atendente",email:"atendente@example.invalid"});
  assert.ok(invite.token);
  data.shopTeam.loja1.members = {m1:{id:"m1",uid:"u1",role:"attendant",
    status:"active",email:"atendente@example.invalid",name:"Atendente",
    expires:NOW+1000}};
  await assert.rejects(owner("teamRole",{id:"m1",role:"manager",revision:1}),
    /permissões/);
  data.shopSubscriptions.grants = {loja1:{features:["roles","kitchen"]}};
  await owner("teamRole",{id:"m1",role:"kitchen",revision:1});
  assert.equal(data.shopTeam.loja1.members.m1.role,"kitchen");
});

test("4.0.1 sem contrato e teste Profissional mantêm acesso; vencido cai no Inicial", async () => {
  const {shop,data,setNow} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  // Sem contrato nem teste: integral, inclusive recurso Premium.
  await owner("saveStore",{accent:"ocean"});
  assert.equal(data.storefronts.loja1.accent,"ocean");
  // Teste vigente: Profissional (agendamento sim, cores não).
  data.storefronts.loja1.commercialTrial =
    {start:NOW,trialEnd:NOW+30*86400000,plan:defaults.profissional};
  data.storefronts.loja1.schedulingEnabled = false;
  await owner("saveStore",{schedulingEnabled:true});
  await assert.rejects(owner("saveStore",{accent:"forest"}),/cores/);
  // Vencido sem contrato: novos pedidos pausados e Inicial nas configs.
  setNow(NOW+30*86400000);
  data.storefronts.loja1.schedulingEnabled = false;
  await assert.rejects(owner("saveStore",{schedulingEnabled:true}),/agendamento/);
  const pub = await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.equal(pub.paused,true);
  assert.equal(pub.scheduling.enabled,false);
});

test("4.0.7 relatórios avançados e exportação são do Profissional; básico fica no Inicial", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const call = (action,input={}) => shop({uid:"loja1"},{action,input});
  data.shopOrders = {o1:{id:"o1",storeUid:"loja1",status:"completed",createdAt:NOW,
    totalCents:5000,fulfillment:"pickup",payment:{method:"cash",status:"confirmed"},
    items:[{name:"Produto",qty:2,lineTotalCents:5000}]}};
  data.shopSubscriptions = {stores:{loja1:{plan:defaults.inicial}}};
  let dash = await call("dashboard",{days:7});
  assert.equal(dash.reportsAdvanced,false);
  assert.equal(dash.period.revenueCents,5000); // básico preservado
  assert.deepEqual(dash.period.topProducts,[]);
  assert.deepEqual(dash.origins,[]);
  assert.deepEqual(dash.comparison.trend,[]);
  assert.equal((await call("financeReport")).exportAllowed,false);
  // Exceção do administrador libera sem trocar de plano.
  data.shopSubscriptions.grants = {loja1:{features:["reports"]}};
  dash = await call("dashboard",{days:7});
  assert.equal(dash.reportsAdvanced,true);
  assert.equal(dash.period.topProducts[0].name,"Produto");
  assert.equal((await call("financeReport")).exportAllowed,true);
  // Profissional inclui; sem contrato o acesso atual continua integral.
  delete data.shopSubscriptions.grants;
  data.shopSubscriptions.stores.loja1.plan = defaults.profissional;
  assert.equal((await call("dashboard",{days:7})).reportsAdvanced,true);
  delete data.shopSubscriptions.stores.loja1;
  assert.equal((await call("dashboard",{days:7})).reportsAdvanced,true);
  assert.equal((await call("financeReport")).exportAllowed,true);
});

test("4.0.8 downgrade pausa campanha, cupons e destaques públicos sem apagar", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  data.shopSubscriptions = {stores:{loja1:{planId:"premium",plan:defaults.premium}}};
  data.shopCoupons = {loja1:{one:{code:"ATIVO",active:true,type:"percent",value:10}}};
  for (const [id,order] of [["d1",1],["d2",2],["d3",3]])
    data.catalogs.loja1.products[id] = {categoryId:"cat1",name:"Destaque "+id,
      description:"",priceCents:1000,photoUrl:"",available:true,featured:true,order};
  const order = await shop(null,{action:"createOrder",input:orderInput({
    customerConsent:{explicit:true,reuse:true,storeOffers:true,expressOffers:false}})});
  const profileInput = {slug:"loja-exemplo",
    customerToken:order.customerProfile.customerToken};
  const profile = () => shop(null,{action:"customerProfile",input:profileInput});
  await owner("deliveryCampaign",{segment:"second",code:"ATIVO"});
  await shop(null,{action:"appOffers",input:{...profileInput,enabled:true}});
  assert.equal((await profile()).highlightedCoupon.code,"ATIVO");
  assert.equal((await profile()).coupons.length,1);
  // Profissional mantém cupons, mas a campanha Premium deixa de ser
  // exibida; o registro continua guardado e volta com exceção/Premium.
  data.shopSubscriptions.stores.loja1 =
    {planId:"profissional",plan:defaults.profissional};
  assert.equal((await profile()).highlightedCoupon,null);
  assert.equal((await profile()).coupons.length,1);
  assert.equal(data.shopDeliveryCampaigns.loja1.code,"ATIVO");
  assert.equal((await owner("myStore")).highlights.campaigns,false);
  data.shopSubscriptions.grants = {loja1:{features:["campaigns"]}};
  assert.equal((await profile()).highlightedCoupon.code,"ATIVO");
  delete data.shopSubscriptions.grants;
  // Inicial também esconde os cupons do perfil e limita os destaques
  // públicos a 2, preservando as três estrelas para o titular.
  data.shopSubscriptions.stores.loja1 =
    {planId:"inicial",plan:defaults.inicial};
  assert.equal((await profile()).highlightedCoupon,null);
  assert.deepEqual((await profile()).coupons,[]);
  const pub = await shop(null,{action:"getStorefront",input:{slug:"loja-exemplo"}});
  assert.equal(pub.products.filter(p=>p.featured).length,2);
  const mine = await owner("myStore");
  assert.equal(mine.products.filter(p=>p.featured).length,3);
  assert.equal(data.shopCoupons.loja1.one.code,"ATIVO");
  // Encerrar continua permitido fora do Premium.
  await owner("deliveryCampaign",{stop:true});
  assert.equal(data.shopDeliveryCampaigns.loja1,undefined);
});

test("4.0.9 cota mensal de IA por plano, idempotente e sem IA paga", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  assert.equal(defaults.inicial.aiQuota,0);
  assert.equal(defaults.profissional.aiQuota,30);
  assert.equal(defaults.premium.aiQuota,150);
  // Inicial: sem IA.
  data.shopSubscriptions = {stores:{loja1:{planId:"inicial",plan:defaults.inicial}}};
  let r = await owner("useAssistant",{kind:"descriptions",operationId:"op0"});
  assert.equal(r.allowed,false); assert.equal(r.quota,0); assert.equal(r.paidAI,false);
  // Profissional: descrição consome 1, repetição não consome de novo,
  // análise (Premium) é recusada sem consumir.
  data.shopSubscriptions.stores.loja1 =
    {planId:"profissional",plan:defaults.profissional};
  r = await owner("useAssistant",{kind:"descriptions",operationId:"op1"});
  assert.deepEqual([r.allowed,r.used,r.remaining],[true,1,29]);
  r = await owner("useAssistant",{kind:"descriptions",operationId:"op1"});
  assert.deepEqual([r.allowed,r.used,r.repeated],[true,1,true]);
  r = await owner("useAssistant",{kind:"analysis",operationId:"op2"});
  assert.equal(r.allowed,false);
  const month = Object.keys(data.shopSubscriptions.aiUsage.loja1)[0];
  assert.equal(data.shopSubscriptions.aiUsage.loja1[month].count,1);
  // Cota cheia barra sem consumir; exceção do administrador amplia.
  data.shopSubscriptions.aiUsage.loja1[month].count = 30;
  r = await owner("useAssistant",{kind:"descriptions",operationId:"op3"});
  assert.deepEqual([r.allowed,r.remaining],[false,0]);
  data.shopSubscriptions.grants = {loja1:{aiQuota:31}};
  r = await owner("useAssistant",{kind:"descriptions",operationId:"op3"});
  assert.deepEqual([r.allowed,r.used,r.remaining],[true,31,0]);
  // Premium libera análise; titular vê o uso do mês.
  delete data.shopSubscriptions.grants;
  data.shopSubscriptions.stores.loja1 =
    {planId:"premium",plan:defaults.premium};
  r = await owner("useAssistant",{kind:"analysis",operationId:"op4"});
  assert.deepEqual([r.allowed,r.quota],[true,150]);
  const mine = await owner("mySubscription");
  assert.equal(mine.current.ai.used,32);
  assert.equal(mine.current.ai.quota,150);
  assert.equal(mine.current.ai.paidAI,false);
  assert.equal(mine.activation.paidAI,false);
});

test("4.0.10 permissões personalizadas por funcionário são do Premium e pausam no downgrade", async () => {
  const {shop,data} = setup(null,{commercialPlans:true});
  const {defaults} = require("../shop-subscriptions");
  const owner = (action,input={}) => shop({uid:"loja1"},{action,input});
  const staff = (action,input={}) => shop(
    {uid:"u1",token:{email:"atendente@example.invalid"}},
    {action,input:{slug:"loja-exemplo",...input}});
  data.shopTeam = {loja1:{revision:0,members:{m1:{id:"m1",uid:"u1",
    role:"attendant",status:"active",email:"atendente@example.invalid",
    name:"Atendente",expires:NOW+1000}}}};
  // Profissional: personalizar é Premium.
  data.shopSubscriptions = {stores:{loja1:{planId:"profissional",plan:defaults.profissional}}};
  await assert.rejects(owner("teamGrants",{id:"m1",grants:["stock"],revision:0}),
    /permissões/);
  // Premium: titular troca preparo/retirada por estoque.
  data.shopSubscriptions.stores.loja1 = {planId:"premium",plan:defaults.premium};
  await assert.rejects(owner("teamGrants",{id:"m1",grants:["financeiro"],revision:0}),
    /Permissões inválidas/);
  await owner("teamGrants",{id:"m1",grants:["stock","stock"],revision:0});
  assert.deepEqual(data.shopTeam.loja1.members.m1.grants,["stock"]);
  let list = await owner("teamList");
  assert.deepEqual(list.members[0].grants,["stock"]);
  assert.deepEqual(list.members[0].customGrants,["stock"]);
  assert.equal(list.customRoles,true);
  let desk = await staff("teamDesk");
  assert.equal(desk.canPrepare,false);
  assert.ok(Array.isArray(desk.stock));
  assert.equal(desk.orders,undefined);
  // Downgrade: personalização pausa (vale a função) sem apagar.
  data.shopSubscriptions.stores.loja1 = {planId:"profissional",plan:defaults.profissional};
  list = await owner("teamList");
  assert.deepEqual(list.members[0].grants,["prepare","serve"]);
  assert.deepEqual(list.members[0].customGrants,["stock"]);
  assert.equal(list.customRoles,false);
  desk = await staff("teamDesk");
  assert.equal(desk.canPrepare,true);
  assert.equal(desk.stock,undefined);
  // Exceção do administrador reativa; trocar a função limpa a personalização.
  data.shopSubscriptions.grants = {loja1:{features:["roles"]}};
  desk = await staff("teamDesk");
  assert.equal(desk.canPrepare,false);
  await owner("teamRole",{id:"m1",role:"cashier",revision:1});
  assert.equal(data.shopTeam.loja1.members.m1.grants,undefined);
  desk = await staff("teamDesk");
  assert.equal(desk.canPrepare,false);
  assert.ok(Array.isArray(desk.orders));
});

test("aplicação atrasada da primeira decisão preserva o prazo da segunda", async () => {
  const data = {storefronts:{nova:{slug:"nova"}, anterior:{slug:"anterior",
    commercialTrial:{start:NOW-86400000,trialEnd:NOW+29*86400000}}}};
  const db = fakeDb(data);
  const read = async path => (await db.ref(path).once("value")).val();
  const writes = [];
  const transact = async (path, update) => {
    const apply = async () => {
      const value = update(await read(path));
      await db.ref(path).set(value);
      return {committed:true,value};
    };
    if (path === "storefronts/nova") { writes.push(apply); return; }
    return apply();
  };
  const {decide} = require("../shop-trial-review").createTrialReview({
    read,transact,clock:()=>NOW,requireAdmin:()=>{},key:v=>v,text:v=>v,
    fail:(ok,msg)=>assert.ok(ok,msg),defaults:require("../shop-subscriptions").defaults});
  const auth = {uid:"admin"};
  await decide(auth,{uid:"nova",reason:"Conferência",decision:"distinct",decisionId:"a",expectedVersion:0});
  await decide(auth,{uid:"nova",reason:"Vínculo conferido",decision:"link",
    previousUid:"anterior",decisionId:"b",expectedVersion:1});
  assert.equal(writes.length,2);
  await writes[1]();
  await writes[0]();
  assert.equal(data.storefronts.nova.commercialTrial.trialEnd,data.storefronts.anterior.commercialTrial.trialEnd);
});
