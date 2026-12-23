"use strict";
const { DomainError, accessAllowed } = require("./domain");
const validId = value => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
const canSeeCourier = (order, uid) => !!order?.courierId && order.storeId === uid &&
  order.kind !== "route" && ["run", "done"].includes(order.status);
const ratingSummary = value => ({ count: Number(value?.count || 0), average: Number(value?.average || 0) });

function createOrderContact(db) {
  const read = async path => (await db.ref(path).get()).val();
  return async function orderContact(request) {
    const uid = request.auth?.uid;
    if (!uid) throw new DomainError("unauthenticated", "Entre na sua conta.");
    const { orderId, target, ratingOrders } = request.data || {};
    if (ratingOrders !== undefined) {
      if (!Array.isArray(ratingOrders) || ratingOrders.length > 30 || !ratingOrders.every(validId))
        throw new DomainError("invalid-argument", "Pedidos inválidos.");
      if (!accessAllowed(await read("profiles/stores/" + uid)))
        throw new DomainError("permission-denied", "Acesso indisponível.");
      const ids = [...new Set(ratingOrders)];
      const orders = await Promise.all(ids.map(id => read("orders/" + id)));
      const couriers = [...new Set(orders.filter(order => canSeeCourier(order, uid)).map(order => order.courierId))];
      const summaries = await Promise.all(couriers.map(async courier =>
        [courier, ratingSummary(await read("ratingSummaries/courier/" + courier))]));
      return { ratings: Object.fromEntries(summaries) };
    }
    if (!validId(orderId) ||
        !["store", "courier", "customer"].includes(target)) {
      throw new DomainError("invalid-argument", "Contato inválido.");
    }
    const order = await read("orders/" + orderId);
    const callerRole = target === "courier" ? "stores" : "couriers";
    const callerId = target === "courier" ? order?.storeId : order?.courierId;
    const allowed = target === "courier" ? canSeeCourier(order, uid) :
      order?.status === "run" && order.kind !== "route" && callerId === uid;
    if (!allowed) {
      throw new DomainError("permission-denied", "Contato indisponível para este pedido.");
    }
    const caller = (await db.ref("profiles/" + callerRole + "/" + uid).get()).val();
    if (!accessAllowed(caller)) throw new DomainError("permission-denied", "Acesso indisponível.");
    let courier = null;
    if (target === "courier") {
      const [name, rating, favorite] = await Promise.all([
        read("profiles/couriers/" + order.courierId + "/name"),
        read("ratingSummaries/courier/" + order.courierId),
        read("storeFavorites/" + uid + "/" + order.courierId)
      ]);
      courier = { id: order.courierId, name: name || order.courierName || "Motoboy", rating: ratingSummary(rating), favorite: Boolean(favorite) };
    }
    let phone = order.phone;
    if (target !== "customer") {
      const collection = target === "store" ? "stores" : "couriers";
      const contactId = target === "store" ? order.storeId : order.courierId;
      if (contactId) phone = (await db.ref("profiles/" + collection + "/" + contactId + "/phone").get()).val();
      else phone = null;
    }
    const digits = String(phone || "").replace(/\D/g, "");
    if (target === "customer" && order.externalOrder?.provider === "ifood" && /^0800\d{7}$/.test(digits)) return { phone: digits };
    const local = /^[1-9]\d[2-9]\d{7,8}$/;
    const international = local.test(digits) ? "55" + digits : digits;
    return { phone: international.startsWith("55") && local.test(international.slice(2)) ? international : null,
      ...(courier ? { courier } : {}) };
  };
}

module.exports = { createOrderContact };
