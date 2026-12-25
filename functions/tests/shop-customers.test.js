"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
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
      loja3: { name: "Loja Vizinha", accessStatus: "approved", city: "Aracruz" },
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
      loja3: {
        slug: "loja-vizinha", name: "Loja Vizinha", hours: allWeek,
        paused: false, prepMinutes: 30, minOrderCents: 0,
        areas: [Tariffs.SEDE], cityId: "aracruz",
        approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
      },
    },
    storefrontPix: {
      loja1: { key: PIX_KEY, receiverName: "Loja Exemplo LTDA", city: "Aracruz",
        updatedAt: NOW, updatedBy: "loja1" },
      loja3: { key: PIX_KEY, receiverName: "Loja Vizinha LTDA", city: "Aracruz",
        updatedAt: NOW, updatedBy: "loja3" },
    },
    shopSlugs: { "loja-exemplo": "loja1", "loja-pendente": "loja2",
      "loja-vizinha": "loja3" },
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
    }, loja3: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: {
        prod1: { categoryId: "cat1", name: "X-Vizinha", description: "",
          priceCents: 2000, photoUrl: "", available: true, order: 1 },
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

function setup(execute = null) {
  const data = seed();
  let now = NOW;
  const shop = createShop(fakeDb(data), () => now, execute);
  return { data, shop, setNow: value => { now = value; } };
}

const consent = (overrides = {}) => ({
  explicit: true, reuse: true, storeOffers: true, expressOffers: false,
  ...overrides,
});
const orderWithConsent = (overrides = {}) => orderInput({
  customerConsent: consent(), ...overrides,
});

test("sem consentimento explícito nenhum perfil de cliente é criado", async () => {
  const { data, shop } = setup();
  const order = await shop(null, { action: "createOrder", input: orderInput() });
  assert.equal(order.customerProfile, null);
  assert.equal(data.shopCustomers, undefined);
  assert.equal(data.shopExpressCustomers, undefined);
});

test("consentimentos separados: reaproveitar, ofertas da loja e Express", async () => {
  const { data, shop } = setup();
  const order = await shop(null, {
    action: "createOrder", input: orderWithConsent(),
  });
  assert.equal(order.customerProfile.saved, true);
  assert.ok(order.customerProfile.customerToken);
  const profiles = Object.values(data.shopCustomers.loja1);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].addresses[0].street, "Rua das Flores");
  assert.equal(profiles[0].summary.orders, 1);
  assert.equal(profiles[0].consents.reuse.granted, true);
  assert.equal(profiles[0].consents.storeOffers.granted, true);
  // Sem consentimento Express, base da Express não guarda contato ativo.
  const express = Object.values(data.shopExpressCustomers || {});
  assert.ok(express.every(item => !item.consent.granted));
  // Token puro nunca fica no banco, só hash.
  assert.ok(!JSON.stringify(data.shopCustomers)
    .includes(order.customerProfile.customerToken));

  const byToken = await shop(null, { action: "customerProfile", input: {
    slug: "loja-exemplo", customerToken: order.customerProfile.customerToken,
  } });
  assert.equal(byToken.profile.name, "Maria Exemplo");
  assert.equal(byToken.profile.lastOrder.items[0].productId, "prod1");
  assert.equal(byToken.expressOffers.granted, false);
  // Meu perfil: histórico, cupons vigentes e textos curtos aprovados.
  assert.equal(byToken.profile.orders.length, 1);
  assert.equal(byToken.profile.orders[0].code, order.code);
  assert.ok(Array.isArray(byToken.coupons));
  assert.equal(byToken.consentTexts.reuse,
    "Guardar meus dados nesta loja para pedir mais rápido.");
  assert.match(byToken.consentFullText, /uma única vez/);

  const byOrder = await shop(null, { action: "customerProfile", input: {
    slug: "loja-exemplo", orderCode: order.code, phone: customer.phone,
  } });
  assert.equal(byOrder.profile.phone, "27999990001");
  await assert.rejects(shop(null, { action: "customerProfile", input: {
    slug: "loja-exemplo", orderCode: order.code, phone: "27999990002",
  } }), /Pedido não encontrado/);
});

test("ofertas sem reaproveitamento não guarda endereço nem histórico", async () => {
  const { data, shop } = setup();
  await shop(null, { action: "createOrder", input: orderInput({
    customerConsent: consent({ reuse: false, expressOffers: true }),
  }) });
  const profile = Object.values(data.shopCustomers.loja1)[0];
  assert.deepEqual(profile.addresses, []);
  assert.equal(profile.summary, null);
  assert.equal(profile.lastOrder, null);
  const express = Object.values(data.shopExpressCustomers)[0];
  assert.equal(express.consent.granted, true);
  assert.equal(express.addresses, undefined);
});

