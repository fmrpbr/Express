"use strict";

// Combos e promoções programadas: combo com preço fechado, leve X
// pague Y, desconto por produto/categoria com dia/hora/validade,
// limite de usos e motoboy sempre pela tabela cheia.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch, confirmAutomaticPayment } = require("./shop-fixture.cjs");
const Promotions = require("../shop-promotions");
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

const NOW = Date.parse("2026-12-23T15:00:00-03:00"); // quarta, 15h
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const auth = { uid: "loja1" };
const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "",
};

function setup() {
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
    } },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: { loja1: {
      key: "loja-exemplo@exemplo.invalid", receiverName: "Loja Exemplo LTDA",
      city: "Aracruz", updatedAt: NOW, updatedBy: "loja1",
    } },
    shopSlugs: { "loja-exemplo": "loja1" },
    catalogs: { loja1: {
      categories: {
        cat1: { name: "Lanches", order: 1, active: true },
        cat2: { name: "Bebidas", order: 2, active: true },
      },
      products: {
        prod1: { categoryId: "cat1", name: "X-Exemplo", description: "",
          priceCents: 2500, photoUrl: "", available: true, order: 1 },
        prod2: { categoryId: "cat1", name: "Batata", description: "",
          priceCents: 1000, photoUrl: "", available: true, order: 2 },
        prod3: { categoryId: "cat2", name: "Suco", description: "",
          priceCents: 500, photoUrl: "", available: true, order: 1 },
      },
    } },
  };
  let now = NOW;
  const mp = fakeMercadoPagoFetch();
  const shop = createShop(fakeDb(data), () => now, null, null, { mercadoPagoFetch: mp.fetchImpl });
  return { data, shop, mp, confirmPaid: orderId => confirmAutomaticPayment(shop, mp, data, orderId), setNow: value => { now = value; } };
}
const save = (shop, input) =>
  shop(auth, { action: "savePromotion", input });
const quote = (shop, input) =>
  shop(null, { action: "quoteCart", input: { slug: "loja-exemplo", ...input } });
const order = (shop, input) => shop(null, { action: "createOrder", input: {
  slug: "loja-exemplo", requestId: "req-promo-1", customer,
  neighborhood: "Guanabara", ...input,
} });

test("lojista cria combo, leve X pague Y e desconto; validações do servidor", async () => {
  const { shop, confirmPaid } = setup();
  const combo = await save(shop, {
    type: "combo", name: "Combo casal",
    items: [{ productId: "prod1", qty: 1 }, { productId: "prod3", qty: 2 }],
    priceCents: 3000,
  });
  assert.equal(combo.originalPriceCents, 3500);
  assert.equal(combo.savingsCents, 500);
  assert.equal(combo.available, true);
  const buyX = await save(shop, {
    type: "buy_x_pay_y", name: "Batata em dobro", scope: "product",
    productId: "prod2", buyQty: 3, payQty: 2,
  });
  assert.equal(buyX.label, "Leve 3 pague 2");
  const discount = await save(shop, {
    type: "discount", name: "Quarta do lanche", scope: "category",
    categoryId: "cat1", valueType: "percent", value: 20,
    weekdays: [3], startTime: "14:00", endTime: "18:00",
  });
  assert.equal(discount.label, "20% OFF");
  assert.match(discount.scheduleText, /qua/);
  await assert.rejects(save(shop, {
    type: "combo", name: "Combo caro",
    items: [{ productId: "prod2", qty: 1 }], priceCents: 1000,
  }), /menor que a soma/);
  await assert.rejects(save(shop, {
    type: "buy_x_pay_y", name: "Errado", scope: "product",
    productId: "prod2", buyQty: 2, payQty: 2,
  }), /Quantidade para pagar/);
  await assert.rejects(save(shop, {
    type: "discount", name: "Sem produto", scope: "product",
    productId: "nada", valueType: "fixed", value: 100,
  }), /não encontrado/);
  const mine = await shop(auth, { action: "myStore", input: {} });
  assert.equal(mine.promotions.length, 3);
  assert.equal(mine.combos.length, 1);
});

