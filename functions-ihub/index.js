const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");
const { advanceOrder, merchantId, parseEvent, safeKey, validSignature } = require("./orders");
const { connectionFor, finishAuthorization, saveMerchant, startAuthorization } = require("./authorization");

initializeApp();

const region = "southamerica-east1";
const token = defineSecret("IHUB_WEBHOOK_TOKEN");

exports.ihubWebhook = onRequest({ region, secrets: [token] }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.set("Allow", "POST").status(405).json({ error: "method_not_allowed" });
    return;
  }
  const secret = token.value();
  if (!secret) {
    response.status(503).json({ error: "webhook_not_configured" });
    return;
  }
  if (!validSignature(request.get("X-iFood-Hub-Signature"), secret)) {
    response.status(401).json({ error: "unauthorized" });
    return;
  }

  let event;
  try {
    event = parseEvent(request.body);
  } catch {
    response.status(400).json({ error: "invalid_event" });
    return;
  }
  if (!event) {
    response.status(204).end();
    return;
  }

  try {
    const db = getDatabase();
    const store = (await db.ref(`ihub/merchants/${event.merchant}`).get()).val();
    if (!safeKey(store?.storeUid)) {
      response.status(409).json({ error: "merchant_not_linked" });
      return;
    }
    const receivedAt = Date.now();
    await db.ref(`ihub/orders/${store.storeUid}/${event.key}`).transaction(order => advanceOrder(order, event, receivedAt));
    response.status(204).end();
  } catch {
    response.status(503).json({ error: "event_not_saved" });
  }
});

async function approvedStore(db, uid) {
  if (!safeKey(uid)) throw new HttpsError("invalid-argument", "Selecione uma loja do Express.");
  const profile = (await db.ref(`profiles/stores/${uid}`).get()).val();
  if (!profile || (profile.accessStatus != null && profile.accessStatus !== "approved")) {
    throw new HttpsError("permission-denied", "A loja precisa estar aprovada no Express.");
  }
}

// The authenticated sandbox status endpoint also verifies the availability of the iHub API.
let healthCheck;
function ihubOnline() {
  const now = Date.now();
  if (healthCheck && healthCheck.expiresAt > now) return healthCheck.result;
  const result = (async () => {
    try {
      const secret = token.value();
      if (!secret) return false;
      const response = await fetch("https://ihub.arcn.com.br/api/sandbox", {
        signal: AbortSignal.timeout(5000), redirect: "error",
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      });
      if (!response.ok) return false;
      const status = await response.json();
      return typeof (status.enabled ?? status.sandboxEnabled ?? status.sandbox_enabled ?? status.sandboxMode ?? status.sandbox_mode) === "boolean";
    } catch { return false; }
  })();
  healthCheck = { expiresAt: now + 45000, result };
  return result;
}

exports.ihubIntegration = onCall({ region, secrets: [token] }, async request => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Acesse sua conta no Express.");
  const { action, merchant, storeUid } = request.data || {};
  const db = getDatabase();

  if (["getConnection", "startAuthorization", "finishAuthorization"].includes(action)) {
    const uid = request.auth.uid;
    await approvedStore(db, uid);
    if (action === "getConnection") {
      const connection = await connectionFor(db, uid);
      if (request.data.checkHealth !== true) return connection;
      return { ...connection, online: connection.merchants.length > 0 && await ihubOnline() };
    }
    if (action === "startAuthorization") return startAuthorization(db, uid, token.value(), request.data.replace === true);
    return finishAuthorization(db, uid, token.value(), request.data);
  }

  if (action === "listOrders") {
    const uid = request.auth.uid;
    await approvedStore(db, uid);
    const snapshot = await db.ref(`ihub/orders/${uid}`).orderByChild("updatedAt").limitToLast(100).get();
    const orders = [];
    snapshot.forEach(child => {
      const order = child.val();
      if (!order.externalOrder?.stage) return;
      orders.push({
        id: child.key,
        storeId: uid,
        status: "external",
        orderCode: order.orderCode,
        created: order.created,
        externalOrder: order.externalOrder,
      });
    });
    return { orders };
  }

  if (request.auth.token.admin !== true) throw new HttpsError("permission-denied", "Acesso administrativo necessário.");
  if (action === "listMerchants") {
    const snapshot = await db.ref("ihub/merchants").get();
    return { merchants: Object.entries(snapshot.val() || {}).map(([id, mapping]) => ({ id, storeUid: mapping.storeUid })) };
  }
  if (action === "bindMerchant") {
    const id = merchantId(merchant);
    if (!id) throw new HttpsError("invalid-argument", "Informe o UUID da loja no iHub.");
    await approvedStore(db, storeUid);
    return { merchant: await saveMerchant(db, storeUid, id) };
  }
  throw new HttpsError("invalid-argument", "Ação de integração desconhecida.");
});
