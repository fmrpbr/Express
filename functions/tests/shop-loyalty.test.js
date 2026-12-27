"use strict";

// Fidelidade simples: configuração, contagem só de concluídos com
// consentimento, idempotência, geração/resgate/expiração, não
// acúmulo com cupom, piso do motoboy e isolamento entre lojas.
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

const NOW = Date.parse("2026-12-23T15:00:00-03:00"); // quarta, 15h
const DAY = 86400000;
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const auth1 = { uid: "loja1", token: {} };
const auth2 = { uid: "loja2", token: {} };
const PHONE = "27999990001";
const customer = {
  name: "Maria Exemplo", phone: PHONE, street: "Rua das Flores",
  number: "10", complement: "", reference: "",
};
const consentReuse = { explicit: true, reuse: true, storeOffers: false,
  expressOffers: false, crossStore: false };
const consentNone = { explicit: true, reuse: false, storeOffers: false,
  expressOffers: false, crossStore: false };

function storefront(slug, name) {
  return {
    slug, name, hours: allWeek, paused: false, prepMinutes: 30,
    minOrderCents: 0, areas: [Tariffs.SEDE], cityId: "aracruz",
    city: "Aracruz", approvalStatus: "approved",
    createdAt: NOW, updatedAt: NOW,
    pickupAddress: "Rua da Loja, 1 - Centro",
    pickup: { enabled: true, instructions: "Retire no balcão", minutes: 20 },
    paymentConfig: {
      pix: { enabled: true, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
      cash: { enabled: true, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
      debit: { enabled: false, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
      credit: { enabled: false, feePercentBps: 0, feeFixedCents: 0, feePayer: "customer" },
    },
  };
}

function setup(execute = null) {
  const catalog = () => ({
    categories: { cat1: { name: "Lanches", order: 1, active: true } },
    products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
      description: "", priceCents: 2500, photoUrl: "", available: true,
      order: 1 } },
  });
  const data = {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: {
      loja1: storefront("loja-exemplo", "Loja Exemplo"),
      loja2: storefront("outra-loja", "Outra Loja"),
    },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" }, loja2: { accessToken: "APP_USR-bom-token-5678", publicKey: "APP_USR-publica-5678", enabled: true, nickname: "OUTRALOJA" } },
    storefrontPix: {
      loja1: { key: "loja@exemplo.invalid", receiverName: "Loja Exemplo",
        city: "Aracruz", updatedAt: NOW },
      loja2: { key: "outra@exemplo.invalid", receiverName: "Outra Loja",
        city: "Aracruz", updatedAt: NOW },
    },
    shopSlugs: { "loja-exemplo": "loja1", "outra-loja": "loja2" },
    catalogs: { loja1: catalog(), loja2: catalog() },
  };
  let now = NOW;
  let seq = 0;
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => now, execute, null, { mercadoPagoFetch: mp.fetchImpl });
  const call = (auth, action, input) => shop(auth, { action, input });
  const advance = ms => { now += ms; };
  const enableLoyalty = async (auth = auth1, loyalty = {}) =>
    call(auth, "saveStore", {
      name: auth === auth1 ? "Loja Exemplo" : "Outra Loja",
      slug: auth === auth1 ? "loja-exemplo" : "outra-loja",
      loyalty: { enabled: true, ordersRequired: 2, benefitType: "percent",
        value: 10, benefitValidityDays: 30, minOrderCents: 0, ...loyalty },
    });
  // Pedido de retirada pago automático já concluído (conta na fidelidade).
  let deviceToken;
  const completedPickup = async (overrides = {}) => {
    seq += 1;
    const order = await call(null, "createOrder", {
      slug: "loja-exemplo", requestId: `req-pickup-${seq}`,
      items: [{ productId: "prod1", qty: 1 }], customer,
      fulfillment: "pickup", paymentMethod: "pix",
      customerToken: deviceToken, useLoyalty: false, customerConsent: consentReuse, ...overrides,
    });
    deviceToken = order.customerProfile?.customerToken || deviceToken;
    await confirmAutomaticPayment(shop, mp, data, order.id);
    await call(auth1, "markPickedUp", { orderId: order.id });
    return order;
  };
  const profile = (slug, token) =>
    call(null, "customerProfile", { slug, customerToken: token });
  return { data, shop, mp, confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId), call, advance, enableLoyalty, completedPickup,
    profile, nextSeq: () => ++seq };
}