test("retry idempotente não conta o pedido duas vezes na base", async () => {
  const { data, shop } = setup();
  await shop(null, { action: "createOrder", input: orderWithConsent() });
  const retry = await shop(null, { action: "createOrder", input: orderWithConsent() });
  assert.equal(retry.duplicated, true);
  const profile = Object.values(data.shopCustomers.loja1)[0];
  assert.equal(profile.summary.orders, 1);
});

test("dashboard lista, exporta só consentidos e registra envio com frequência", async () => {
  const { shop } = setup();
  await shop(null, { action: "createOrder", input: orderWithConsent() });
  await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-2",
    customer: { ...customer, name: "João Sem Oferta", phone: "27999990002" },
    customerConsent: consent({ storeOffers: false }),
  }) });
  const auth = { uid: "loja1" };
  const list = await shop(auth, { action: "listCustomers", input: {} });
  assert.equal(list.customers.length, 2);
  assert.equal(list.totals.offers, 1);
  const exported = await shop(auth, { action: "exportCustomers", input: {} });
  assert.equal(exported.count, 1);
  assert.match(exported.csv, /Maria Exemplo/);
  assert.doesNotMatch(exported.csv, /João Sem Oferta/);
  const eligible = list.customers.find(item => item.canReceiveOffers);
  const recorded = await shop(auth, { action: "recordCustomerOutreach", input: {
    campaign: "Promoção da semana", customerIds: [eligible.id],
  } });
  assert.equal(recorded.recorded, 1);
  const again = await shop(auth, { action: "recordCustomerOutreach", input: {
    campaign: "Outra promoção", customerIds: [eligible.id],
  } });
  assert.equal(again.recorded, 0);
  assert.match(again.skipped[0].reason, /7 dias/);
  await assert.rejects(
    shop({ uid: "sem-perfil" }, { action: "listCustomers", input: {} }),
    /não encontrado/i);
});

test("cliente revoga, exporta os próprios dados e exclui o perfil", async () => {
  const { data, shop } = setup();
  const order = await shop(null, {
    action: "createOrder", input: orderWithConsent(),
  });
  const proof = { slug: "loja-exemplo",
    customerToken: order.customerProfile.customerToken };
  const exported = await shop(null, { action: "exportCustomerData", input: proof });
  assert.equal(exported.profile.name, "Maria Exemplo");
  const updated = await shop(null, { action: "updateCustomerProfile", input: {
    ...proof,
    consent: consent({ storeOffers: false, expressOffers: false }),
  } });
  assert.equal(updated.profile.consents.storeOffers.granted, false);
  // Encerra o pedido para a anonimização alcançar o registro.
  const saved = Object.values(data.shopOrders)[0];
  saved.status = "rejected";
  const deleted = await shop(null, {
    action: "deleteCustomerProfile", input: proof,
  });
  assert.equal(deleted.deleted, true);
  assert.deepEqual(data.shopCustomers.loja1, {});
  assert.equal(saved.customer.name, "Cliente removido");
  assert.equal(saved.customer.phone, null);
});

test("consentimento de ofertas expira em 12 meses e perfil em 24", async () => {
  const { shop, setNow } = setup();
  const order = await shop(null, {
    action: "createOrder", input: orderWithConsent(),
  });
  setNow(NOW + 366 * 86400000);
  const list = await shop({ uid: "loja1" },
    { action: "listCustomers", input: { segment: "offers" } });
  assert.equal(list.customers.length, 0);
  setNow(NOW + 731 * 86400000);
  const profile = await shop(null, { action: "customerProfile", input: {
    slug: "loja-exemplo", orderCode: order.code, phone: customer.phone,
  } });
  assert.equal(profile.profile, null);
});

