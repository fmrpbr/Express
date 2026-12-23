"use strict";

const { createHash } = require("node:crypto");

const rows = value => Object.entries(value || {});
const orderReferences = (order, uid) =>
  [order.storeId, order.courierId, order.assignedCourierId, order.priorityCourierId].includes(uid);

function deleteOrder(state, uid, id, input, context, api) {
  const { fail, put, syncCourierWork } = api;
  const auditPath = "adminEvents/" + uid + "_" + context.requestId;
  fail(id && input.confirm === true, "Confirme a exclusão definitiva do pedido.", "invalid-argument");
  const audit = state.adminEvents?.[uid + "_" + context.requestId];
  if (audit?.action === "deleteOrderPermanently" && audit.orderId === id) return { ok: true, count: audit.count };
  const order = Object.hasOwn(state.orders || {}, id) && state.orders[id];
  fail(order, "Pedido não encontrado.", "not-found");
  fail(Number(order.revision || 0) === input.expectedRevision,
    "O pedido mudou desde a confirmação. Abra os detalhes e confira novamente.");

  const groupId = order.routeId || order.roundtripGroupId || id;
  const parent = state.orders[groupId];
  const ids = new Set([id, groupId, ...(parent?.routeOrderIds || []), parent?.returnOrderId, order.returnOrderId].filter(Boolean));
  const selected = [...ids].filter(key => Object.hasOwn(state.orders, key));
  fail(input.includeGroup === true || selected.length === 1, "Confirme a exclusão de todas as viagens vinculadas.");
  const couriers = new Set();
  const updatedRatings = new Map();
  for (const key of selected) {
    const item = state.orders[key];
    fail(item.storeId === order.storeId && !item.externalOrder?.sourceKey && !item.expressService,
      "Este registro está vinculado a uma integração ou a uma operação compartilhada.");
    if (item.courierId) couriers.add(item.courierId);
    for (const branch of ["orders", "availableOrders", "quoteBoard", "orderEvents", "deliveryProofs",
      "orderOccurrences", "pushJobs", "offerRounds", "favoriteOfferJobs", "returnTimers"]) {
      if (Object.hasOwn(state[branch] || {}, key)) put(state, branch + "/" + key, null);
    }
    for (const branch of ["storeOrders", "courierOrders", "courierOffers", "courierBids"]) {
      for (const [owner, records] of rows(state[branch])) {
        if (Object.hasOwn(records || {}, key)) put(state, branch + "/" + owner + "/" + key, null);
      }
    }
    for (const [city, projections] of rows(state.cityOperations)) {
      for (const branch of ["orders", "availableOrders", "quoteBoard"]) {
        if (Object.hasOwn(projections?.[branch] || {}, key)) put(state, "cityOperations/" + city + "/" + branch + "/" + key, null);
      }
    }
    const tokens = new Set(rows(state.trackingOrders).filter(([, orderId]) => orderId === key).map(([token]) => token));
    if (/^[a-f0-9]{64}$/.test(item.trackingToken || "")) tokens.add(item.trackingToken);
    for (const token of tokens) for (const branch of ["publicTracking", "trackingOrders", "trackingMapPoints"]) {
      if (Object.hasOwn(state[branch] || {}, token)) put(state, branch + "/" + token, null);
    }
    for (const [address, record] of rows(state.storeCustomersByAddress?.[item.storeId])) {
      if (Object.hasOwn(record.orders || {}, key)) put(state, "storeCustomersByAddress/" + item.storeId + "/" + address + "/orders/" + key, null);
    }
    for (const [, rating] of rows(state.orderRatings?.[key])) {
      if (!["store", "courier"].includes(rating.targetRole) || !rating.targetId) continue;
      const path = rating.targetRole + "/" + rating.targetId;
      const delta = updatedRatings.get(path) || { count: 0, total: 0, base: state.ratingSummaries?.[rating.targetRole]?.[rating.targetId] };
      delta.count++;
      delta.total += Number(rating.score || 0);
      updatedRatings.set(path, delta);
    }
    if (Object.hasOwn(state.orderRatings || {}, key)) put(state, "orderRatings/" + key, null);
  }
  const deleted = new Set(selected);
  for (const [path, { count, total, base }] of updatedRatings) {
    if (!base) continue;
    const remaining = Number(base.count || 0) - count;
    const score = Number(base.total || 0) - total;
    put(state, "ratingSummaries/" + path, remaining > 0 ? {
      count: remaining, total: score, average: Math.round(score / remaining * 100) / 100, updatedAt: context.now
    } : null);
  }
  for (const branch of ["offerJobs", "pushUpdates"]) {
    for (const [eventId, item] of rows(state[branch])) {
      if (!deleted.has(item.orderId)) continue;
      put(state, branch + "/" + eventId, null);
      if (state.pushUpdateRetries?.[eventId]) put(state, "pushUpdateRetries/" + eventId, null);
    }
  }
  for (const [eventId, item] of rows(state.pushDeliveries)) {
    if (deleted.has(item.offerResponse?.orderId)) put(state, "pushDeliveries/" + eventId, null);
  }
  for (const [owner, receipts] of rows(state.operationReceipts)) {
    for (const [receiptId, receipt] of rows(receipts)) {
      if (deleted.has(receipt.result?.orderId)) {
        put(state, "operationReceipts/" + owner + "/" + receiptId, { fingerprint: receipt.fingerprint || "", orderDeleted: true });
      }
    }
  }
  for (const [owner, receipt] of rows(state.courierPositionReceipts)) {
    if (deleted.has(receipt.orderId)) put(state, "courierPositionReceipts/" + owner, null);
  }
  for (const courier of couriers) syncCourierWork(state, courier, context.now);
  put(state, auditPath, { action: "deleteOrderPermanently", actorUid: uid, orderId: id, count: selected.length, at: context.now });
  return { ok: true, count: selected.length };
}