test("cliente vê preço promocional, original e combo só quando vigente", async () => {
  const { shop, setNow } = setup();
  await save(shop, {
    type: "discount", name: "Quarta do lanche", scope: "category",
    categoryId: "cat1", valueType: "percent", value: 20,
    weekdays: [3], startTime: "14:00", endTime: "18:00",
  });
  await save(shop, {
    type: "combo", name: "Combo casal",
    items: [{ productId: "prod1", qty: 1 }, { productId: "prod3", qty: 2 }],
    priceCents: 3000,
  });
  const store = await shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  const prod1 = store.products.find(p => p.id === "prod1");
  assert.equal(prod1.priceCents, 2500);
  assert.equal(prod1.originalPriceCents, 2500);
  assert.equal(prod1.promoPriceCents, 2000);
  assert.equal(prod1.promoDiscountCents, 500);
  assert.equal(store.combos.length, 1);
  assert.equal(store.combos[0].savingsCents, 500);
  // Fora da janela (quarta 19h): desconto some da vitrine da loja.
  setNow(Date.parse("2026-12-23T19:00:00-03:00"));
  const later = await shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(later.products.find(p => p.id === "prod1").promoPriceCents,
    undefined);
  assert.equal(later.promotions.length, 1); // só o combo, sem janela
  const market = await shop(null, { action: "marketplace", input: {} });
  assert.equal(market.stores[0].hasPromotion, true);
  assert.match(market.stores[0].promotionLabel, /Combo/);
});

test("cotação e pedido de combo: economia separada, motoboy cheio", async () => {
  const { data, shop, confirmPaid } = setup();
  data.storefronts.loja1.deliveryDiscount =
    { type: "free", value: 0, minOrderCents: 0, passExtraPercent: 0 };
  const combo = await save(shop, {
    type: "combo", name: "Combo casal",
    items: [{ productId: "prod1", qty: 1 }, { productId: "prod3", qty: 2 }],
    priceCents: 3000,
  });
  const quoted = await quote(shop, {
    items: [{ comboId: combo.id, qty: 2, priceCents: 1 }],
    neighborhood: "Guanabara",
  });
  assert.equal(quoted.itemsTotalCents, 7000);
  assert.equal(quoted.promotionDiscountCents, 1000);
  assert.equal(quoted.deliveryFeeCents, 0); // entrega grátis da loja
  assert.equal(quoted.courierFeeCents, 700); // motoboy: tabela cheia
  assert.equal(quoted.totalCents, 6000);
  assert.match(quoted.summaryMessage, /Promoções \(Combo casal\): - R\$ 10,00/);
  const created = await order(shop, {
    items: [{ comboId: combo.id, qty: 1 }],
  });
  assert.equal(created.promotionDiscountCents, 500);
  assert.equal(created.totalCents, 3000);
  assert.equal(created.courierFeeCents, 700);
  assert.equal(created.items[0].components.length, 2);
  assert.match(created.summaryMessage, /Combo casal/);
  const mine = await shop(auth, { action: "listOrders", input: {} });
  assert.equal(mine.orders[0].promotionDiscountCents, 500);
  await confirmPaid(created.id);
  const stats = await shop(auth, { action: "dashboard", input: { days: 7 } });
  assert.equal(stats.period.promotionDiscountCents, 500);
  assert.equal(stats.period.promotionOrders, 1);
});

test("leve X pague Y na categoria: unidade grátis é a mais barata", async () => {
  const { shop, confirmPaid } = setup();
  await save(shop, {
    type: "buy_x_pay_y", name: "Leve 3 pague 2 nos lanches",
    scope: "category", categoryId: "cat1", buyQty: 3, payQty: 2,
  });
  const quoted = await quote(shop, {
    items: [{ productId: "prod1", qty: 2 }, { productId: "prod2", qty: 1 }],
    neighborhood: "Guanabara",
  });
  assert.equal(quoted.itemsTotalCents, 6000);
  assert.equal(quoted.promotionDiscountCents, 1000); // a batata sai grátis
  assert.equal(quoted.totalCents, 6000 - 1000 + 700);
  const two = await quote(shop, {
    items: [{ productId: "prod1", qty: 2 }], neighborhood: "Guanabara",
  });
  assert.equal(two.promotionDiscountCents, 0);
});

test("desconto programado: dia/hora fora e dentro, validade expirada", async () => {
  const { shop, setNow } = setup();
  await save(shop, {
    type: "discount", name: "Happy hour", scope: "product",
    productId: "prod3", valueType: "fixed", value: 200,
    weekdays: [3, 4], startTime: "14:00", endTime: "18:00",
    endsAt: Date.parse("2026-12-31T23:59:00-03:00"),
  });
  const items = [{ productId: "prod3", qty: 2, priceCents: 1 }];
  const inside = await quote(shop, { items, neighborhood: "Guanabara" });
  assert.equal(inside.promotionDiscountCents, 400);
  setNow(Date.parse("2026-12-23T13:00:00-03:00")); // antes da janela
  assert.equal((await quote(shop,
    { items, neighborhood: "Guanabara" })).promotionDiscountCents, 0);
  setNow(Date.parse("2026-12-25T15:00:00-03:00")); // sexta, fora dos dias
  assert.equal((await quote(shop,
    { items, neighborhood: "Guanabara" })).promotionDiscountCents, 0);
  setNow(Date.parse("2027-01-06T15:00:00-03:00")); // quarta, mas expirada
  assert.equal((await quote(shop,
    { items, neighborhood: "Guanabara" })).promotionDiscountCents, 0);
});