test("endereços nomeados com principal, editar e apagar", async () => {
  const { shop } = setup();
  const first = await shop(null, { action: "createOrder", input: orderInput({
    addressLabel: "Casa", addressMakePrimary: true,
    customerConsent: consent(),
  }) });
  const proof = { slug: "loja-exemplo",
    customerToken: first.customerProfile.customerToken };
  await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-trabalho",
    customer: { ...customer, street: "Av. Central", number: "900" },
    addressLabel: "Trabalho", customerConsent: consent(),
  }) });
  let profile = (await shop(null,
    { action: "customerProfile", input: proof })).profile;
  assert.equal(profile.addresses.length, 2);
  assert.equal(profile.addresses[0].label, "Casa");
  assert.equal(profile.addresses[0].isPrimary, true);
  const trabalho = profile.addresses.find(a => a.label === "Trabalho");
  assert.ok(trabalho.id);
  // Editar (rótulo/rua), tornar principal e apagar o outro.
  const updated = await shop(null, { action: "updateCustomerProfile",
    input: { ...proof, addresses: [
      { ...trabalho, label: "Trabalho", street: "Av. Central",
        isPrimary: true },
    ] } });
  profile = updated.profile;
  assert.equal(profile.addresses.length, 1);
  assert.equal(profile.addresses[0].label, "Trabalho");
  assert.equal(profile.addresses[0].isPrimary, true);
  // Mais de 5 endereços é recusado.
  await assert.rejects(shop(null, { action: "updateCustomerProfile",
    input: { ...proof, addresses: Array.from({ length: 6 }, (_, i) => ({
      label: "Outro", street: `Rua ${i}`, number: "1",
      neighborhood: "Guanabara", zone: Tariffs.SEDE })) } }),
  /Endereços inválidos/);
});

test("outra loja só sugere com consentimento entre lojas e prova segura", async () => {
  const { data, shop } = setup();
  // Sem crossStore: nenhum cofre é criado.
  const semCross = await shop(null, { action: "createOrder",
    input: orderWithConsent() });
  assert.equal(data.shopExpressReuse, undefined);
  const generic = await shop(null, { action: "crossStoreSuggestion",
    input: { slug: "loja-vizinha", orderCode: semCross.code,
      phone: customer.phone } });
  assert.equal(generic.available, false);
  assert.equal(generic.name, undefined);
  assert.deepEqual(generic.crossStore.addresses, []);

  // Com crossStore: token Express do aparelho e sugestão na outra loja.
  const comCross = await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-cross", addressLabel: "Casa",
    addressMakePrimary: true,
    customerConsent: consent({ crossStore: true }),
  }) });
  const expressToken = comCross.customerProfile.crossStore.expressToken;
  assert.ok(expressToken);
  assert.ok(!JSON.stringify(data.shopExpressReuse).includes(expressToken));
  const suggestion = await shop(null, { action: "crossStoreSuggestion",
    input: { slug: "loja-vizinha", expressToken } });
  assert.equal(suggestion.available, true);
  assert.equal(suggestion.lastAddress.label, "Casa");
  assert.equal(suggestion.lastAddress.street, "Rua das Flores");
  // Telefone sozinho nunca libera.
  await assert.rejects(shop(null, { action: "crossStoreSuggestion",
    input: { slug: "loja-vizinha", phone: customer.phone } }),
  /Telefone sozinho/);
  // Lojista da outra loja não vê o cofre nem endereços de outra loja.
  const merchant = await shop({ uid: "loja3" },
    { action: "listCustomers", input: {} });
  assert.equal(merchant.customers.length, 0);
  assert.doesNotMatch(JSON.stringify(merchant), /Rua das Flores/);
  // Pedido na outra loja com o endereço sugerido atualiza o último usado.
  await shop(null, { action: "createOrder", input: {
    slug: "loja-vizinha", requestId: "req-vizinha",
    items: [{ productId: "prod1", qty: 1 }],
    customer: { ...customer, street: "Rua do Trabalho", number: "50" },
    neighborhood: "Guanabara", addressLabel: "Trabalho",
    customerConsent: consent({ crossStore: true }),
  } });
  const again = await shop(null, { action: "crossStoreSuggestion",
    input: { slug: "loja-exemplo", expressToken } });
  assert.equal(again.lastAddress.label, "Trabalho");
  // Desmarcar sem revogar não apaga consentimento de outro aparelho...
  await shop(null, { action: "createOrder", input: orderInput({
    requestId: "req-sem-marcar", customerConsent: consent(),
  }) });
  assert.ok(data.shopExpressReuse);
  // ...mas revogar apaga endereços e tokens.
  const revoked = await shop(null, { action: "revokeCrossStore",
    input: { slug: "loja-vizinha", expressToken } });
  assert.equal(revoked.revoked, true);
  assert.deepEqual(data.shopExpressReuse, {});
  await assert.rejects(shop(null, { action: "crossStoreSuggestion",
    input: { slug: "loja-vizinha", expressToken } }), /Sessão expirada/);
});

test("coordenada de GPS nunca é guardada no pedido nem no perfil", async () => {
  const { data, shop } = setup();
  await shop(null, { action: "createOrder", input: orderInput({
    addressLabel: "Casa",
    customer: { ...customer, lat: -19.820123, lng: -40.273456,
      latitude: -19.820123, longitude: -40.273456 },
    customerConsent: consent({ crossStore: true }),
  }) });
  const dump = JSON.stringify(data);
  assert.doesNotMatch(dump, /19\.820123|40\.273456|latitude|longitude/);
});