test("configuração do lojista: valida e expõe descrição pública honesta", async () => {
  const { call, enableLoyalty } = setup();
  await assert.rejects(enableLoyalty(auth1, { ordersRequired: 1 }),
    /Pedidos para ganhar/);
  await assert.rejects(enableLoyalty(auth1, { value: 95 }),
    /Percentual do benefício/);
  await assert.rejects(enableLoyalty(auth1,
    { benefitType: "gift", giftDescription: "" }), /Descreva o item\/brinde/);
  await assert.rejects(enableLoyalty(auth1, { benefitValidityDays: 0 }),
    /Validade do benefício/);
  const saved = await enableLoyalty(auth1, { benefitType: "gift",
    giftDescription: "1 pudim", ordersRequired: 5 });
  assert.equal(saved.loyalty.enabled, true);
  assert.equal(saved.loyalty.benefitLabel, "brinde: 1 pudim");
  assert.match(saved.loyalty.description, /A cada 5 pedidos concluídos/);
  assert.match(saved.loyalty.description, /sem esse consentimento/i);
  const store = await call(null, "getStorefront", { slug: "loja-exemplo" });
  assert.equal(store.loyalty.enabled, true);
  assert.equal(store.loyalty.periods, undefined);
  const mine = await call(auth1, "myStore", {});
  assert.equal(mine.loyaltyUsage.benefitsAvailable, 0);
});

test("conta só concluídos com consentimento; atingir X gera benefício e progresso zera", async () => {
  const { data, call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  assert.ok(token);
  let view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 1);
  assert.equal(view.loyalty.remaining, 1);
  assert.match(view.loyalty.message, /1 de 2 pedidos concluídos/);
  assert.equal(view.loyalty.benefits.length, 0);
  // Pedido criado mas não concluído não conta.
  await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-aberto",
    items: [{ productId: "prod1", qty: 1 }], customer,
    fulfillment: "pickup", paymentMethod: "pix",
    customerConsent: consentReuse,
  });
  view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 1);
  const second = await completedPickup();
  assert.ok(second.customerProfile.customerToken);
  view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 0);
  assert.equal(view.loyalty.totalCounted, 2);
  assert.equal(view.loyalty.benefits.length, 1);
  assert.match(view.loyalty.benefits[0].code, /^FID-/);
  assert.equal(view.loyalty.benefits[0].benefitLabel,
    "10% de desconto nos produtos");
  // Ledger sem dado pessoal.
  const ledgerJson = JSON.stringify(data.shopLoyalty);
  assert.ok(!ledgerJson.includes(PHONE));
  assert.ok(!ledgerJson.includes("Maria"));
});

test("idempotência: sincronizar de novo nunca conta o mesmo pedido duas vezes", async () => {
  const { shop, call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  // Retirada de novo, status, perfil e faxina: tudo idempotente.
  await call(auth1, "markPickedUp", { orderId: first.id });
  await call(null, "orderStatus", { code: first.code, phone: PHONE });
  await shop.syncLoyaltyDue();
  await shop.syncLoyaltyDue();
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 1);
  assert.equal(view.loyalty.totalCounted, 1);
});

test("sem consentimento não entra: sem base, sem progresso, sem rastrear", async () => {
  const { data, call, enableLoyalty, completedPickup } = setup();
  await enableLoyalty();
  await completedPickup({ customerConsent: consentNone });
  await completedPickup({ customerConsent: undefined });
  assert.equal(data.shopLoyalty, undefined);
  assert.equal(data.shopCustomers, undefined);
  await assert.rejects(call(null, "customerProfile", {
    slug: "loja-exemplo", orderCode: Object.values(data.shopOrders)[0].code, phone: PHONE }),
    /sessão do cliente/);
});

