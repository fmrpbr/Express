const { test } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("../../functions/node_modules/firebase-admin");
const { createShop } = require("../../functions/shop");
const { createCommandHandler } = require("../../functions/commands");
const { NOW, seed, customer, orderInput, fakeMercadoPagoFetch, confirmAutomaticPayment } = require("../../functions/tests/shop-fixture.cjs");
test(
  "Delivery integra perfil, Pix, motoboy, retirada sem zona, ofertas e relatórios",
  { timeout: 20000 },
  async (t) => {
    assert.match(
      process.env.FIREBASE_DATABASE_EMULATOR_HOST || "",
      /^(127\.0\.0\.1|localhost):[0-9]+$/,
    );
    const projectId = "demo-express-delivery-homologacao";
    // A suíte usa um namespace próprio. O emulador não herda os índices do projeto padrão.
    const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    const rules = await fetch(`http://${host}/.settings/rules.json?ns=${projectId}`, {
      method: "PUT", redirect: "error",
      headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
      body: JSON.stringify(require("../../database.rules.json")),
    });
    assert.equal(rules.ok, true, "Falha ao instalar as regras no emulador");
    const app = admin.initializeApp(
      { projectId, databaseURL: "https://" + projectId + ".firebaseio.com" },
      "delivery",
    );
    t.after(() => app.delete());
    const db = app.database();

    const data = seed();
    Object.assign(data.storefronts.loja1, {
      pickup: { enabled: false, instructions: "Balcão", minutes: 30 },
      paymentConfig: { cash: { enabled: true }, pix: { enabled: true } },
      pickupAddress: "Rua da Loja, 1 - Centro",
    });
    Object.assign(data.profiles.stores.loja1, { address: "Rua da Loja, 1 - Centro" });
    data.profiles.couriers = { moto: { name: "Entregador" } };
    data.courierPresence = { moto: { registered: true, availableForWork: true, busy: false } };
    data.shopCoupons = {
      loja1: { c1: { code: "TESTE", active: true, type: "percent", value: 10 } },
    };
    await db.ref().set(data);
    const now = NOW;
    const execute = createCommandHandler(db, () => now);
    const mp = fakeMercadoPagoFetch();
    const shop = createShop(db, () => now, execute, null, { mercadoPagoFetch: mp.fetchImpl });
    const call = (action, input = {}, auth = null) => shop(auth, { action, input });
    const store = { uid: "loja1" },
      owner = (action, input) => call(action, input, store);
    const client = { slug: "loja-exemplo" };
    const consent = { explicit: true, reuse: true, crossStore: true };
    const input = orderInput({ customerConsent: consent });
    const order = await call("createOrder", input);
    assert.equal((await call("createOrder", input)).id, order.id);
    const proof = { ...client, customerToken: order.customerProfile.customerToken };
    const expressToken = order.customerProfile.crossStore.expressToken;
    assert.equal(
      (await call("crossStoreSuggestion", { slug: "loja-vizinha", expressToken })).lastAddress
        .street,
      customer.street,
    );
    const id = { orderId: order.id };
    await assert.rejects(owner("confirmPix", id));
    await confirmAutomaticPayment(shop, mp, (await db.ref().get()).val(), order.id);
    await owner("markPreparing", id);
    const ready = await owner("markReady", id);
    assert.equal(ready.status, "dispatched");
    assert.equal((await owner("callCourier", id)).deliveryOrderId, ready.deliveryOrderId);
    for (const action of ["accept", "picked", "finish"]) {
      await execute(
        { uid: "moto", token: {} },
        { action, orderId: ready.deliveryOrderId, requestId: "test-" + action, input: {} },
      );
    }
    const status = await call("orderStatus", { code: order.code, phone: customer.phone });
    assert.equal((await db.ref("orders/" + ready.deliveryOrderId + "/status").get()).val(), "done");
    assert.equal(status.delivery.status, "done");
    const modo = require("../../www/loja/loja-modo.js");
    const hours = db.ref("storefronts/loja1/hours");
    const before = (await hours.get()).val();
    assert.ok(Array.isArray(before));
    const { input: settings } = modo.buildPickupInput({
      enabled: true, instructions: "No balcão", minutes: "30",
    });
    await owner("saveStore", modo.buildStorePayload({ pickup: settings }));
    assert.deepEqual((await hours.get()).val(), before);
    assert.equal((await call("getStorefront", client)).pickup.enabled, true);
    const pickup = await call(
      "createOrder",
      orderInput({
        requestId: "qa-pickup",
        fulfillment: "pickup",
        paymentMethod: "cash",
        customerConsent: consent,
        ...proof,
      }),
    );
    assert.equal(pickup.deliveryFeeCents, 0);
    await owner("markReady", { orderId: pickup.id });
    assert.equal((await owner("markPickedUp", { orderId: pickup.id })).status, "completed");
    assert.equal(Object.keys((await db.ref("orders").get()).val()).length, 1);
    await owner("deliveryCampaign", { segment: "new", code: "TESTE" });
    assert.equal((await call("customerProfile", proof)).highlightedCoupon, null);
    await call("appOffers", { ...proof, enabled: true });
    assert.equal((await call("customerProfile", proof)).highlightedCoupon.code, "TESTE");
    await call("appOffers", { ...proof, enabled: false });
    assert.equal((await call("customerProfile", proof)).highlightedCoupon, null);
    assert.equal((await owner("customerMetrics")).totals.returning, 1);
    assert.equal((await owner("dashboard")).period.orders, 2);
    assert.equal(
      (
        await call(
          "adminStoreSales",
          { storeUid: "loja1" },
          { uid: "admin", token: { admin: true } },
        )
      ).accepted,
      2,
    );

    await db.ref("config/rates/cardMinimum").set(13);
    await owner("saveStore", { paymentConfig: { pix: { enabled: true },
      cash: { enabled: true, returnPolicy: "automatic" } } });
    const cash = orderInput({
      requestId: "cash-return", paymentMethod: "cash", changeForCents: 100000,
    });
    const quote = await call("quoteCart", cash);
    assert.equal(quote.courierFeeCents, 1300);
    assert.equal(quote.deliveryFeeCents, 700);
    assert.equal(quote.paymentFeeCents, 600);
    const sale = await call("createOrder", cash);
    assert.equal(sale.totalCents, quote.totalCents);
    assert.equal(sale.payment.method, "cash");
    const times = { reminder: 2, urgent: 8, prepWarning: 5, ready: 3, offer: 5, returns: 10 };
    const configured = await owner("saveStore", { settings: { orderMinutes: times } });
    assert.deepEqual(configured.storefront.settings.orderMinutes, times);
    await assert.rejects(owner("saveStore", { settings: { orderMinutes: { ...times, urgent: 0 } } }));
    await db.ref("shopOrders/recent").set({ id:"recent", storeUid:"loja1", status:"expired", createdAt:NOW+1000 });
    const list = await owner("listOrders", { limit:1, includeActive:true });
    assert.ok(list.orders.some(o=>o.id===sale.id));
    assert.ok(!list.orders.some(o=>o.id===order.id));
    const dispatch = await owner("markReady", { orderId: sale.id });
    const trip = (await db.ref("orders/" + dispatch.deliveryOrderId).get()).val();
    assert.equal(trip.fee, 13);
    assert.equal(trip.paymentMethod, "card");
    assert.equal(trip.importantNotes, true);
    assert.match(trip.notes, /RECEBER DO CLIENTE.*Dinheiro.*troco.*Retornar à loja.*repassar/i);
    assert.doesNotMatch(trip.notes, /maquininha/i);
    await execute(
      { uid: "moto", token: {} },
      { action: "accept", orderId: dispatch.deliveryOrderId, requestId: "cash-accept",
        input: { careAcknowledged: true, careRevision: trip.revision || 0 } },
    );
  },
);
