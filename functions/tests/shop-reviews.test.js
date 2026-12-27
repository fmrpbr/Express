"use strict";

// Avaliação pós-entrega/retirada: uma por pedido concluído, média
// pública da loja, nota interna do motoboy e moderação que oculta
// comentário mantendo a nota.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { fakeMercadoPagoFetch } = require("./shop-fixture.cjs");
const { maskComment } = require("../shop-reviews");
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

const NOW = Date.parse("2026-12-25T20:00:00-03:00");
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));
const auth = { uid: "loja1", token: {} };
const admin = { uid: "admin1", token: { admin: true } };

function setup() {
  const data = {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
    } },
    config: {},
    storefronts: {
      loja1: {
        slug: "loja-exemplo", name: "Loja Exemplo", hours: allWeek,
        paused: false, prepMinutes: 30, minOrderCents: 0,
        areas: [Tariffs.SEDE], cityId: "aracruz", city: "Aracruz",
        approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
        pickup: { enabled: true, instructions: "Retire no balcão", minutes: 20 },
      },
      loja2: {
        slug: "outra-loja", name: "Outra Loja", hours: allWeek,
        paused: false, prepMinutes: 30, minOrderCents: 0,
        areas: [Tariffs.SEDE], cityId: "aracruz", city: "Aracruz",
        approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
      },
    },
    shopMercadoPago: { loja1: { accessToken: "APP_USR-bom-token-1234", publicKey: "APP_USR-publica-1234", enabled: true, nickname: "LOJAEXEMPLO" } },
    storefrontPix: { loja1: { key: "loja@exemplo.invalid",
      receiverName: "Loja Exemplo", city: "Aracruz", updatedAt: NOW } },
    shopSlugs: { "loja-exemplo": "loja1", "outra-loja": "loja2" },
    catalogs: { loja1: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: { prod1: { categoryId: "cat1", name: "X-Exemplo",
        priceCents: 2500, available: true, order: 1 } },
    } },
    shopOrders: {}, shopOrderCodes: {}, orders: {},
  };
  let seq = 0;
  const addOrder = (over = {}) => {
    seq += 1;
    const order = {
      id: `ped${seq}`, code: `CODIGO${seq}`, storeUid: "loja1",
      slug: "loja-exemplo", storeName: "Loja Exemplo",
      status: "dispatched", fulfillment: "delivery",
      customer: { name: "Maria", phone: "27999990001",
        street: "Rua das Flores", number: "10" },
      neighborhood: "Guanabara", zone: Tariffs.SEDE,
      items: [{ name: "X-Exemplo", qty: 1, priceCents: 2500,
        lineTotalCents: 2500, options: [], note: "" }],
      itemsTotalCents: 2500, deliveryFeeCents: 700,
      courierFeeCents: 700, totalCents: 3200,
      payment: { method: "pix", label: "Pix", status: "confirmed" },
      pixStatus: "confirmed", createdAt: NOW - 3600000,
      updatedAt: NOW - 600000, expiresAt: null,
      deliveryOrderId: `corrida${seq}`,
      ...over,
    };
    data.shopOrders[order.id] = order;
    data.shopOrderCodes[order.code] = order.id;
    if (order.deliveryOrderId) {
      data.orders[order.deliveryOrderId] = {
        id: order.deliveryOrderId, orderCode: `EXP-${seq}`,
        status: "done", courierId: "motoboy1",
        courierName: "Carlos Silva", accepted: NOW - 1800000,
        picked: NOW - 1200000, completed: NOW - 600000,
        created: NOW - 2400000,
      };
    }
    return order;
  };
  return { data, addOrder,
    shop: createShop(fakeDb(data), () => NOW, null, null, { mercadoPagoFetch: fakeMercadoPagoFetch().fetchImpl }) };
}
const call = (shop, authArg, action, input) =>
  shop(authArg, { action, input });
const proof = order => ({ code: order.code, phone: "27999990001" });