test("pedido anterior à ativação ou ao consentimento não conta retroativo", async () => {
  const { call, advance, enableLoyalty, completedPickup, profile } = setup();
  const before = await completedPickup(); // antes de ativar
  const token = before.customerProfile.customerToken;
  advance(60000);
  await enableLoyalty();
  let view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 0);
  assert.equal(view.loyalty.totalCounted, 0);
  await completedPickup();
  view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 1);
});

test("resgate automático pelo token: desconto da loja, uso único", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const quote = await call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 2 }],
    neighborhood: "Guanabara", customerToken: token,
  });
  assert.equal(quote.loyalty.applied, true);
  assert.equal(quote.loyaltyDiscountCents, 500); // 10% de R$ 50
  assert.equal(quote.totalCents, 5000 - 500 + 700);
  assert.equal(quote.courierFeeCents, 700);
  assert.match(quote.summaryMessage, /Desconto de fidelidade/);
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-resgate",
    items: [{ productId: "prod1", qty: 2 }], customer,
    neighborhood: "Guanabara", customerToken: token,
    customerConsent: consentReuse,
  });
  assert.equal(order.loyaltyDiscountCents, 500);
  assert.equal(order.totalCents, 5200);
  assert.match(order.summaryMessage, /Desconto de fidelidade/);
  // Uso único: próximo pedido não ganha de novo sozinho.
  const again = await call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 2 }],
    neighborhood: "Guanabara", customerToken: token,
  });
  assert.equal(again.loyalty, null);
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.benefits.length, 0);
  // Retry idempotente do mesmo pedido não consome de novo nem falha.
  const retry = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-resgate",
    items: [{ productId: "prod1", qty: 2 }], customer,
    neighborhood: "Guanabara", customerToken: token,
    customerConsent: consentReuse,
  });
  assert.equal(retry.duplicated, true);
  assert.equal(retry.loyaltyDiscountCents, 500);
});

test("resgate por código (chat/Muse): telefone do dono, campo de cupom aceita FID-", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty(auth1, { benefitType: "fixed", value: 800 });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const code = (await profile("loja-exemplo", token)).loyalty.benefits[0].code;
  // Outro telefone não usa o benefício alheio.
  await assert.rejects(call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-outro-telefone",
    items: [{ productId: "prod1", qty: 1 }],
    customer: { ...customer, phone: "27999990002" },
    neighborhood: "Guanabara", loyaltyCode: code,
    customerConsent: consentReuse,
  }), /outro telefone/);
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-codigo",
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara", couponCode: code, channel: "muse",
    confirmed: true, customerConsent: consentReuse,
  });
  assert.equal(order.loyaltyDiscountCents, 800);
  assert.equal(order.totalCents, 2500 - 800 + 700);
  await assert.rejects(call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", loyaltyCode: code,
  }), /já foi usado/);
});

test("entrega grátis de fidelidade: cliente não paga, motoboy recebe cheio (piso)", async () => {
  let dispatched = null;
  const execute = async (auth, command) => {
    dispatched = command;
    return { orderId: "corrida-1" };
  };
  const { data, call, enableLoyalty, completedPickup, confirmPaid } = setup(execute);
  await enableLoyalty(auth1, { benefitType: "free_delivery" });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-frete-gratis",
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara", customerToken: token,
    customerConsent: consentReuse,
  });
  assert.equal(order.deliveryFeeCents, 0);
  assert.equal(order.courierFeeCents, 700);
  assert.equal(order.courierBaseFeeCents, 700);
  assert.equal(order.loyaltyDeliveryDiscountCents, 700);
  assert.equal(order.totalCents, 2500);
  assert.match(order.summaryMessage, /motoboy recebe o valor cheio/);
  await confirmPaid(order.id);
  await call(auth1, "markReady", { orderId: order.id });
  assert.equal(dispatched.input.expectedFee, 7);
  assert.ok(data.shopOrders[order.id].loyalty);
  // Dashboard separa o custo de fidelidade.
  const dash = await call(auth1, "dashboard", { days: 7 });
  assert.equal(dash.period.loyaltyOrders, 1);
  assert.equal(dash.period.loyaltyDiscountCents, 700);
  assert.equal(dash.period.courierFeesCents, 700);
});