function deleteAccount(state, uid, input, context, api) {
  const { fail, key, put, projectProfile } = api;
  const target = key(input.uid, "Cadastro");
  fail(context.accountDeletionPhase && uid !== target && !rows(state.cityManagers?.[target]).some(([, allowed]) => allowed === true),
    "A exclusão está disponível para cadastros de lojista e motoboy sem função administrativa.", "permission-denied");
  fail(input.confirm === true && ["store", "courier"].includes(input.role), "Confirme a exclusão definitiva do cadastro.", "invalid-argument");
  const kind = input.role === "store" ? "stores" : "couriers";
  const current = Object.hasOwn(state.profiles?.[kind] || {}, target) && state.profiles[kind][target];
  if (!current && state.deletedAccounts?.[target] === true) return { ok: true, deleted: true };
  fail(current, "Cadastro não encontrado.", "not-found");
  fail(Number(current.created || 0) === input.expectedCreated, "O cadastro mudou. Abra o registro novamente.");

  if (context.accountDeletionPhase === "prepare") {
    const linkedOrders = rows(state.orders).filter(([, order]) => orderReferences(order, target) ||
      Object.hasOwn(order.bids || {}, target) || order.favoriteOffer?.courierId === target);
    fail(!linkedOrders.length, "Há " + linkedOrders.length + " corrida(s) ou cotação(ões) vinculada(s). Confira e exclua os registros de teste em Todos antes de excluir o cadastro.");
    const routes = state.expressRoutes;
    const linkedRoutes = ["ads", "services", "contacts", "quotes"].some(branch =>
      rows(routes?.[branch]).some(([, item]) => orderReferences(item, target) || Object.hasOwn(item.bids || {}, target)));
    fail(!linkedRoutes, "O cadastro tem registros no Express Rotas. Confira os vínculos antes de excluir.");
    fail(!state.anota?.connections?.[target] && !rows(state.ihub?.merchants).some(([, store]) => store.storeUid === target),
      "Desconecte as plataformas vinculadas à loja antes de excluir o cadastro.");
    if (!current.deletionPending) {
      const blocked = { ...current, accessStatus: "blocked", deletionPending: true };
      put(state, "profiles/" + kind + "/" + target, blocked);
      projectProfile(state, target, kind, { ...blocked, cityMemberships: Object.fromEntries(rows(blocked.cityMemberships).map(([city]) => [city, "blocked"])) }, put);
      if (state.courierPresence?.[target]) put(state, "courierPresence/" + target + "/availableForWork", false);
      if (state.courierConnections?.[target]) put(state, "courierConnections/" + target, null);
    }
    return { ok: true, pending: true };
  }

  fail(context.accountDeletionPhase === "finish" && current.deletionPending === true,
    "A exclusão precisa ser iniciada antes de concluir.");
  for (const [city, records] of rows(state.cityOperations)) {
    if (records[kind]?.[target]) put(state, "cityOperations/" + city + "/" + kind + "/" + target, null);
    for (const [unitId, unit] of rows(records.units)) {
      if (unit.owner === target) put(state, "cityOperations/" + city + "/units/" + unitId, null);
    }
  }
  put(state, "profiles/" + kind + "/" + target, null);
  for (const branch of ["storeUnits", "storeApprovedCities", "storeCustomers", "storeCustomersByAddress",
    "storeTrackingBrands", "storeFavorites", "storeOrders", "courierOrders", "courierBids", "courierOffers", "courierPresence", "courierConnections",
    "courierLocations", "courierPositionReceipts", "fcmTokens", "pushPreferences", "pushSubscriptions", "pushTestResults",
    "operationReceipts", "notificationAccounts", "rainSignals", "cityManagers"]) {
    if (Object.hasOwn(state[branch] || {}, target)) put(state, branch + "/" + target, null);
  }
  for (const [owner, favorites] of rows(state.storeFavorites)) {
    if (favorites[target]) put(state, "storeFavorites/" + owner + "/" + target, null);
  }
  for (const [branch, entries] of [["ratingSummaries/" + input.role, state.ratingSummaries?.[input.role]],
    ["ihub/orders", state.ihub?.orders], ["ihub/authorizations", state.ihub?.authorizations], ["ihub/sandboxDispatches", state.ihub?.sandboxDispatches],
    ["anota/orders", state.anota?.orders], ["anota/status", state.anota?.status], ["expressRoutes/limits", state.expressRoutes?.limits]]) {
    if (Object.hasOwn(entries || {}, target)) put(state, branch + "/" + target, null);
  }
  for (const [alertId, alert] of rows(state.alerts)) {
    if (alert.senderId !== target) continue;
    put(state, "alerts/" + alertId, null);
    if (state.pushUpdates?.["alert_" + alertId]) put(state, "pushUpdates/alert_" + alertId, null);
  }
  for (const [eventId, item] of rows(state.pushUpdates)) {
    if (!Array.isArray(item.recipients) || !item.recipients.includes(target)) continue;
    const remaining = item.recipients.filter(recipient => recipient !== target);
    if (remaining.length) item.recipients = remaining;
    else {
      put(state, "pushUpdates/" + eventId, null);
      if (state.pushUpdateRetries?.[eventId]) put(state, "pushUpdateRetries/" + eventId, null);
    }
  }
  put(state, "deletedAccounts/" + target, true);
  put(state, "adminEvents/" + uid + "_" + context.requestId, {
    action: "deleteAccountPermanently", actorUid: uid, targetUid: target, at: context.now
  });
  return { ok: true, deleted: true };
}

