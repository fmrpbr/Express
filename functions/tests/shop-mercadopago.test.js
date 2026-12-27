"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createShop } = require("../shop");
const { NOW, seed, orderInput } = require("./shop-fixture.cjs");

function fakeDb(data) {
  const parts = path => String(path || "").split("/").filter(Boolean);
  const node = path => parts(path).reduce((acc, part) => acc?.[part], data) ?? null;
  const ensure = path => parts(path).reduce((acc, part) => (acc[part] ??= {}), data);
  const setAt = (path, value) => {
    const list = parts(path); if (!list.length) return;
    const last = list.pop();
    if (value === null || value === undefined) delete ensure(list.join("/"))[last];
    else ensure(list.join("/"))[last] = structuredClone(value);
  };
  const query = (path, field, mode, value, limit) => ({
    once: async () => {
      let entries = Object.entries(node(path) || {})
        .filter(([, item]) => mode === "equal" ? item?.[field] === value
          : typeof item?.[field] === "number" && item[field] <= value);
      if (limit) entries = entries.slice(0, limit);
      return { val: () => structuredClone(Object.fromEntries(entries)) };
    },
    limitToFirst: count => query(path, field, mode, value, count),
  });
  return { data, ref: path => ({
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
      if (next === undefined) return { committed: false,
        snapshot: { val: () => structuredClone(node(path)) } };
      if (actual !== null) {
        next = update(actual);
        if (next === undefined) return { committed: false,
          snapshot: { val: () => structuredClone(node(path)) } };
      }
      setAt(path, next);
      return { committed: true, snapshot: { val: () => structuredClone(node(path)) } };
    },
    orderByChild: field => ({
      equalTo: value => query(path, field, "equal", value),
      endAt: value => query(path, field, "end", value),
    }),
  }) };
}

// Mercado Pago falso: registra chamadas, nunca rede de verdade.
function fakeMp({ failCreate = false, cardStatus = "approved",
    cardStatusDetail = "accredited" } = {}) {
  const payments = new Map();
  let seq = 1000;
  const fetchImpl = async (url, options = {}) => {
    const reply = (status, body) => ({ ok: status < 400, status,
      json: async () => body });
    if (url.endsWith("/users/me")) {
      return options.headers.Authorization.includes("APP_USR-bom")
        ? reply(200, { id: 42, nickname: "LOJAEXEMPLO",
            email: "loja@exemplo.invalid", site_id: "MLB" })
        : reply(401, { message: "invalid token" });
    }
    if (url.endsWith("/v1/payments") && options.method === "POST") {
      if (failCreate) return reply(500, { message: "mp fora do ar" });
      const body = JSON.parse(options.body);
      const id = String(++seq);
      const isCard = body.payment_method_id !== "pix";
      const payment = { id,
        status: isCard ? cardStatus : "pending",
        status_detail: isCard ? cardStatusDetail : "pending_waiting_payment",
        transaction_amount: body.transaction_amount,
        external_reference: body.external_reference,
        payment_method_id: body.payment_method_id,
        payment_type_id: isCard ? "credit_card" : "bank_transfer",
        installments: body.installments || 1,
        fee_details: [{ type: "mercadopago_fee", amount: 1.23 }],
        transaction_details: { net_received_amount:
          Math.round((body.transaction_amount - 1.23) * 100) / 100 },
        date_approved: isCard && cardStatus === "approved"
          ? new Date(NOW).toISOString() : null };
      payments.set(id, payment);
      return reply(201, { ...payment,
        point_of_interaction: { transaction_data: {
          qr_code: `000201MP-${id}`, ticket_url: `https://mp.exemplo/${id}` } } });
    }
    const match = url.match(/\/v1\/payments\/(\d+)$/);
    if (match && payments.has(match[1])) return reply(200, payments.get(match[1]));
    return reply(404, { message: "not found" });
  };
  return { fetchImpl, payments };
}

const auth = { uid: "loja1" };