test("não acumula com cupom: código+cupom erro; cupom digitado guarda o benefício", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  await call(auth1, "saveCoupon", { code: "BEMVINDO10", type: "percent",
    value: 10, scope: "products", active: true });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const code = (await profile("loja-exemplo", token)).loyalty.benefits[0].code;
  await assert.rejects(call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", couponCode: "BEMVINDO10", loyaltyCode: code,
  }), /não acumula com cupom/);
  const quote = await call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", couponCode: "BEMVINDO10",
    customerToken: token,
  });
  assert.equal(quote.couponProductDiscountCents, 250);
  assert.equal(quote.loyalty, null);
  assert.match(quote.loyaltyNotAppliedReason, /fica guardado/);
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.benefits.length, 1);
});

test("expiração: benefício vencido some do perfil e código é recusado", async () => {
  const { call, advance, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty(auth1, { benefitValidityDays: 7 });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const code = (await profile("loja-exemplo", token)).loyalty.benefits[0].code;
  advance(8 * DAY);
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.benefits.length, 0);
  await assert.rejects(call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", loyaltyCode: code,
  }), /venceu/);
  const mine = await call(auth1, "myStore", {});
  assert.equal(mine.loyaltyUsage.benefitsExpired, 1);
});

test("pedido mínimo do benefício e brinde sem desconto monetário", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty(auth1, { benefitType: "gift",
    giftDescription: "1 pudim", minOrderCents: 4000 });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const small = await call(null, "quoteCart", {
    slug: "loja-exemplo", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", customerToken: token,
  });
  assert.equal(small.loyalty, null);
  assert.match(small.loyaltyNotAppliedReason, /a partir de R\$ 40,00/);
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-brinde",
    items: [{ productId: "prod1", qty: 2 }], customer,
    neighborhood: "Guanabara", customerToken: token,
    customerConsent: consentReuse,
  });
  assert.equal(order.loyalty.type, "gift");
  assert.equal(order.loyaltyDiscountCents, 0);
  assert.equal(order.totalCents, 5000 + 700);
  assert.match(order.summaryMessage, /brinde 1 pudim/);
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.benefits.length, 0);
});

test("recusado/expirado devolve o benefício; cancelado não conta", async () => {
  const { call, advance, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-recusado",
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara", customerToken: token,
    customerConsent: consentReuse,
  });
  assert.equal(order.loyaltyDiscountCents, 250);
  await call(auth1, "rejectOrder", { orderId: order.id, reason: "sem estoque" });
  let view = await profile("loja-exemplo",
    order.customerProfile.customerToken);
  assert.equal(view.loyalty.benefits.length, 1);
  assert.equal(view.loyalty.progress, 0);
  // Agora consome de novo e deixa expirar sem pagar.
  const expiring = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-expira",
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara",
    customerToken: order.customerProfile.customerToken,
    customerConsent: consentReuse,
  });
  advance(31 * 60000);
  const status = await call(null, "orderStatus",
    { code: expiring.code, phone: PHONE });
  assert.equal(status.status, "expired");
  view = await profile("loja-exemplo",
    expiring.customerProfile.customerToken);
  assert.equal(view.loyalty.benefits.length, 1);
});

test("pausar: pedido criado na pausa não conta; benefício gerado continua válido", async () => {
  const { call, advance, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup(); // gera benefício
  advance(60000);
  await enableLoyalty(auth1, { enabled: false });
  await completedPickup();
  const pausedLast = await completedPickup();
  advance(60000);
  await enableLoyalty(); // retoma
  const freshToken = pausedLast.customerProfile.customerToken;
  let view = await profile("loja-exemplo", freshToken);
  assert.equal(view.loyalty.totalCounted, 2);
  assert.equal(view.loyalty.benefits.length, 1);
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-pausado-resgate",
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara", customerToken: freshToken,
    customerConsent: consentReuse,
  });
  assert.equal(order.loyaltyDiscountCents, 250);
  view = await profile("loja-exemplo",
    order.customerProfile.customerToken);
  assert.equal(view.loyalty.benefits.length, 0);
});