async function deleteAccountWithAuth(auth, command, execute, firebaseAuth, DomainError, removeAccountMedia) {
  if (auth?.token?.admin !== true) throw new DomainError("permission-denied", "Acesso de administrador geral necessário.");
  const target = command.input?.uid;
  if (typeof target !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(target) || target === auth.uid || command.input?.confirm !== true) {
    throw new DomainError("invalid-argument", "Confirme o cadastro a excluir.");
  }
  const account = await firebaseAuth.getUser(target).catch(error => {
    if (error.code !== "auth/user-not-found") throw error;
    return null;
  });
  if (account?.customClaims?.admin === true) throw new DomainError("permission-denied", "Contas administrativas têm gerenciamento separado.");
  const prepared = await execute(auth, command, null, "prepare");
  if (prepared.deleted) return prepared;
  if (removeAccountMedia) {
    try { await removeAccountMedia(target, command.input.role); }
    catch { throw new DomainError("unavailable", "Exclusão pendente. Tente novamente para remover a imagem do cadastro."); }
  }
  try {
    await firebaseAuth.deleteUser(target);
  } catch (error) {
    if (error.code !== "auth/user-not-found") {
      throw new DomainError("unavailable", "Exclusão ainda pendente. Tente novamente para remover a conta de acesso.");
    }
  }
  const requestId = createHash("sha256").update("finish-account-deletion:" + command.requestId).digest("hex");
  return execute(auth, { ...command, requestId }, null, "finish");
}

module.exports = { deleteOrder, deleteAccount, deleteAccountWithAuth };