test("entregue: avalia loja e motoboy, média pública e estado no acompanhamento", async () => {
  const { data, addOrder, shop } = setup();
  const order = addOrder();
  const before = await call(shop, null, "orderStatus", proof(order));
  assert.equal(before.review.canReview, true);
  assert.equal(before.review.hasCourier, true);
  assert.equal(before.review.courierFirstName, "Carlos");
  assert.match(before.statusMessage, /avaliar/);
  const storeBefore = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.deepEqual(storeBefore.rating.count, 0);
  assert.equal(storeBefore.rating.average, null);
  assert.deepEqual(storeBefore.recentReviews, []);

  const result = await call(shop, null, "submitReview", {
    ...proof(order), storeStars: 5, storeComment: "Muito bom!",
    courierStars: 4, courierComment: "Rápido e educado",
    channel: "muse",
  });
  assert.equal(result.submitted, true);
  assert.equal(result.storeRating.count, 1);
  assert.equal(result.storeRating.average, 5);
  assert.equal(result.review.submitted, true);
  assert.equal(result.review.store.stars, 5);
  assert.equal(result.review.courier.stars, 4);
  // Sem nome/telefone/endereço guardados na avaliação.
  const saved = data.shopReviews.loja1[order.id];
  assert.equal(JSON.stringify(saved).includes("27999990001"), false);
  assert.equal(JSON.stringify(saved).includes("Rua das Flores"), false);
  assert.equal(saved.courier.courierId, "motoboy1");
  assert.equal(data.shopCourierRatingSummaries.motoboy1.average, 4);

  const after = await call(shop, null, "orderStatus", proof(order));
  assert.equal(after.review.canReview, false);
  assert.equal(after.review.submitted, true);
  const store = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.equal(store.rating.average, 5);
  assert.equal(store.rating.distribution["5"], 1);
  assert.deepEqual(store.recentReviews.map(r => r.comment), ["Muito bom!"]);
  const vitrine = await call(shop, null, "marketplace", {});
  const card = vitrine.stores.find(s => s.slug === "loja-exemplo");
  assert.equal(card.rating.average, 5);
  assert.equal(card.rating.count, 1);
  assert.equal(JSON.stringify(card).includes("motoboy1"), false);
  assert.equal(JSON.stringify(card).includes("Carlos"), false);
  const other = vitrine.stores.find(s => s.slug === "outra-loja");
  assert.equal(other.rating.count, 0);
  assert.equal(other.rating.average, null);
});

test("duplicado recusado sem alterar nota nem média", async () => {
  const { addOrder, shop } = setup();
  const order = addOrder();
  await call(shop, null, "submitReview", { ...proof(order),
    storeStars: 2, courierStars: 3 });
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(order),
      storeStars: 5, courierStars: 5 }),
    /já avaliou/);
  const store = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.equal(store.rating.count, 1);
  assert.equal(store.rating.average, 2);
});

test("pedido não concluído, telefone errado e notas inválidas são recusados", async () => {
  const { data, addOrder, shop } = setup();
  const running = addOrder();
  data.orders[running.deliveryOrderId].status = "run";
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(running),
      storeStars: 5, courierStars: 5 }),
    /depois que o pedido for entregue ou retirado/);
  const ready = addOrder({ status: "ready", fulfillment: "pickup",
    deliveryOrderId: null });
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(ready), storeStars: 5 }),
    /depois que o pedido for entregue ou retirado/);
  const done = addOrder();
  await assert.rejects(
    call(shop, null, "submitReview",
      { code: done.code, phone: "27988880002",
        storeStars: 5, courierStars: 5 }),
    /não encontrado/);
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(done),
      storeStars: 6, courierStars: 5 }),
    /Nota da loja inválido/);
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(done),
      storeStars: 5, storeComment: "x".repeat(501), courierStars: 5 }),
    /Texto inválido/);
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(done), storeStars: 5 }),
    /Nota do motoboy inválido/);
  const status = await call(shop, null, "orderStatus", proof(running));
  assert.equal(status.review.eligible, false);
  assert.equal(status.review.canReview, false);
});

test("retirado: avalia só a loja; nota de motoboy é recusada", async () => {
  const { addOrder, shop } = setup();
  const order = addOrder({ status: "completed", fulfillment: "pickup",
    deliveryOrderId: null, completedAt: NOW - 600000 });
  const before = await call(shop, null, "orderStatus", proof(order));
  assert.equal(before.review.canReview, true);
  assert.equal(before.review.kind, "pickup");
  assert.equal(before.review.hasCourier, false);
  await assert.rejects(
    call(shop, null, "submitReview", { ...proof(order),
      storeStars: 4, courierStars: 5 }),
    /não teve motoboy/);
  const result = await call(shop, null, "submitReview",
    { ...proof(order), storeStars: 4, channel: "vitrine" });
  assert.equal(result.review.courier, null);
  assert.equal(result.storeRating.average, 4);
});