test("isolamento entre lojas: progresso e código não vazam para outra loja", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty(auth1);
  await enableLoyalty(auth2);
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const code = (await profile("loja-exemplo", token)).loyalty.benefits[0].code;
  await assert.rejects(call(null, "quoteCart", {
    slug: "outra-loja", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", loyaltyCode: code,
  }), /não encontrado nesta loja/);
  // Token da loja 1 não resolve benefício na loja 2.
  const quote = await call(null, "quoteCart", {
    slug: "outra-loja", items: [{ productId: "prod1", qty: 1 }],
    neighborhood: "Guanabara", customerToken: token,
  });
  assert.equal(quote.loyalty, null);
});

test("entrega concluída conta pela tela do pedido e avisa o benefício", async () => {
  const execute = async () => ({ orderId: "corrida-9" });
  const { data, call, enableLoyalty, completedPickup, profile, confirmPaid } = setup(execute);
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  const order = await call(null, "createOrder", {
    slug: "loja-exemplo", requestId: "req-entrega", customerToken: token,
    items: [{ productId: "prod1", qty: 1 }], customer,
    neighborhood: "Guanabara", customerConsent: consentReuse,
  });
  await confirmPaid(order.id);
  await call(auth1, "markReady", { orderId: order.id });
  let view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.progress, 1); // ainda não entregue
  data.orders = { "corrida-9": { status: "done", completed: NOW } };
  const status = await call(null, "orderStatus",
    { code: order.code, phone: PHONE });
  assert.equal(status.loyaltyGenerated.length, 1);
  assert.match(status.statusMessage, /benefício de fidelidade/);
  view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.benefits.length, 1);
  assert.equal(view.loyalty.totalCounted, 2);
});

