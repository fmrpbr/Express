"use strict";

// A fila já existente trata FCM, Web Push, elegibilidade, retentativas e deduplicação.
const messages = {
  new: ["notifyNewOrder", "Novo pedido na loja"],
  pix: ["notifyPix", "Cliente informou o Pix. Confira a conta."],
  done: ["notifyDelivery", "Entrega concluída"],
  arrived: ["notifyDelivery", "Motoboy chegou à loja"],
};
function change(before, after, trip) {
  if (!after) return null;
  if (trip) {
    if (after.manualOrigin !== "loja-propria") return null;
    if (after.status === "done" && before?.status !== "done") return "done";
    if (after.status === "run" && !after.picked && after.arrivalPhase === "to-pickup" &&
        after.arrivedAt && !before?.arrivedAt) return "arrived";
  } else {
    if (!before && ["awaiting_payment","confirmed"].includes(after.status)) return "new";
    if (before?.status !== after.status && after.status === "awaiting_confirmation") return "pix";
  }
  return null;
}
async function enqueue(db, event, trip = false) {
  const before = event.data.before.val(), after = event.data.after.val();
  const kind = change(before, after, trip);
  const at = Date.parse(event.time);
  if (!kind || !Number.isFinite(at) || Date.now() - at >= 300000) return;
  const uid = trip ? after.storeId : after.storeUid;
  if (!uid) return;
  const [setting, body] = messages[kind];
  const read = async path => (await db.ref(path).get()).val();
  const [allowed, enabled, status] = await Promise.all([
    read(`storefronts/${uid}/settings/${setting}`), read(`pushPreferences/${uid}/enabled`),
    read(`${trip ? "orders" : "shopOrders"}/${event.params.orderId}/status`),
  ]);
  if (allowed === false || enabled === false || status !== after.status) return;
  const id = "delivery_" + kind + "_" + event.params.orderId;
  await db.ref("pushUpdates/" + id).transaction(current => current ? undefined : {
    action: "announcement", noticeId: id, title: "Express Delivery", body,
    recipients: [uid], createdAt: at, expiresAt: at + 300000,
  });
}
module.exports = { change, enqueue };