test("média e distribuição com várias avaliações; dashboard do lojista", async () => {
  const { addOrder, shop } = setup();
  for (const [storeStars, courierStars] of [[5, 5], [4, 3], [1, 2]]) {
    const order = addOrder();
    await call(shop, null, "submitReview",
      { ...proof(order), storeStars, courierStars,
        storeComment: `nota ${storeStars}` });
  }
  const list = await call(shop, auth, "listReviews", {});
  assert.equal(list.summary.count, 3);
  assert.equal(list.summary.average, 3.33);
  assert.deepEqual(list.summary.distribution,
    { "1": 1, "2": 0, "3": 0, "4": 1, "5": 1 });
  assert.equal(list.courierSummary.count, 3);
  assert.equal(list.courierSummary.average, 3.33);
  assert.equal(list.reviews.length, 3);
  assert.equal(list.reviews[0].courier.courierFirstName, "Carlos");
  assert.equal(list.reviews[0].courier.courierRating.count, 3);
  assert.equal(JSON.stringify(list).includes("27999990001"), false);
  const dash = await call(shop, auth, "dashboard", { days: 7 });
  assert.equal(dash.reviewsSummary.average, 3.33);
  // Lojista não vê avaliação de outra loja; admin vê informando a loja.
  await assert.rejects(
    call(shop, { uid: "loja2", token: {} }, "listReviews",
      { storeUid: "loja1" }),
    /outra loja/);
  const adminList = await call(shop, admin, "listReviews",
    { storeUid: "loja1" });
  assert.equal(adminList.summary.count, 3);
  const approvals = await call(shop, admin, "listStoreApprovals",
    { approvalStatuses: ["approved"] });
  assert.equal(approvals.stores.find(s => s.storeUid === "loja1")
    .rating.average, 3.33);
});

test("moderação oculta comentário mantendo nota e média, com registro", async () => {
  const { data, addOrder, shop } = setup();
  const order = addOrder();
  await call(shop, null, "submitReview", { ...proof(order),
    storeStars: 1, storeComment: "comentário ofensivo aqui",
    courierStars: 5, courierComment: "motoboy ótimo" });
  const hidden = await call(shop, auth, "moderateReview", {
    orderId: order.id, target: "store", hidden: true,
    reason: "ofensa",
  });
  assert.equal(hidden.commentHidden, true);
  assert.equal(hidden.hiddenBy, "loja1");
  assert.equal(hidden.summary.count, 1);
  assert.equal(hidden.summary.average, 1);
  const store = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.equal(store.rating.average, 1);
  assert.deepEqual(store.recentReviews, []);
  const list = await call(shop, auth, "listReviews", {});
  assert.equal(list.reviews[0].store.stars, 1);
  assert.equal(list.reviews[0].store.commentHidden, true);
  assert.equal(list.reviews[0].moderation[0].by, "loja1");
  assert.equal(list.reviews[0].moderation[0].role, "store");
  assert.equal(list.reviews[0].moderation[0].reason, "ofensa");
  // Admin também modera (comentário do motoboy) e pode reexibir.
  const adminHidden = await call(shop, admin, "moderateReview", {
    storeUid: "loja1", orderId: order.id, target: "courier",
    hidden: true, reason: "revisão admin",
  });
  assert.equal(adminHidden.summary.average, 1);
  const shown = await call(shop, admin, "moderateReview", {
    storeUid: "loja1", orderId: order.id, target: "store",
    hidden: false,
  });
  assert.equal(shown.commentHidden, false);
  assert.equal(data.shopReviews.loja1[order.id].moderation.length, 3);
  assert.equal(data.shopReviews.loja1[order.id].store.stars, 1);
  // Sem comentário, nada para ocultar; outra loja não modera.
  const noComment = addOrder();
  await call(shop, null, "submitReview", { ...proof(noComment),
    storeStars: 5, courierStars: 5 });
  await assert.rejects(
    call(shop, auth, "moderateReview", { orderId: noComment.id,
      target: "store", hidden: true }),
    /não tem comentário/);
  await assert.rejects(
    call(shop, { uid: "loja2", token: {} }, "moderateReview",
      { storeUid: "loja1", orderId: order.id, target: "store",
        hidden: true }),
    /outra loja/);
});

test("comentário não expõe telefone nem e-mail em nenhuma leitura", async () => {
  const { addOrder, shop } = setup();
  const order = addOrder();
  await call(shop, null, "submitReview", { ...proof(order),
    storeStars: 5,
    storeComment: "me chama no (27) 99999-0001 ou maria@exemplo.com",
    courierStars: 5, courierComment: "whats 27999990001" });
  const store = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.equal(JSON.stringify(store.recentReviews).includes("99999"), false);
  assert.match(store.recentReviews[0].comment, /telefone oculto/);
  const list = await call(shop, auth, "listReviews", {});
  assert.equal(JSON.stringify(list).includes("99999-0001"), false);
  assert.equal(JSON.stringify(list).includes("maria@exemplo.com"), false);
  assert.equal(maskComment("nota 10, chegou em 20 min"),
    "nota 10, chegou em 20 min");
});

test("orderUpdates traz o estado da avaliação para chat/Muse", async () => {
  const { addOrder, shop } = setup();
  const order = addOrder();
  const updates = await call(shop, null, "orderUpdates",
    { ...proof(order), channel: "muse" });
  assert.equal(updates.review.canReview, true);
  assert.match(updates.review.prompt, /1 a 5 estrelas/);
  const store = await call(shop, null, "getStorefront",
    { slug: "loja-exemplo" });
  assert.match(store.muse.note, /submitReview/);
});