test("revogar consentimento apaga progresso e benefícios da loja", async () => {
  const { data, call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  assert.ok(data.shopLoyalty.loja1);
  await call(null, "updateCustomerProfile", {
    slug: "loja-exemplo", customerToken: token,
    consent: { explicit: true, reuse: false, storeOffers: false,
      expressOffers: false, crossStore: false },
  });
  assert.deepEqual(Object.keys(data.shopLoyalty?.loja1 || {}), []);
  const view = await profile("loja-exemplo", token);
  assert.equal(view.loyalty.eligible, false);
  assert.equal(view.loyalty.benefits.length, 0);
});

test("integração: fidelidade não acumula com promoção; cupom depois da promoção; motoboy cheio", async () => {
  const { call, enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty(); // benefício: 10% nos produtos
  const promo = await call(auth1, "savePromotion", {
    type: "discount", name: "20% hoje", scope: "all",
    valueType: "percent", value: 20,
  });
  await call(auth1, "saveCoupon", { code: "BEMVINDO10", type: "percent",
    value: 10, scope: "products", active: true });
  const first = await completedPickup();
  const token = first.customerProfile.customerToken;
  await completedPickup();
  const code = (await profile("loja-exemplo", token)).loyalty.benefits[0].code;
  const cart = { slug: "loja-exemplo",
    items: [{ productId: "prod1", qty: 1 }], neighborhood: "Guanabara" };

  // Automático (token) + promoção: só a promoção entra (20% de 2500),
  // benefício fica guardado, motivo claro, motoboy pela tabela cheia.
  const auto = await call(null, "quoteCart", { ...cart, customerToken: token });
  assert.equal(auto.promotionDiscountCents, 500);
  assert.equal(auto.loyalty, null);
  assert.equal(auto.loyaltyDiscountCents, 0);
  assert.match(auto.loyaltyNotAppliedReason,
    /não acumula com promoção e fica guardado/);
  assert.match(auto.summaryMessage, /Fidelidade: Promoção aplicada/);
  assert.equal(auto.totalCents, 2500 - 500 + 700);
  assert.equal(auto.courierFeeCents, 700);
  assert.equal(auto.courierBaseFeeCents, 700);

  // Código explícito + promoção: idem, sem consumir o benefício.
  const explicit = await call(null, "quoteCart",
    { ...cart, loyaltyCode: code });
  assert.equal(explicit.promotionDiscountCents, 500);
  assert.equal(explicit.loyalty, null);
  assert.match(explicit.loyaltyNotAppliedReason, /fica guardado/);
  assert.equal(explicit.courierFeeCents, 700);
  assert.equal(
    (await profile("loja-exemplo", token)).loyalty.benefits.length, 1);

  // Cupom continua depois da promoção (10% sobre 2000), fidelidade
  // continua fora; código de fidelidade + cupom segue erro claro.
  const withCoupon = await call(null, "quoteCart",
    { ...cart, couponCode: "BEMVINDO10", customerToken: token });
  assert.equal(withCoupon.promotionDiscountCents, 500);
  assert.equal(withCoupon.couponProductDiscountCents, 200);
  assert.equal(withCoupon.loyalty, null);
  assert.equal(withCoupon.totalCents, 2500 - 500 - 200 + 700);
  assert.equal(withCoupon.courierFeeCents, 700);
  await assert.rejects(call(null, "quoteCart",
    { ...cart, couponCode: "BEMVINDO10", loyaltyCode: code }),
    /não acumula com cupom/);

  // Pedido criado com promoção não consome o benefício...
  const order = await call(null, "createOrder", {
    ...cart, requestId: "req-promo-fidelidade", customer,
    customerToken: token, customerConsent: consentReuse,
  });
  assert.equal(order.promotionDiscountCents, 500);
  assert.equal(order.loyalty, null);
  assert.equal(order.loyaltyDiscountCents, 0);
  assert.equal(order.courierFeeCents, 700);
  assert.equal(
    (await profile("loja-exemplo", token)).loyalty.benefits.length, 1);

  // ...e pausada a promoção, o benefício guardado volta a valer.
  await call(auth1, "savePromotion", { id: promo.id, active: false });
  const after = await call(null, "quoteCart", { ...cart, customerToken: token });
  assert.equal(after.promotionDiscountCents, 0);
  assert.equal(after.loyalty.applied, true);
  assert.equal(after.loyaltyProductDiscountCents, 250);
  assert.equal(after.totalCents, 2500 - 250 + 700);
  assert.equal(after.courierFeeCents, 700);
});

test("pedido visitante com o mesmo telefone não soma pontos ao cadastro", async () => {
  const { enableLoyalty, completedPickup, profile } = setup();
  await enableLoyalty();
  const first = await completedPickup();
  await completedPickup({ customerToken: undefined });
  const result = await profile("loja-exemplo", first.customerProfile.customerToken);
  assert.equal(result.loyalty.totalCounted, 1);
  assert.equal(result.loyalty.benefits.length, 0);
});

test("cashback: crédito de uso único calculado nos produtos líquidos, sem duplicar",async()=>{
  const {data,call,enableLoyalty,completedPickup,profile} = setup();
  await enableLoyalty(auth1,{benefitType:"cashback",ordersRequired:1,value:10});
  await call(auth1,"saveCoupon",{code:"MENOS",type:"fixed",value:500});
  const first = await completedPickup({couponCode:"MENOS"});
  const token = first.customerProfile.customerToken;
  const view = await profile("loja-exemplo",token);
  const benefit = view.loyalty.benefits[0];
  assert.equal(benefit.type,"fixed");
  assert.equal(benefit.value,Math.floor((first.itemsTotalCents-500)/10));
  await call(auth1,"markPickedUp",{orderId:first.id});
  assert.equal((await profile("loja-exemplo",token)).loyalty.benefits.length,1);
  const second = await completedPickup({useLoyalty:true});
  assert.equal(data.shopOrders[second.id].loyaltyProductDiscountCents,benefit.value);
  assert.equal((await profile("loja-exemplo",token)).loyalty.benefits.length,1);
});
