"use strict";

const { DomainError, accessAllowed } = require("./domain");
const { cityForOrder } = require("./city-access");
const INTERVAL_MS = 15000;
const RECEIPTS_TO_KEEP = 8;
const GPS_WRITER = "express-server-courier-position";
const KEY = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{64}$/;

function createCourierPosition(db, writer) {
  const read = async path => (await db.ref(path).get()).val();
  return async (auth, command, { now, fingerprint }) => {
    if (!auth?.uid) throw new DomainError("unauthenticated", "Entre na sua conta.");
    const uid = auth.uid, id = command.orderId, requestId = command.requestId;
    if (![uid, id, requestId].every(value => typeof value === "string" && KEY.test(value)))
      throw new DomainError("invalid-argument", "Identificador de localização inválido.");
    const { lat, lng, accuracy } = command.input || {};
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180)
      throw new DomainError("invalid-argument", "Localização inválida.");
    const point = { lat, lng, updatedAt: now, ...(Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 10000 && { accuracy }) };
    const result = { ok: true, orderId: id };
    const latestPath = "courierLocations/" + uid;
    const receiptPath = "courierPositionReceipts/" + uid;
    const readActive = async () => (await db.ref("courierOrders/" + uid).orderByChild("status").equalTo("run").once("value")).val() || {};

    for (let attempt = 0; attempt < 2; attempt++) {
      const [profile, previous, receipt, active] = await Promise.all([
        read("profiles/couriers/" + uid), read(latestPath), read(receiptPath), readActive()
      ]);
      if (!accessAllowed(profile)) throw new DomainError("permission-denied", "Acesso indisponível para atualizar a localização.");
      const previousFingerprint = receipt?.requestId === requestId ? receipt.fingerprint :
        Object.hasOwn(receipt?.recent || {},requestId) ? receipt.recent[requestId] : null;
      if (previousFingerprint) {
        if (previousFingerprint !== fingerprint) throw new DomainError("already-exists", "Identificador reutilizado com outros dados.");
        return result;
      }
      const order = active[id];
      if (!order || order.courierId !== uid) throw new DomainError("failed-precondition", "Rastreamento encerrado.");
      if (order.expressService) throw new DomainError("failed-precondition", "Use os controles da ordem no Express Rotas.");
      if (now - Math.max(Number(previous?.updatedAt || 0), Number(order.location?.updatedAt || 0)) < INTERVAL_MS)
        throw new DomainError("resource-exhausted", "Aguarde a próxima atualização.");

      const running = Object.entries(active).filter(([, item]) => item.courierId === uid && !item.expressService);
      const recent = receipt ? Object.fromEntries([[receipt.requestId,receipt.fingerprint],
        ...Object.entries(receipt.recent || {})].slice(0,RECEIPTS_TO_KEEP)) : null;
      const update = {
        [latestPath]: point,
        [receiptPath]: { requestId, fingerprint, orderId: id, acceptedAt: order.accepted || 0, updatedAt: now, ...(recent && { recent }) }
      };
      // Realtime Database checks the live assignment on every path in this atomic update.
      await Promise.all(running.map(async ([orderId, ride]) => {
        const cityPath = "cityOperations/" + cityForOrder(ride) + "/orders/" + orderId;
        const storePath = "storeOrders/" + ride.storeId + "/" + orderId;
        const canTrack = TOKEN.test(ride.trackingToken || "") && ride.trackingExpiresAt > now && !ride.externalOrder?.returnRequestedAt;
        const [cityExists, storeExists, trackedId] = await Promise.all([
          db.ref(cityPath + "/status").get(), db.ref(storePath + "/status").get(),
          canTrack ? read("trackingOrders/" + ride.trackingToken) : null
        ]);
        if (trackedId === orderId) update["publicTracking/" + ride.trackingToken + "/location"] = point;
        update["orders/" + orderId + "/location"] = point;
        if (storeExists.exists()) update[storePath + "/location"] = point;
        update["courierOrders/" + uid + "/" + orderId + "/location"] = point;
        if (cityExists.exists()) update[cityPath + "/location"] = point;
      }));
      try {
        await writer.ref().update(update);
        return result;
      } catch (error) {
        if (!/permission.denied/i.test(error.code || error.message)) throw error;
        if (attempt) throw new DomainError("aborted", "A corrida mudou durante a atualização. Aguarde a próxima posição.");
      }
    }
  };
}

module.exports = { createCourierPosition, GPS_WRITER };