test("janela que vira a madrugada e promoção pausada", async () => {
  const promo = { active: true, weekdays: [5], startTime: "18:00",
    endTime: "02:00" };
  assert.equal(Promotions.isPromotionEffective(promo,
    Date.parse("2026-12-25T23:00:00-03:00")), true); // sexta 23h
  assert.equal(Promotions.isPromotionEffective(promo,
    Date.parse("2026-12-26T01:00:00-03:00")), true); // sábado 1h (começou sexta)
  assert.equal(Promotions.isPromotionEffective(promo,
    Date.parse("2026-12-26T23:00:00-03:00")), false); // sábado 23h
  const { shop } = setup();
  const saved = await save(shop, {
    type: "discount", name: "Pausável", scope: "all",
    valueType: "percent", value: 10,
  });
  await save(shop, { id: saved.id, active: false });
  const quoted = await quote(shop, {
    items: [{ productId: "prod1", qty: 1 }], neighborhood: "Guanabara",
  });
  assert.equal(quoted.promotionDiscountCents, 0);
});

test("limite de usos reivindicado no servidor; combo esgotado não vende", async () => {
  const { data, shop } = setup();
  const combo = await save(shop, {
    type: "combo", name: "Combo único",
    items: [{ productId: "prod1", qty: 1 }, { productId: "prod3", qty: 1 }],
    priceCents: 2500, maxUses: 1,
  });
  const first = await order(shop, { items: [{ comboId: combo.id, qty: 1 }] });
  assert.equal(first.promotionDiscountCents, 500);
  assert.equal(data.shopPromotions.loja1[combo.id].usedCount, 1);
  await assert.rejects(order(shop, {
    requestId: "req-promo-2", items: [{ comboId: combo.id, qty: 1 }],
  }), /não está em promoção agora/);
  const store = await shop(null,
    { action: "getStorefront", input: { slug: "loja-exemplo" } });
  assert.equal(store.combos.length, 0);
});

test("agendado usa a promoção do horário agendado, não a do clique", async () => {
  const { shop } = setup();
  await save(shop, {
    type: "discount", name: "Quinta do suco", scope: "product",
    productId: "prod3", valueType: "percent", value: 50, weekdays: [4],
  });
  const items = [{ productId: "prod3", qty: 2 }];
  const nowQuote = await quote(shop, { items, neighborhood: "Guanabara" });
  assert.equal(nowQuote.promotionDiscountCents, 0); // quarta
  const scheduled = await quote(shop, {
    items, neighborhood: "Guanabara",
    scheduledFor: Date.parse("2026-12-24T15:00:00-03:00"), // quinta
  });
  assert.equal(scheduled.promotionDiscountCents, 500);
});

test("promoções não acumulam na mesma linha; cupom incide depois", async () => {
  const { data, shop } = setup();
  await save(shop, {
    type: "discount", name: "20% no lanche", scope: "product",
    productId: "prod1", valueType: "percent", value: 20,
  });
  await save(shop, {
    type: "buy_x_pay_y", name: "Leve 2 pague 1", scope: "product",
    productId: "prod1", buyQty: 2, payQty: 1,
  });
  data.shopCoupons = { loja1: { cup1: {
    code: "DEZ", type: "percent", value: 10, scope: "products",
    minOrderCents: 0, startsAt: null, endsAt: null, maxUses: null,
    usedCount: 0, active: true,
  } } };
  const quoted = await quote(shop, {
    items: [{ productId: "prod1", qty: 2 }], neighborhood: "Guanabara",
    couponCode: "DEZ",
  });
  // Maior desconto na linha: leve 2 pague 1 (R$ 25) em vez de 20% (R$ 10).
  assert.equal(quoted.promotionDiscountCents, 2500);
  assert.equal(quoted.couponProductDiscountCents, 250); // 10% de R$ 25 restantes
  assert.equal(quoted.totalCents, 5000 - 2500 - 250 + 700);
  assert.equal(quoted.courierFeeCents, 700);
});