test("conecta Mercado Pago, token fica só no servidor e mascarado", async () => {
  const data = seed(); const mp = fakeMp();
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  const view = await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234" } });
  assert.equal(view.connected, true);
  assert.equal(view.tokenMasked, "***1234");
  assert.equal(JSON.stringify(view).includes("APP_USR-bom"), false);
  assert.equal(data.shopMercadoPago.loja1.accessToken, "APP_USR-bom-token-1234");
  const mine = await shop(auth, { action: "myStore", input: {} });
  assert.equal(mine.mercadoPago.connected, true);
  assert.equal(JSON.stringify(mine).includes("APP_USR-bom"), false);
  await assert.rejects(shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-ruim" } }), /não aceitou/);
});

test("pedido Pix gera cobrança dinâmica e webhook aprovado confirma sozinho", async () => {
  const data = seed(); const mp = fakeMp();
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234" } });
  const order = await shop(null, { action: "createOrder", input: orderInput() });
  assert.equal(order.pix.provider, "mercadopago");
  assert.match(order.pix.brCode, /^000201MP-/);
  assert.equal(order.status, "awaiting_payment");
  const paymentId = order.pix.paymentId;
  // Webhook antes de pagar: não confirma.
  let result = await shop.mercadoPagoWebhook(
    { type: "payment", data: { id: paymentId } });
  assert.equal(result.confirmed, false);
  // Pagou: webhook confirma sem lojista conferir comprovante.
  mp.payments.get(paymentId).status = "approved";
  result = await shop.mercadoPagoWebhook(
    { type: "payment", data: { id: paymentId } });
  assert.equal(result.confirmed, true);
  const saved = Object.values(data.shopOrders)[0];
  assert.equal(saved.status, "confirmed");
  assert.equal(saved.pixConfirmedBy, "mercadopago");
  assert.equal(saved.expiresAt, null);
});

test("webhook com valor divergente não confirma", async () => {
  const data = seed(); const mp = fakeMp();
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234" } });
  const order = await shop(null, { action: "createOrder", input: orderInput() });
  const payment = mp.payments.get(order.pix.paymentId);
  payment.status = "approved"; payment.transaction_amount = 0.01;
  const result = await shop.mercadoPagoWebhook(
    { type: "payment", data: { id: order.pix.paymentId } });
  assert.equal(result.ignored, true);
  assert.equal(Object.values(data.shopOrders)[0].status, "awaiting_payment");
});

test("Mercado Pago fora do ar falha claro, sem Pix manual", async () => {
  const data = seed(); const mp = fakeMp({ failCreate: true });
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234",
      publicKey: "APP_USR-publica-1234" } });
  await assert.rejects(shop(null, { action: "createOrder", input: orderInput() }),
    /Pix automático/);
  assert.equal(Object.keys(data.shopOrders || {}).length, 0);
});

test("cartão online aprovado confirma com token, sem dados do cartão", async () => {
  const data = seed(); const mp = fakeMp();
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  const view = await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234",
      publicKey: "APP_USR-publica-1234" } });
  assert.equal(view.cardReady, true);
  data.storefronts.loja1.paymentConfig = {
    pix: { enabled: true, feePercentBps: 99, feeFixedCents: 0,
      feePayer: "store", releaseDays: 0 },
    credit: { enabled: true, feePercentBps: 499,
      installmentFeePercentBps: 100, feeFixedCents: 0,
      feePayer: "customer", maxInstallments: 12, releaseDays: 0 },
  };
  assert.equal(view.publicKey, "APP_USR-publica-1234");
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ paymentMethod: "credit", installments: 3 }) });
  assert.equal(order.payment.method, "credit");
  assert.equal(order.payment.installments, 3);
  assert.equal(order.card.publicKey, "APP_USR-publica-1234");
  const paid = await shop(null, { action: "payCard", input: {
    code: order.code, phone: order.customer?.phone || "27999990001",
    token: "token-uso-unico", paymentMethodId: "visa", installments: 3,
    payerEmail: "cliente@exemplo.invalid" } });
  assert.equal(paid.status, "confirmed");
  assert.equal(paid.paymentOutcome.approved, true);
  const saved = Object.values(data.shopOrders)[0];
  assert.equal(saved.payment.mercadoPago.feeCents, 123);
  assert.ok(!JSON.stringify(saved).includes("token-uso-unico"));
});

test("cartão recusado mantém pedido e permite nova tentativa", async () => {
  const data = seed(); const mp = fakeMp({ cardStatus: "rejected",
    cardStatusDetail: "cc_rejected_insufficient_amount" });
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234",
      publicKey: "APP_USR-publica-1234" } });
  const order = await shop(null, { action: "createOrder",
    input: orderInput({ paymentMethod: "credit", installments: 1 }) });
  const paid = await shop(null, { action: "payCard", input: {
    code: order.code, phone: "27999990001", token: "token-recusado",
    paymentMethodId: "visa", installments: 1 } });
  assert.equal(paid.status, "awaiting_payment");
  assert.equal(paid.paymentOutcome.rejected, true);
  assert.match(paid.paymentOutcome.message, /limite|saldo|recus/i);
});

test("teste de R$ 0,01 gera cobrança e registra confirmação", async () => {
  const data = seed(); const mp = fakeMp();
  const shop = createShop(fakeDb(data), () => NOW, null, null,
    { mercadoPagoFetch: mp.fetchImpl });
  await shop(auth, { action: "connectMercadoPago",
    input: { accessToken: "APP_USR-bom-token-1234" } });
  const testCharge = await shop(auth, { action: "mercadoPagoTest", input: {} });
  assert.equal(testCharge.amountCents, 1);
  mp.payments.get(testCharge.paymentId).status = "approved";
  const result = await shop.mercadoPagoWebhook(
    { type: "payment", data: { id: testCharge.paymentId } });
  assert.equal(result.confirmed, true);
  assert.ok(data.shopMercadoPago.loja1.lastTestConfirmedAt);
});
